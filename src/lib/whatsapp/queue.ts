import { createServiceClient } from "@/lib/supabase/service";
import { whatsappProvider } from "./index";
import { log } from "@/lib/log";
import {
  TEMPLATE_CATEGORY,
  isTemplateKey,
  templateVarsError,
  type MessageCategory,
  type TemplateKey,
} from "./types";

/**
 * Central message queue. SERVER ONLY (service role).
 * Priority: authentication 0 > utility 5 > marketing 10.
 * Marketing consent is checked at enqueue AND again at send time, so an
 * opt-out between the two still blocks the message. When the provider is
 * unconfigured, messages stay queued with the reason recorded — nothing
 * is ever marked sent that was not sent.
 */

const PRIORITY: Record<MessageCategory, number> = {
  authentication: 0,
  utility: 5,
  marketing: 10,
};
const MAX_ATTEMPTS = 5;
/** Utility volume cap per business per IST day (cost/abuse guard). */
const UTILITY_DAILY_CAP = 500;

export type EnqueueInput = {
  businessId: string | null;
  customerId: string | null;
  toPhoneE164: string;
  templateKey: TemplateKey;
  vars: Record<string, string | number>;
  dedupeKey?: string;
  scheduledAt?: Date;
};

export async function hasMarketingConsent(
  businessId: string,
  customerId: string,
): Promise<boolean> {
  const service = createServiceClient();
  if (!service) return false;
  const { data } = await service
    .from("customer_consents")
    .select("marketing_opt_in, withdrawn_at")
    .eq("business_id", businessId)
    .eq("customer_id", customerId)
    .maybeSingle();
  return Boolean(data?.marketing_opt_in && !data.withdrawn_at);
}

export async function enqueueMessage(
  input: EnqueueInput,
): Promise<{ ok: boolean; error?: string; queued?: boolean }> {
  const varsError = templateVarsError(input.templateKey, input.vars);
  if (varsError) return { ok: false, error: varsError };
  const service = createServiceClient();
  if (!service) return { ok: false, error: "Messaging is not set up on the server yet." };
  const category = TEMPLATE_CATEGORY[input.templateKey];
  if (category === "marketing") {
    if (!input.businessId || !input.customerId)
      return { ok: false, error: "Marketing messages need a shop and customer." };
    if (!(await hasMarketingConsent(input.businessId, input.customerId)))
      return { ok: false, error: "Customer has not opted in to marketing from this shop." };
  }
  const { error } = await service.from("message_queue").insert({
    business_id: input.businessId,
    customer_id: input.customerId,
    to_phone_e164: input.toPhoneE164,
    category,
    template_name: input.templateKey,
    payload: input.vars,
    priority: PRIORITY[category],
    dedupe_key: input.dedupeKey ?? null,
    scheduled_at: (input.scheduledAt ?? new Date()).toISOString(),
  });
  if (error) {
    // Dedupe hit = already queued; that is success, not an error.
    if (error.code === "23505") return { ok: true, queued: false };
    return { ok: false, error: error.message };
  }
  return { ok: true, queued: true };
}

type QueueRow = {
  id: string;
  business_id: string | null;
  customer_id: string | null;
  to_phone_e164: string;
  category: MessageCategory;
  template_name: string;
  payload: Record<string, string | number>;
  attempts: number;
};

/** IST day start (UTC instant) + next IST midnight, for the utility cap. */
function istDayBounds(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 3_600_000);
  const startUtc = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 5.5 * 3_600_000;
  return { start: new Date(startUtc), next: new Date(startUtc + 86_400_000) };
}

type Service = NonNullable<ReturnType<typeof createServiceClient>>;

async function markRow(service: Service, row: QueueRow, patch: Record<string, unknown>) {
  await service.from("message_queue")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", row.id);
}

/** Process due messages. Called by the cron route; safe to run often.
 *  Every row is isolated: a poison row is marked failed with its reason
 *  and the batch continues. */
