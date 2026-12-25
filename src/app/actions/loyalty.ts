"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ownImageUrl } from "@/lib/image-url";
import { requireMember } from "@/lib/owner";
import {
  loyaltySettingsSchema, rewardSchema, toE164India,
} from "@/lib/validation";

/**
 * Loyalty writes. Membership is re-verified server-side for every action;
 * stamp/redemption decisions go through the transactional RPCs in
 * migration 0004, which re-check authorization, eligibility, expiry and
 * balance in Postgres. Until the Stage-5 counter exists, the owner
 * dashboard doubles as the decision queue (documented in the migration).
 */

function back(path: string, businessId: string, msg: { error?: string; notice?: string }): never {
  const q = new URLSearchParams({ b: businessId, ...msg });
  redirect(`${path}?${q}`);
}

function obj(formData: FormData) {
  return Object.fromEntries(formData.entries());
}

// ------------------------------------------------------- program + settings
export async function updateLoyaltySettings(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const parsed = loyaltySettingsSchema.safeParse(obj(formData));
  if (!parsed.success)
    back("/owner/loyalty", businessId, { error: parsed.error.issues[0].message });
  const d = parsed.data;
  const { data: programRows, error: programError } = await supabase
    .from("loyalty_programs")
    .upsert(
      { business_id: businessId, stamps_required: d.stamps_required, is_active: Boolean(d.program_active) },
      { onConflict: "business_id" },
    )
    .select("id");
  if (programError) back("/owner/loyalty", businessId, { error: programError.message });
  if (!programRows?.length) back("/owner/loyalty", businessId, { error: "Could not save loyalty settings." });
  const { data: settingsRows, error } = await supabase
    .from("business_settings")
    .upsert(
      {
        business_id: businessId,
        loyalty_enabled: Boolean(d.loyalty_enabled),
        max_stamps_per_day: d.max_stamps_per_day,
        min_stamp_gap_minutes: d.min_stamp_gap_minutes,
        inactivity_threshold_days: d.inactivity_threshold_days,
      },
      { onConflict: "business_id" },
    )
    .select("business_id");
  if (error) back("/owner/loyalty", businessId, { error: error.message });
  if (!settingsRows?.length) back("/owner/loyalty", businessId, { error: "Could not save loyalty settings." });
  revalidatePath("/owner/loyalty");
  back("/owner/loyalty", businessId, { notice: "Loyalty settings saved." });
}

// ------------------------------------------------------------------ rewards
async function programId(
  supabase: Awaited<ReturnType<typeof requireMember>>["supabase"],
  businessId: string,
) {
  const { data } = await supabase
    .from("loyalty_programs").select("id")
    .eq("business_id", businessId).maybeSingle();
  if (data) return data.id;
  const { data: created, error } = await supabase
    .from("loyalty_programs")
    .insert({ business_id: businessId, stamps_required: 10 })
    .select("id").single();
  if (error) throw new Error(error.message);
  return created.id;
}

