import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { createServiceClient } from "@/lib/supabase/service";
import { processMessageQueue } from "@/lib/whatsapp/queue";

/**
 * Queue processor endpoint for an external cron (Vercel Cron / Supabase
 * pg_cron + http / any scheduler). Protected by GQR_CRON_SECRET sent as
 * `x-gqr-cron-secret` (or Authorization: Bearer — Vercel Cron sends
 * `Bearer $CRON_SECRET`, so set CRON_SECRET to the same value there).
 * Run every minute. Also expires stale stamp/redemption requests.
 * Auth OTPs bypass the queue, so a slow cron only delays utility/marketing.
 */
async function handle(request: Request) {
  const secrets = [process.env.GQR_CRON_SECRET, process.env.CRON_SECRET]
    .filter((v): v is string => Boolean(v?.trim()));
  if (!secrets.length)
    return NextResponse.json(
      { ok: false, error: "GQR_CRON_SECRET / CRON_SECRET is not configured" },
      { status: 503 },
    );
  const given =
    request.headers.get("x-gqr-cron-secret") ||
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    "";
  const a = Buffer.from(given);
  const authorized = secrets.some((secret) => {
    const b = Buffer.from(secret);
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (!authorized)
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  // Housekeeping first: expire pending requests past their 5-min window
  // (service-role-only RPC; counters/customers also self-expire in UI).
  const service = createServiceClient();
  const housekeeping = { subscriptions_expired: false, otp_purged: false, webhooks_purged: false };
  if (service) {
    const { error } = await service.rpc("expire_stale_loyalty_requests");
    if (error) log.warn("cron.expire_stale_failed", { code: error.code });
    const { error: subError } = await service.rpc("expire_lapsed_subscriptions");
    if (subError) log.warn("cron.expire_subscriptions_failed", { code: subError.code });
    else housekeeping.subscriptions_expired = true;
    const otpCutoff = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const { error: otpError } = await service.from("otp_challenges")
      .delete().lt("created_at", otpCutoff);
    if (otpError) log.warn("cron.otp_purge_failed", { code: otpError.code });
    else housekeeping.otp_purged = true;
    const webhookCutoff = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const { error: webhookError } = await service.from("whatsapp_webhooks")
      .delete().lt("created_at", webhookCutoff);
    if (webhookError) log.warn("cron.webhook_purge_failed", { code: webhookError.code });
    else housekeeping.webhooks_purged = true;
  }

  const result = await processMessageQueue(50);
  if (!result.ok) log.warn("cron.queue_not_processed", { error: result.error });
  return NextResponse.json({ ...result, housekeeping }, { status: result.ok ? 200 : 503 });
}

export const POST = handle;
export const GET = handle; // Vercel Cron issues GET
