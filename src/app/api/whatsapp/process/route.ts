import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { processMessageQueue } from "@/lib/whatsapp/queue";

/**
 * Queue processor endpoint for an external cron (Vercel Cron / Supabase
 * pg_cron + http / any scheduler). Protected by GQR_CRON_SECRET sent as
 * `x-gqr-cron-secret` (or Authorization: Bearer). Run every minute.
 * Auth OTPs bypass the queue, so a slow cron only delays utility/marketing.
 */
export async function POST(request: Request) {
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

  const result = await processMessageQueue(50);
  return NextResponse.json(result, { status: result.ok ? 200 : 503 });
}