export async function processMessageQueue(limit = 50) {
  const service = createServiceClient();
  if (!service) return { ok: false, error: "Service role not configured", processed: 0 };
  const provider = whatsappProvider();
  if (!provider.isConfigured()) {
    return {
      ok: false,
      error: `WhatsApp not configured: ${provider.configProblem()}`,
      processed: 0,
    };
  }
  const { data, error } = await service.rpc("claim_due_messages", {
    p_limit: limit,
  });
  if (error) return { ok: false, error: error.message, processed: 0 };

  let sent = 0, failed = 0, cancelled = 0, skipped = 0;
  const businessActive = new Map<string, boolean>();
  const utilitySentToday = new Map<string, number>();
  const { start: dayStart, next: nextDay } = istDayBounds();

  for (const row of (data ?? []) as QueueRow[]) {
    try {
      // Poison-row guard: unknown template / missing vars never reach the
      // provider and never abort the batch.
      const varsError = templateVarsError(row.template_name, row.payload ?? {});
      if (varsError || !isTemplateKey(row.template_name)) {
        const reason = varsError ?? `Unknown WhatsApp template: ${row.template_name}`;
        await markRow(service, row, { status: "failed", last_error: reason });
        await logRow(service, row, "failed", null, { error: reason });
        failed += 1;
        continue;
      }
      // Marketing: consent AND business-still-active re-checked at send.
      if (row.category === "marketing") {
        if (!row.business_id || !row.customer_id ||
            !(await hasMarketingConsent(row.business_id, row.customer_id))) {
          await markRow(service, row, { status: "cancelled", last_error: "No marketing consent at send time" });
          await logRow(service, row, "cancelled", null, { reason: "consent" });
          cancelled += 1;
          continue;
        }
        let active = businessActive.get(row.business_id);
        if (active === undefined) {
          const { data: biz } = await service.from("businesses")
            .select("status, deleted_at").eq("id", row.business_id).maybeSingle();
          active = biz?.status === "active" && !biz.deleted_at;
          businessActive.set(row.business_id, active);
        }
        if (!active) {
          await markRow(service, row, { status: "cancelled", last_error: "Business not active at send time" });
          await logRow(service, row, "cancelled", null, { reason: "business_inactive" });
          cancelled += 1;
          continue;
        }
      }
      // Utility volume cap per business per IST day; excess is deferred
      // to tomorrow (skipped today, reason recorded), not dropped.
      if (row.category === "utility" && row.business_id) {
        let count = utilitySentToday.get(row.business_id);
        if (count === undefined) {
          const { count: dbCount, error: countError } = await service
            .from("message_queue")
            .select("id", { count: "exact", head: true })
            .eq("business_id", row.business_id)
            .eq("category", "utility")
            .in("status", ["sent", "delivered"])
            .gte("updated_at", dayStart.toISOString());
          if (countError) throw new Error(`utility cap count failed: ${countError.message}`);
          count = dbCount ?? 0;
          utilitySentToday.set(row.business_id, count);
        }
        if (count >= UTILITY_DAILY_CAP) {
          await markRow(service, row, {
            status: "queued",
            scheduled_at: nextDay.toISOString(),
            last_error: `Utility daily cap (${UTILITY_DAILY_CAP}) reached; deferred to tomorrow`,
          });
          skipped += 1;
          continue;
        }
      }
      const result = await provider.sendTemplate({
        toPhoneE164: row.to_phone_e164,
        templateKey: row.template_name,
        vars: row.payload ?? {},
      });
      if (result.ok) {
        await markRow(service, row, { status: "sent", provider_message_id: result.providerMessageId, last_error: null });
        await logRow(service, row, "sent", result.providerMessageId, result.raw);
        if (row.category === "utility" && row.business_id)
          utilitySentToday.set(row.business_id, (utilitySentToday.get(row.business_id) ?? 0) + 1);
        sent += 1;
      } else if (result.retryable && row.attempts < MAX_ATTEMPTS) {
        const backoffMin = 2 ** row.attempts; // 2,4,8,16 min
        await markRow(service, row, {
          status: "queued",
          scheduled_at: new Date(Date.now() + backoffMin * 60_000).toISOString(),
          last_error: result.error,
        });
        await logRow(service, row, "failed", null, { error: result.error, retry: true });
        failed += 1;
      } else {
        await markRow(service, row, { status: "failed", last_error: result.error });
        await logRow(service, row, "failed", null, { error: result.error });
        failed += 1;
      }
    } catch (e) {
      // One bad row must not poison the batch.
      const reason = e instanceof Error ? e.message : "Unknown queue error";
      log.warn("queue.row_failed", { queue_id: row.id, error: reason.slice(0, 200) });
      try {
        await markRow(service, row, { status: "failed", last_error: reason.slice(0, 500) });
        await logRow(service, row, "failed", null, { error: reason.slice(0, 500) });
      } catch { /* row stays 'sending' and is reclaimable after 10 min */ }
      failed += 1;
    }
  }
  return { ok: true, processed: sent + failed + cancelled + skipped, sent, failed, cancelled, skipped };
}

async function logRow(
  service: NonNullable<ReturnType<typeof createServiceClient>>,
  row: QueueRow,
  status: string,
  providerMessageId: string | null,
  payload: unknown,
) {
  await service.from("message_logs").insert({
    queue_id: row.id,
    business_id: row.business_id,
    status,
    provider_message_id: providerMessageId,
    provider_payload: (payload ?? {}) as Record<string, unknown>,
  });
}
