import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/env";
import { log } from "@/lib/log";
import { createServiceClient } from "@/lib/supabase/service";
import { whatsappProvider } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

/**
 * Health probe for uptime monitors. Reports configuration presence and a
 * database ping only — never secret values, counts of user data, or
 * internal error text. 503 = core config missing or DB unreachable;
 * 200 with degraded=true = WhatsApp/OTP not configured yet.
 */
export async function GET() {
  const checks = {
    supabase_configured: isSupabaseConfigured(),
    service_role_configured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    jwt_secret_configured: Boolean(process.env.SUPABASE_JWT_SECRET),
    whatsapp_configured: whatsappProvider().isConfigured(),
    otp_hash_configured: Boolean(process.env.OTP_HASH_SECRET?.trim()),
    database: "not_checked" as "ok" | "error" | "not_checked",
  };

  const service = createServiceClient();
  if (service) {
    const { error } = await service
      .from("businesses")
      .select("id", { head: true, count: "exact" })
      .limit(1);
    checks.database = error ? "error" : "ok";
    if (error) log.error("health.database_error", { code: error.code });
  }

  // Core config missing / DB down = 503. WhatsApp/OTP optional: degraded
  // flag only, still 200 (menu/loyalty work without messaging).
  const ok =
    checks.supabase_configured &&
    checks.service_role_configured &&
    checks.jwt_secret_configured &&
    checks.database === "ok";
  const degraded = !checks.whatsapp_configured || !checks.otp_hash_configured;
  return NextResponse.json(
    { ok, degraded, checks, ts: new Date().toISOString() },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
