import { createHmac, randomInt, timingSafeEqual } from "crypto";
import { headers } from "next/headers";
import { createServiceClient } from "@/lib/supabase/service";
import { toE164India } from "@/lib/validation";
import { whatsappProvider } from "./index";

/**
 * WhatsApp OTP challenges. SERVER ONLY.
 * 6-digit code, 5-minute expiry, hashed at rest (HMAC-SHA256 with a
 * server secret), max 5 verify attempts, 30s resend cooldown,
 * 5 sends/phone/hour and 20 sends/IP/hour. Codes are never stored or
 * logged in plaintext, and no code is created when the provider is
 * unconfigured — the customer is told honestly instead.
 */

const MAX_VERIFY_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 30_000;
const PHONE_SENDS_PER_HOUR = 5;
const IP_SENDS_PER_HOUR = 20;

function hashSecret() {
  return process.env.OTP_HASH_SECRET || process.env.SUPABASE_JWT_SECRET || null;
}
function hashCode(phoneE164: string, code: string) {
  const secret = hashSecret();
  if (!secret) throw new Error("OTP hash secret not configured");
  return createHmac("sha256", secret).update(`${phoneE164}:${code}`).digest("hex");
}

async function clientIp(): Promise<string | null> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for");
  return fwd?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

export async function requestOtp(phoneRaw: string) {
  const phoneE164 = toE164India(phoneRaw);
  if (!phoneE164) return { ok: false as const, error: "Enter a valid mobile number" };
  const provider = whatsappProvider();
  if (!provider.isConfigured() || !hashSecret())
    return {
      ok: false as const,
      error:
        "WhatsApp login is not switched on yet. Loyalty sign-in opens once WhatsApp verification is live.",
    };
  const service = createServiceClient();
  if (!service)
    return { ok: false as const, error: "WhatsApp login is not set up on the server yet." };

  const ip = await clientIp();
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  const [{ count: phoneCount }, { data: latest }] = await Promise.all([
    service.from("otp_challenges")
      .select("id", { count: "exact", head: true })
      .eq("phone_e164", phoneE164).gte("created_at", hourAgo),
    service.from("otp_challenges")
      .select("created_at").eq("phone_e164", phoneE164)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if ((phoneCount ?? 0) >= PHONE_SENDS_PER_HOUR)
    return { ok: false as const, error: "Too many codes requested. Try again in an hour." };
  if (latest && Date.now() - Date.parse(latest.created_at) < RESEND_COOLDOWN_MS)
    return { ok: false as const, error: "Please wait 30 seconds before requesting another code." };
  if (ip) {
    const { count: ipCount } = await service.from("otp_challenges")
      .select("id", { count: "exact", head: true })
      .eq("ip_address", ip).gte("created_at", hourAgo);
    if ((ipCount ?? 0) >= IP_SENDS_PER_HOUR)
      return { ok: false as const, error: "Too many codes requested from this network. Try again later." };
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const { data: challenge, error } = await service.from("otp_challenges")
    .insert({ phone_e164: phoneE164, code_hash: hashCode(phoneE164, code), ip_address: ip })
    .select("id").single();
  if (error || !challenge)
    return { ok: false as const, error: "Could not send a code. Please try again." };

  // Auth messages bypass the queue: the customer is waiting on this code.
  const sent = await provider.sendTemplate({
    toPhoneE164: phoneE164,
    templateKey: "otp_login",
    vars: { code },
  });
  await service.from("message_logs").insert({
    business_id: null,
    status: sent.ok ? "sent" : "failed",
    provider_message_id: sent.ok ? sent.providerMessageId : null,
    provider_payload: { category: "authentication", template: "otp_login" },
  });
  if (!sent.ok) {
    // A code that never arrived must not be verifiable.
    await service.from("otp_challenges").delete().eq("id", challenge.id);
    return { ok: false as const, error: "Could not send the WhatsApp code. Please try again." };
  }
  return { ok: true as const, phoneE164 };
}

export async function verifyOtp(phoneRaw: string, codeRaw: string) {
  const phoneE164 = toE164India(phoneRaw);
  const code = codeRaw.replace(/\D/g, "");
  if (!phoneE164 || code.length !== 6)
    return { ok: false as const, error: "Enter the 6-digit code from WhatsApp." };
  if (!hashSecret())
    return { ok: false as const, error: "WhatsApp login is not set up on the server yet." };
  const service = createServiceClient();
  if (!service)
    return { ok: false as const, error: "WhatsApp login is not set up on the server yet." };

  const { data: challenge } = await service.from("otp_challenges")
    .select("id, code_hash, attempts, expires_at")
    .eq("phone_e164", phoneE164)
    .is("consumed_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1).maybeSingle();
  if (!challenge)
    return { ok: false as const, error: "That code has expired. Request a new one." };
  if (challenge.attempts >= MAX_VERIFY_ATTEMPTS)
    return { ok: false as const, error: "Too many wrong attempts. Request a new code." };

  const expected = Buffer.from(challenge.code_hash);
  const actual = Buffer.from(hashCode(phoneE164, code));
  const match = expected.length === actual.length && timingSafeEqual(expected, actual);
  if (!match) {
    await service.from("otp_challenges")
      .update({ attempts: challenge.attempts + 1 }).eq("id", challenge.id);
    return { ok: false as const, error: "Wrong code. Check WhatsApp and try again." };
  }
  // Consume atomically: only one concurrent verify can win.
  const { data: consumed } = await service.from("otp_challenges")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", challenge.id).is("consumed_at", null)
    .select("id").maybeSingle();
  if (!consumed)
    return { ok: false as const, error: "That code was already used. Request a new one." };
  return { ok: true as const, phoneE164 };
}
