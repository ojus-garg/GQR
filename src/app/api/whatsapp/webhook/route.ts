import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { createServiceClient } from "@/lib/supabase/service";
import { toE164India } from "@/lib/validation";

/**
 * Delivery-status + inbound webhook. MSG91 does not sign webhooks with a
 * shared HMAC by default, so the endpoint requires MSG91_WEBHOOK_SECRET
 * as the `x-gqr-webhook-secret` header ONLY (query-string secrets leak
 * into logs; configure the header in the MSG91 dashboard). Unconfigured or
 * mismatched secret = 401, nothing is recorded as delivered on trust.
 *
 * Payload shapes vary by provider/account; we extract message id + status
 * defensively, always store the raw payload, and only move a queue row to
 * delivered/failed on an explicit status.
 */
export async function POST(request: Request) {
  const secret = process.env.MSG91_WEBHOOK_SECRET;
  if (!secret)
    return NextResponse.json(
      { ok: false, error: "MSG91_WEBHOOK_SECRET is not configured" },
      { status: 503 },
    );
  const given = request.headers.get("x-gqr-webhook-secret") || "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const service = createServiceClient();
  if (!service)
    return NextResponse.json({ ok: false, error: "Not configured" }, { status: 503 });

  const payload = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const pick = (...keys: string[]) => {
    for (const k of keys) if (typeof payload[k] === "string") return payload[k] as string;
    return null;
  };
  const providerMessageId = pick("request_id", "message_id", "messageId", "id");
  const rawStatus = (pick("status", "event", "delivery_status") ?? "").toLowerCase();
  const status =
    rawStatus.includes("deliver") || rawStatus === "read" ? "delivered"
    : rawStatus.includes("fail") || rawStatus.includes("undeliver") ? "failed"
    : rawStatus.includes("sent") ? "sent"
    : null;

  await service.from("whatsapp_webhooks").insert({
    provider: "msg91",
    provider_message_id: providerMessageId,
    event_status: rawStatus || null,
    payload,
  });

  if (providerMessageId && status) {
    const { data: row } = await service.from("message_queue")
      .select("id, business_id, status")
      .eq("provider_message_id", providerMessageId)
      .maybeSingle();
    // Never downgrade a delivered message.
    if (row && row.status !== "delivered") {
      await service.from("message_queue")
        .update({ status, updated_at: new Date().toISOString() })
        .eq("id", row.id);
      await service.from("message_logs").insert({
        queue_id: row.id,
        business_id: row.business_id,
        status,
        provider_message_id: providerMessageId,
        provider_payload: payload,
      });
    }
  }
  // Inbound STOP / UNSUBSCRIBE: opt the phone out of ALL marketing
  // consents (send-time consent re-check then blocks queued marketing).
  const optedOut = await handleStopOptOut(service, payload);
  return NextResponse.json({ ok: true, opted_out: optedOut });
}

type Service = NonNullable<ReturnType<typeof createServiceClient>>;

/** Defensively collect (phone, text) pairs from unknown inbound shapes:
 *  flat MSG91 fields, nested message objects, Meta-style entry/changes. */
function inboundMessages(payload: unknown): { phone: string; text: string }[] {
  const out: { phone: string; text: string }[] = [];
  const phoneKeys = ["from", "sender", "wa_id", "mobile", "phone", "phone_e164", "customer_number", "from_number"];
  const textKeys = ["text", "body", "message", "content", "msg", "keyword"];
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== "object" || depth > 6) return;
    if (Array.isArray(node)) { node.forEach((n) => walk(n, depth + 1)); return; }
    const rec = node as Record<string, unknown>;
    const phone = phoneKeys.map((k) => rec[k]).find((v) => typeof v === "string") as string | undefined;
    let text: string | undefined;
    for (const k of textKeys) {
      const v = rec[k];
      if (typeof v === "string") { text = v; break; }
      if (v && typeof v === "object" && typeof (v as Record<string, unknown>).body === "string") {
        text = (v as Record<string, unknown>).body as string; break;
      }
    }
    if (phone && text) out.push({ phone, text });
    Object.values(rec).forEach((v) => walk(v, depth + 1));
  };
  walk(payload, 0);
  return out;
}

async function handleStopOptOut(service: Service, payload: unknown): Promise<number> {
  let optedOut = 0;
  for (const { phone, text } of inboundMessages(payload)) {
    const keyword = text.trim().toUpperCase().replace(/[.!]+$/, "");
    if (keyword !== "STOP" && keyword !== "UNSUBSCRIBE") continue;
    const phoneE164 = toE164India(phone);
    if (!phoneE164) continue;
    const { data: customer } = await service.from("customers")
      .select("id").eq("phone_e164", phoneE164).maybeSingle();
    if (!customer) continue;
    const { data: rows, error } = await service.from("customer_consents")
      .update({ marketing_opt_in: false, withdrawn_at: new Date().toISOString() })
      .eq("customer_id", customer.id)
      .eq("marketing_opt_in", true)
      .select("id");
    if (error) {
      log.warn("webhook.stop_opt_out_failed", { code: error.code });
      continue;
    }
    optedOut += rows?.length ?? 0;
    log.info("webhook.stop_opt_out", { consents_withdrawn: rows?.length ?? 0 });
  }
  return optedOut;
}
