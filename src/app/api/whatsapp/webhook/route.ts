import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";

/**
 * Delivery-status webhook. MSG91 does not sign webhooks with a shared
 * HMAC by default, so the endpoint requires MSG91_WEBHOOK_SECRET as
 * `x-gqr-webhook-secret` header or `?secret=` query (configure whichever
 * the MSG91 dashboard allows; see docs/WHATSAPP.md). Unconfigured or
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
  const given =
    request.headers.get("x-gqr-webhook-secret") ||
    new URL(request.url).searchParams.get("secret") ||
    "";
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
  return NextResponse.json({ ok: true });
}
