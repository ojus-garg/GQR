"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  COUNTER_COOKIE,
  COUNTER_SESSION_SECONDS,
  isCounterAuthConfigured,
  mintCounterJwt,
} from "@/lib/counter-auth";
import { isSupabaseConfigured } from "@/lib/env";
import { requireMember } from "@/lib/owner";
import { createServiceClient } from "@/lib/supabase/service";
import { counterPinSchema } from "@/lib/validation";

/**
 * Counter actions. Owner PIN management goes through RPCs that re-check
 * membership in Postgres; the PIN is hashed there and never returned.
 * Counter login verifies the PIN via the service-role-only RPC (lockout
 * enforced in DB), then mints a scoped JWT into an httpOnly cookie.
 */

function ownerBack(businessId: string, msg: { error?: string; notice?: string }): never {
  const q = new URLSearchParams({ b: businessId, ...msg });
  redirect(`/owner?${q}`);
}

export async function setCounterPin(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const parsed = counterPinSchema.safeParse({
    pin: String(formData.get("pin") ?? ""),
    confirm_pin: String(formData.get("confirm_pin") ?? ""),
  });
  if (!parsed.success)
    ownerBack(businessId, { error: parsed.error.issues[0].message });
  const { error } = await supabase.rpc("set_counter_pin", {
    p_business_id: businessId,
    p_pin: parsed.data.pin,
  });
  if (error) ownerBack(businessId, { error: error.message });
  revalidatePath("/owner");
  ownerBack(businessId, {
    notice: "Counter PIN saved. Any counter device already logged in must log in again.",
  });
}

export async function setCounterPinActive(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const active = formData.get("active") === "true";
  const { error } = await supabase.rpc("set_counter_pin_active", {
    p_business_id: businessId,
    p_active: active,
  });
  if (error) ownerBack(businessId, { error: error.message });
  revalidatePath("/owner");
  ownerBack(businessId, {
    notice: active
      ? "Counter login enabled."
      : "Counter login disabled. Logged-in counter devices are cut off.",
  });
}

export async function counterLogin(formData: FormData) {
  const slug = String(formData.get("slug") ?? "").trim().toLowerCase();
  const pin = String(formData.get("pin") ?? "");
  const back = (error: string): never =>
    redirect(`/counter?shop=${encodeURIComponent(slug)}&error=${encodeURIComponent(error)}`);

  if (!isSupabaseConfigured() || !isCounterAuthConfigured())
    back("Counter login is not set up yet. Ask the owner to finish server setup (see README).");
  if (!slug || !/^\d{4,8}$/.test(pin)) back("Invalid shop or PIN");

  const service = createServiceClient();
  if (!service) back("Counter login is not set up yet. Ask the owner to finish server setup (see README).");

  const { data, error } = await service!.rpc("verify_counter_pin", {
    p_slug: slug,
    p_pin: pin,
  });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row?.ok) back(row?.error ?? "Invalid shop or PIN");

  const { token } = mintCounterJwt({
    businessId: row.business_id,
    businessName: row.business_name,
    slug: row.slug,
    pinVersion: row.pin_version,
  });
  const cookieStore = await cookies();
  cookieStore.set(COUNTER_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/counter",
    maxAge: COUNTER_SESSION_SECONDS,
  });
  redirect("/counter");
}

export async function counterLogout() {
  const cookieStore = await cookies();
  cookieStore.set(COUNTER_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/counter",
    maxAge: 0,
  });
  redirect("/counter");
}