function rewardValues(formData: FormData, businessId: string) {
  const parsed = rewardSchema.safeParse(obj(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const d = parsed.data;
  if (!ownImageUrl(businessId, d.image_url))
    return { error: "Photo must be uploaded through GQR" };
  return {
    values: {
      name: d.name,
      description: d.description ?? null,
      image_url: d.image_url ?? null,
      stamps_cost: d.stamps_cost,
      validity_days: d.validity_days ?? null,
      is_active: Boolean(d.is_active),
    },
  };
}

export async function createReward(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const { values, error: parseError } = rewardValues(formData, businessId);
  if (!values) back("/owner/loyalty", businessId, { error: parseError });
  const { error } = await supabase.from("loyalty_rewards").insert({
    ...values, business_id: businessId,
    program_id: await programId(supabase, businessId),
  });
  if (error) back("/owner/loyalty", businessId, { error: error.message });
  revalidatePath("/owner/loyalty");
  back("/owner/loyalty", businessId, { notice: "Reward added." });
}

export async function updateReward(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const { values, error: parseError } = rewardValues(formData, businessId);
  if (!values) back("/owner/loyalty", businessId, { error: parseError });
  const { data: rows, error } = await supabase.from("loyalty_rewards").update(values)
    .eq("id", String(formData.get("id"))).eq("business_id", businessId).select("id");
  if (error) back("/owner/loyalty", businessId, { error: error.message });
  if (!rows?.length) back("/owner/loyalty", businessId, { error: "That reward no longer exists." });
  revalidatePath("/owner/loyalty");
  back("/owner/loyalty", businessId, { notice: "Reward saved." });
}

export async function deleteReward(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const { data: rows, error } = await supabase.from("loyalty_rewards")
    .update({ deleted_at: new Date().toISOString(), is_active: false })
    .eq("id", String(formData.get("id"))).eq("business_id", businessId).select("id");
  if (error) back("/owner/loyalty", businessId, { error: error.message });
  if (!rows?.length) back("/owner/loyalty", businessId, { error: "That reward no longer exists." });
  revalidatePath("/owner/loyalty");
  back("/owner/loyalty", businessId, { notice: "Reward deleted." });
}

export async function toggleReward(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const { data: rows, error } = await supabase.from("loyalty_rewards")
    .update({ is_active: formData.get("is_active") === "true" })
    .eq("id", String(formData.get("id"))).eq("business_id", businessId).select("id");
  if (error) back("/owner/loyalty", businessId, { error: error.message });
  if (!rows?.length) back("/owner/loyalty", businessId, { error: "That reward no longer exists." });
  revalidatePath("/owner/loyalty");
  back("/owner/loyalty", businessId, {});
}

// ------------------------------------------------- customers + manual queue
/** Owner adds a customer by phone (manual/counter fallback; customer
 *  self-serve is WhatsApp OTP). */
export async function addCustomer(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const phone = toE164India(String(formData.get("phone") ?? ""));
  if (!phone) back("/owner/customers", businessId, { error: "Enter a valid mobile number" });
  const { error } = await supabase.rpc("get_or_create_customer", {
    p_business_id: businessId,
    p_phone_e164: phone,
    p_name: String(formData.get("name") ?? "").trim() || null,
  });
  if (error) back("/owner/customers", businessId, { error: error.message });
  revalidatePath("/owner/customers");
  back("/owner/customers", businessId, { notice: "Customer added." });
}

/** Create a stamp request for a customer (owner/counter fallback path;
 *  same eligibility rules as customer-initiated requests). */
export async function requestStampForCustomer(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const { error } = await supabase.rpc("request_stamp", {
    p_business_id: businessId,
    p_customer_id: String(formData.get("customer_id") ?? ""),
    p_idempotency_key: `owner:${randomUUID()}`,
  });
  if (error) back("/owner/customers", businessId, { error: error.message });
  revalidatePath("/owner/customers");
  back("/owner/customers", businessId, { notice: "Stamp request created — approve it below." });
}

async function decide(
  formData: FormData, fn: string, notice: string,
) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const arg = fn.includes("redemption") ? "p_redemption_id" : "p_request_id";
  const { data, error } = await supabase.rpc(fn, { [arg]: String(formData.get("id") ?? "") });
  if (error) back("/owner/customers", businessId, { error: error.message });
  // approve_* return 'expired' instead of raising so the expiry update commits.
  if (data === "expired") {
    revalidatePath("/owner/customers");
    back("/owner/customers", businessId, {
      error: "That request had already expired — ask the customer to request again.",
    });
  }
  revalidatePath("/owner/customers");
  back("/owner/customers", businessId, { notice });
}

export async function approveStamp(formData: FormData) {
  await decide(formData, "approve_stamp", "Stamp approved.");
}
export async function rejectStamp(formData: FormData) {
  await decide(formData, "reject_stamp", "Stamp request rejected.");
}
export async function approveRedemption(formData: FormData) {
  await decide(formData, "approve_redemption", "Reward redeemed.");
}
export async function rejectRedemption(formData: FormData) {
  await decide(formData, "reject_redemption", "Redemption rejected.");
}
