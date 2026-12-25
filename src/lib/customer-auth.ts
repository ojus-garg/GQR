import { createHmac, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { isSupabaseConfigured, publicEnv } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/service";
import { toE164India } from "@/lib/validation";

/**
 * Customer session JWTs. SERVER ONLY — never import from a client component.
 *
 * Flow (Stage 7 completes it): customer enters mobile number -> WhatsApp
 * OTP via MSG91 -> server verifies OTP -> verifyOtpAndCreateSession()
 * get-or-creates the customer row and mints a 90-day HS256 JWT signed with
 * SUPABASE_JWT_SECRET, claims gqr_customer_id +
 * gqr_customer_session_version (migration 0006). RLS + Stage-4 RPCs scope
 * it to that customer only; bumping customers.session_version revokes all
 * live sessions. Cookie is httpOnly; the token never reaches browser JS
 * (customer UI polls via router.refresh, no realtime token needed).
 *
 * Until MSG91 is wired, NO session is minted from the login UI — it shows
 * an honest "coming soon" state. The only exception is the dev bypass
 * below, which is env-gated and refuses to run in production.
 */

export const CUSTOMER_COOKIE = "gqr_customer";
export const CUSTOMER_SESSION_SECONDS = 90 * 24 * 60 * 60;

export type CustomerSession = {
  customerId: string;
  sessionVersion: number;
  expiresAt: number; // unix seconds
};

export function isCustomerAuthConfigured() {
  return Boolean(process.env.SUPABASE_JWT_SECRET && isSupabaseConfigured());
}

/** True once Stage 7 has provider credentials to verify OTPs with. */
export function isOtpProviderConfigured() {
  return Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_WHATSAPP_NUMBER);
}

/**
 * DEV ONLY bypass so the customer UI can be exercised before Stage 7.
 * Requires GQR_DEV_CUSTOMER_LOGIN=1 AND a non-production build; in
 * production it is always false, whatever the env says.
 */
export function isDevCustomerLoginEnabled() {
  return (
    process.env.NODE_ENV !== "production" &&
    process.env.GQR_DEV_CUSTOMER_LOGIN === "1"
  );
}

function b64url(input: Buffer | string) {
  return Buffer.from(input).toString("base64url");
}

function sign(data: string, secret: string) {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

export function mintCustomerJwt(customerId: string, sessionVersion: number) {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) throw new Error("SUPABASE_JWT_SECRET is not configured");
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({
      aud: "authenticated",
      role: "authenticated",
      sub: customerId,
      iat: now,
      exp: now + CUSTOMER_SESSION_SECONDS,
      gqr_customer_id: customerId,
      gqr_customer_session_version: String(sessionVersion),
    }),
  );
  const token = `${header}.${payload}.${sign(`${header}.${payload}`, secret)}`;
  return { token, expiresAt: now + CUSTOMER_SESSION_SECONDS };
}

/** Verify signature + expiry + customer claims. Null on any problem.
 *  Note: revocation (session_version) is checked in Postgres on every
 *  query/RPC via current_customer_id(), not here. */
export function verifyCustomerJwt(
  token: string | undefined,
): CustomerSession | null {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const expected = sign(`${parts[0]}.${parts[1]}`, secret);
  const a = Buffer.from(parts[2]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    const now = Math.floor(Date.now() / 1000);
    if (
      payload.role !== "authenticated" ||
      typeof payload.exp !== "number" ||
      payload.exp <= now ||
      typeof payload.gqr_customer_id !== "string" ||
      typeof payload.gqr_customer_session_version !== "string"
    )
      return null;
    return {
      customerId: payload.gqr_customer_id,
      sessionVersion: Number(payload.gqr_customer_session_version),
      expiresAt: payload.exp,
    };
  } catch {
    return null;
  }
}

/** Current customer session from the httpOnly cookie, or null. */
export async function getCustomerSession(): Promise<
  (CustomerSession & { token: string }) | null
