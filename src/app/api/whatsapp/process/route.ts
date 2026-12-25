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
  const secret = process.env.GQR_CRON_SECRET;
  if (!secret)
    return NextResponse.json(
      { ok: false, error: "GQR_CRON_SECRET is not configured" },
      { status: 503 },
    );
  const given =
    request.headers.get("x-gqr-cron-secret") ||
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  // Housekeeping first: expire pending requests past their 5-min window
  // (service-role-only RPC; counters/customers also self-expire in UI).
  const service = createServiceClient();
  if (service) {
    const { error } = await service.rpc("expire_stale_loyalty_requests");
    if (error) log.warn("cron.expire_stale_failed", { code: error.code });
  }

  const result = await processMessageQueue(50);
  if (!result.ok) log.warn("cron.queue_not_processed", { error: result.error });
  return NextResponse.json(result, { status: result.ok ? 200 : 503 });
}

export const POST = handle;
export const GET = handle; // Vercel Cron issues GET
