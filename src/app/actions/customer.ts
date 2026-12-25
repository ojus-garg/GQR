"use server";

import { randomUUID } from "crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  CUSTOMER_COOKIE,
  CUSTOMER_SESSION_SECONDS,
  createCustomerClient,
  devCustomerLogin,
  getCustomerSession,
  verifyOtpAndCreateSession,
} from "@/lib/customer-auth";

/**
 * Customer actions. Every write runs as the customer (their JWT), so RLS
 * self-policies and Stage-4/6 RPC claim checks are the boundary — the
 * business/reward ids from the form are never trusted beyond that.
 * Login mints a session ONLY via verifyOtpAndCreateSession (Stage 7) or
 * the env-gated, production-refusing dev bypass.
 */

/** Only internal customer paths may be redirect targets. */
function safeReturnTo(raw: FormDataEntryValue | null): string {
  const value = String(raw ?? "");
  if (value === "/my-cards" || /^\/shop\/[a-z0-9-]+$/.test(value)) return value;
  return "/my-cards";
}

function back(returnTo: string, msg: { error?: string; notice?: string }): never {
  const q = new URLSearchParams(msg);
  redirect(`${returnTo}?${q}`);
}

async function setSessionCookie(token: string) {
  (await cookies()).set(CUSTOMER_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: CUSTOMER_SESSION_SECONDS,
  });
}

const OTP_PHONE_COOKIE = "gqr_otp_phone";

/** Step 1: send the WhatsApp OTP. Phone is kept in a short-lived
 *  httpOnly cookie so step 2 never trusts a form-supplied number. */
export async function customerRequestOtp(formData: FormData) {
  const returnTo = safeReturnTo(formData.get("return_to"));
  const { requestOtp } = await import("@/lib/whatsapp/otp");
  const result = await requestOtp(String(formData.get("phone") ?? ""));
  if (!result.ok) back(returnTo, { error: result.error });
  (await cookies()).set(OTP_PHONE_COOKIE, result.phoneE164, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 5 * 60,
  });
  back(returnTo, { notice: "Code sent on WhatsApp. Enter it below — it expires in 5 minutes." });
}

/** Step 2: verify the OTP and mint the customer session. */
export async function customerOtpLogin(formData: FormData) {
  const returnTo = safeReturnTo(formData.get("return_to"));
  const phone = (await cookies()).get(OTP_PHONE_COOKIE)?.value ?? "";
  if (!phone)
    back(returnTo, { error: "Request a code first, then enter it here." });
  const result = await verifyOtpAndCreateSession({
    phone,
    otp: String(formData.get("otp") ?? ""),
    name: String(formData.get("name") ?? "").trim() || undefined,
  });
  if (!result.ok) back(returnTo, { error: result.error });
  (await cookies()).set(OTP_PHONE_COOKIE, "", { path: "/", maxAge: 0 });
  await setSessionCookie(result.token);
  back(returnTo, { notice: "Signed in. Your stamp card is below." });
}

/** DEV ONLY (GQR_DEV_CUSTOMER_LOGIN=1, never in production). */
export async function customerDevLogin(formData: FormData) {
  const returnTo = safeReturnTo(formData.get("return_to"));
  const result = await devCustomerLogin({
    phone: String(formData.get("phone") ?? ""),
    name: String(formData.get("name") ?? "").trim() || undefined,
  });
  if (!result.ok) back(returnTo, { error: result.error });
  await setSessionCookie(result.token);
  back(returnTo, { notice: "Signed in (dev login). Your stamp card is below." });
}

export async function customerLogout(formData: FormData) {
  const returnTo = safeReturnTo(formData.get("return_to"));
  (await cookies()).set(CUSTOMER_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  back(returnTo, { notice: "Signed out." });
}

/** Log out everywhere: bumps session_version in Postgres (migration 0006). */
export async function customerLogoutEverywhere(formData: FormData) {
  const returnTo = safeReturnTo(formData.get("return_to"));
  const session = await getCustomerSession();
  if (session) {
    const supabase = createCustomerClient(session.token);
    await supabase.rpc("revoke_my_customer_sessions");
  }
  (await cookies()).set(CUSTOMER_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  back(returnTo, { notice: "Signed out on all devices." });
}

async function requireCustomer(returnTo: string) {
  const session = await getCustomerSession();
  if (!session)
    back(returnTo, { error: "Please sign in to use your stamp card." });
  return { session: session!, supabase: createCustomerClient(session!.token) };
}

export async function customerRequestStamp(formData: FormData) {
  const returnTo = safeReturnTo(formData.get("return_to"));
  const { session, supabase } = await requireCustomer(returnTo);
  const { error } = await supabase.rpc("request_stamp", {
    p_business_id: String(formData.get("business_id") ?? ""),
    p_customer_id: session.customerId,
    p_idempotency_key: `customer:${randomUUID()}`,
  });
  if (error) back(returnTo, { error: error.message });
  revalidatePath(returnTo);
  back(returnTo, {
    notice: "Stamp requested — show this screen at the counter for approval.",
  });
}

export async function customerRequestRedemption(formData: FormData) {
  const returnTo = safeReturnTo(formData.get("return_to"));
  const { session, supabase } = await requireCustomer(returnTo);
  const { error } = await supabase.rpc("request_redemption", {
    p_business_id: String(formData.get("business_id") ?? ""),
    p_customer_id: session.customerId,
    p_reward_id: String(formData.get("reward_id") ?? ""),
    p_idempotency_key: `customer:${randomUUID()}`,
  });
  if (error) back(returnTo, { error: error.message });
  revalidatePath(returnTo);
  back(returnTo, {
    notice: "Reward requested — show this screen at the counter for approval.",
  });
}

export async function customerSetConsent(formData: FormData) {
  const returnTo = safeReturnTo(formData.get("return_to"));
  const { supabase } = await requireCustomer(returnTo);
  const optIn = formData.get("opt_in") === "true";
  const { error } = await supabase.rpc("set_my_marketing_consent", {
    p_business_id: String(formData.get("business_id") ?? ""),
    p_opt_in: optIn,
    p_source: returnTo === "/my-cards" ? "my_cards" : "shop_page",
  });
  if (error) back(returnTo, { error: error.message });
  revalidatePath(returnTo);
  back(returnTo, {
    notice: optIn
      ? "You're in — this shop can WhatsApp you offers. You can opt out anytime."
      : "Opted out. This shop will not send you marketing messages.",
  });
}

export async function customerUpdateName(formData: FormData) {
  const returnTo = safeReturnTo(formData.get("return_to"));
  const { supabase } = await requireCustomer(returnTo);
  const { error } = await supabase.rpc("update_my_customer_name", {
    p_name: String(formData.get("name") ?? ""),
  });
  if (error) back(returnTo, { error: error.message });
  revalidatePath(returnTo);
  back(returnTo, { notice: "Name saved." });
}
