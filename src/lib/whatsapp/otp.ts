import { createHmac, randomInt, timingSafeEqual } from "crypto";
import { headers } from "next/headers";
import { createServiceClient } from "@/lib/supabase/service";
import { toE164India } from "@/lib/validation";
import { log } from "@/lib/log";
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
// Cooldown / per-phone / per-IP send limits are enforced atomically in
// the otp_create_challenge RPC (migration 0007) — no check-then-insert
// race here.

/** OTP_HASH_SECRET is required explicitly; no JWT-secret fallback. */
function hashSecret() {
  return process.env.OTP_HASH_SECRET?.trim() || null;
}
const CONFIG_ERROR =
  "WhatsApp login is not set up on the server yet (OTP_HASH_SECRET / SUPABASE_JWT_SECRET missing).";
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
  if (!provider.isConfigured())
    return {
      ok: false as const,
      error:
        "WhatsApp login is not switched on yet. Loyalty sign-in opens once WhatsApp verification is live.",
    };
  // Fail before sending if the code could not be hashed or the verified
  // login could not mint a customer session (SUPABASE_JWT_SECRET).
  if (!hashSecret() || !process.env.SUPABASE_JWT_SECRET?.trim())
    return { ok: false as const, error: CONFIG_ERROR };
  const service = createServiceClient();
  if (!service)
    return { ok: false as const, error: "WhatsApp login is not set up on the server yet." };

  const ip = await clientIp();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  // Atomic create: cooldown + phone/IP hourly limits inside the RPC,
  // which raises with a reason we map to a user error.
  const { data: challengeId, error } = await service.rpc("otp_create_challenge", {
    p_phone: phoneE164,
    p_ip: ip,
    p_code_hash: hashCode(phoneE164, code),
  });
  if (error || !challengeId) {
    const reason = (error?.message ?? "").toLowerCase();
    if (/cooldown|wait|30/.test(reason))
      return { ok: false as const, error: "Please wait 30 seconds before requesting another code." };
    if (/ip|network/.test(reason))
      return { ok: false as const, error: "Too many codes requested from this network. Try again later." };
    if (/too many|rate|limit|hour/.test(reason))
      return { ok: false as const, error: "Too many codes requested. Try again in an hour." };
    log.warn("otp.create_challenge_failed", { code: error?.code ?? null });
    return { ok: false as const, error: "Could not send a code. Please try again." };
  }
  const challenge = { id: challengeId as string };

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
    return { ok: false as const, error: CONFIG_ERROR };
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
  // Claim the attempt atomically BEFORE comparing, so parallel guesses
  // cannot each read attempts < max and slip past the limit.
  const { data: claimed, error: claimError } = await service.rpc(
    "otp_claim_attempt",
    { p_challenge_id: challenge.id, p_max: MAX_VERIFY_ATTEMPTS },
  );
  if (claimError) {
    log.warn("otp.claim_attempt_failed", { code: claimError.code });
    return { ok: false as const, error: "Could not verify the code. Please try again." };
  }
  if (claimed !== true)
    return { ok: false as const, error: "Too many wrong attempts. Request a new code." };

  const expected = Buffer.from(challenge.code_hash);
  const actual = Buffer.from(hashCode(phoneE164, code));
  const match = expected.length === actual.length && timingSafeEqual(expected, actual);
  if (!match)
    return { ok: false as const, error: "Wrong code. Check WhatsApp and try again." };
  // Consume atomically: only one concurrent verify can win.
  const { data: consumed } = await service.from("otp_challenges")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", challenge.id).is("consumed_at", null)
    .select("id").maybeSingle();
  if (!consumed)
    return { ok: false as const, error: "That code was already used. Request a new one." };
  return { ok: true as const, phoneE164 };
}