> {
  if (!isCustomerAuthConfigured()) return null;
  const token = (await cookies()).get(CUSTOMER_COOKIE)?.value;
  const session = verifyCustomerJwt(token);
  return session && token ? { ...session, token } : null;
}

/**
 * Supabase client acting AS the customer: anon key + customer JWT as the
 * bearer token, so RLS self-read policies and Stage-4 RPC claim checks
 * apply. Server-side only (token comes from the httpOnly cookie).
 */
export function createCustomerClient(token: string) {
  const env = publicEnv();
  return createSupabaseClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    },
  );
}

export type OtpSessionResult =
  | { ok: true; token: string; customerId: string }
  | { ok: false; error: string };

/**
 * THE Stage-7 boundary. Stage 7 will: send OTP (MSG91 template), verify
 * the code server-side with rate limits, then call the session-minting
 * half below. Until then this refuses honestly — it never mints a session
 * from an unverified phone number.
 */
export async function verifyOtpAndCreateSession(input: {
  phone: string;
  otp: string;
  name?: string;
}): Promise<OtpSessionResult> {
  void input;
  if (!isOtpProviderConfigured())
    return {
      ok: false,
      error:
        "WhatsApp login is not switched on yet. Loyalty sign-in opens once the shop's WhatsApp verification is live.",
    };
  // Stage 7 wires MSG91 verification here. Credentials alone do not verify
  // anything, so until that code lands this still refuses.
  return {
    ok: false,
    error: "WhatsApp login is not switched on yet.",
  };
}

/**
 * Mint a session for an ALREADY-VERIFIED phone. Only callers: Stage-7 OTP
 * verification (after MSG91 confirms the code) and the dev bypass below.
 * Get-or-creates the customer row via the service role (identity creation
 * is a trusted-server act; customers have no client insert policy).
 */
export async function createSessionForVerifiedPhone(input: {
  phoneE164: string;
  name?: string;
}): Promise<OtpSessionResult> {
  if (!isCustomerAuthConfigured())
    return { ok: false, error: "Customer login is not set up on the server yet." };
  const service = createServiceClient();
  if (!service)
    return { ok: false, error: "Customer login is not set up on the server yet." };
  // Select-then-insert so an existing name is never blanked by a login
  // that did not supply one (upsert would overwrite it with null).
  let { data } = await service
    .from("customers")
    .select("id, session_version")
    .eq("phone_e164", input.phoneE164)
    .maybeSingle();
  if (!data) {
    const inserted = await service
      .from("customers")
      .insert({ phone_e164: input.phoneE164, name: input.name?.trim() || null })
      .select("id, session_version")
      .single();
    data = inserted.data;
    if (inserted.error) {
      // Lost a race with a concurrent first login: re-read the winner.
      ({ data } = await service
        .from("customers")
        .select("id, session_version")
        .eq("phone_e164", input.phoneE164)
        .maybeSingle());
    }
  }
  if (!data)
    return { ok: false, error: "Could not sign you in. Please try again." };
  const { token } = mintCustomerJwt(data.id, data.session_version ?? 1);
  return { ok: true, token, customerId: data.id };
}

/**
 * DEV ONLY: sign in with just a phone number to exercise the customer UI
 * before Stage 7. Hard-refused in production and unless
 * GQR_DEV_CUSTOMER_LOGIN=1. Never enable on a deployed environment.
 */
export async function devCustomerLogin(input: {
  phone: string;
  name?: string;
}): Promise<OtpSessionResult> {
  if (!isDevCustomerLoginEnabled())
    return { ok: false, error: "WhatsApp login is not switched on yet." };
  const phoneE164 = toE164India(input.phone);
  if (!phoneE164) return { ok: false, error: "Enter a valid mobile number" };
  return createSessionForVerifiedPhone({ phoneE164, name: input.name });
}
