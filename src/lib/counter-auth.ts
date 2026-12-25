import { createHmac, timingSafeEqual } from "crypto";

/**
 * Counter session JWTs. SERVER ONLY — never import from a client component
 * (the signing secret must never reach the browser).
 *
 * After the PIN is verified in Postgres (verify_counter_pin RPC), the app
 * server mints a short-lived HS256 JWT signed with the Supabase project's
 * JWT secret. PostgREST/Realtime accept it like any Supabase access token;
 * RLS + the Stage-4 RPCs scope it via the gqr_counter_* claims (see
 * migration 0005). sub is the business uuid — a uuid so auth.uid() never
 * errors, but it is not a user id and matches no membership/role row.
 *
 * Requires SUPABASE_JWT_SECRET (Supabase dashboard → Settings → API →
 * JWT Secret). Projects migrated to asymmetric signing keys cannot verify
 * HS256 tokens; counter login then fails honestly instead of faking auth.
 */

export const COUNTER_COOKIE = "gqr_counter";
export const COUNTER_SESSION_SECONDS = 12 * 60 * 60; // one long shop day

export type CounterSession = {
  businessId: string;
  businessName: string;
  slug: string;
  pinVersion: number;
  expiresAt: number; // unix seconds
};

export function isCounterAuthConfigured() {
  return Boolean(
    process.env.SUPABASE_JWT_SECRET && process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}

function b64url(input: Buffer | string) {
  return Buffer.from(input).toString("base64url");
}

function sign(data: string, secret: string) {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

export function mintCounterJwt(session: Omit<CounterSession, "expiresAt">) {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) throw new Error("SUPABASE_JWT_SECRET is not configured");
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({
      aud: "authenticated",
      role: "authenticated",
      sub: session.businessId,
      iat: now,
      exp: now + COUNTER_SESSION_SECONDS,
      gqr_counter_business_id: session.businessId,
      gqr_counter_pin_version: String(session.pinVersion),
      gqr_counter_slug: session.slug,
      gqr_counter_name: session.businessName,
    }),
  );
  const token = `${header}.${payload}.${sign(`${header}.${payload}`, secret)}`;
  return { token, expiresAt: now + COUNTER_SESSION_SECONDS };
}

/** Verify signature + expiry + counter claims. Null on any problem. */
export function verifyCounterJwt(token: string | undefined): CounterSession | null {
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
      typeof payload.gqr_counter_business_id !== "string" ||
      typeof payload.gqr_counter_pin_version !== "string"
    )
      return null;
    return {
      businessId: payload.gqr_counter_business_id,
      businessName: String(payload.gqr_counter_name ?? "Counter"),
      slug: String(payload.gqr_counter_slug ?? ""),
      pinVersion: Number(payload.gqr_counter_pin_version),
      expiresAt: payload.exp,
    };
  } catch {
    return null;
  }
}
