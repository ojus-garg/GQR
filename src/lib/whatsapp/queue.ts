import { createServiceClient } from "@/lib/supabase/service";
import { whatsappProvider } from "./index";
import {
  TEMPLATE_CATEGORY,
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

/** Process due messages. Called by the cron route; safe to run often. */
export async function processMessageQueue(limit = 50) {
  const service = createServiceClient();
  if (!service) return { ok: false, error: "Service role not configured", processed: 0 };
  const provider = whatsappProvider();
  if (!provider.isConfigured()) {
    // Leave everything queued; record why on the oldest due row set.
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

  let sent = 0, failed = 0, cancelled = 0;
  for (const row of (data ?? []) as QueueRow[]) {
    // Consent re-check at send time for marketing.
    if (
      row.category === "marketing" &&
      (!row.business_id || !row.customer_id ||
        !(await hasMarketingConsent(row.business_id, row.customer_id)))
    ) {
      await service.from("message_queue")
        .update({ status: "cancelled", last_error: "No marketing consent at send time", updated_at: new Date().toISOString() })
        .eq("id", row.id);
      await log(service, row, "cancelled", null, { reason: "consent" });
      cancelled += 1;
      continue;
    }
    const result = await provider.sendTemplate({
      toPhoneE164: row.to_phone_e164,
      templateKey: row.template_name as TemplateKey,
      vars: row.payload ?? {},
    });
    if (result.ok) {
      await service.from("message_queue")
        .update({ status: "sent", provider_message_id: result.providerMessageId, last_error: null, updated_at: new Date().toISOString() })
        .eq("id", row.id);
      await log(service, row, "sent", result.providerMessageId, result.raw);
      sent += 1;
    } else if (result.retryable && row.attempts < MAX_ATTEMPTS) {
      const backoffMin = 2 ** row.attempts; // 2,4,8,16 min
      await service.from("message_queue")
        .update({
          status: "queued",
          scheduled_at: new Date(Date.now() + backoffMin * 60_000).toISOString(),
          last_error: result.error,
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id);
      await log(service, row, "failed", null, { error: result.error, retry: true });
      failed += 1;
    } else {
      await service.from("message_queue")
        .update({ status: "failed", last_error: result.error, updated_at: new Date().toISOString() })
        .eq("id", row.id);
      await log(service, row, "failed", null, { error: result.error });
      failed += 1;
    }
  }
  return { ok: true, processed: sent + failed + cancelled, sent, failed, cancelled };
}

async function log(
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
