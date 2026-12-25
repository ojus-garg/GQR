"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireMember } from "@/lib/owner";
import { createClient } from "@/lib/supabase/server";
import {
  buildHours,
  businessHoursSchema,
  businessProfileSchema,
  onboardingSchema,
  socialLinks,
} from "@/lib/validation";

function formObject(formData: FormData) {
  return Object.fromEntries(
    [...formData.entries()].filter(([k]) => k !== "closed_days"),
  );
}

export async function createBusiness(formData: FormData) {
  await requireUser();
  const parsed = onboardingSchema.safeParse({
    ...formObject(formData),
    closed_days: formData.getAll("closed_days"),
  });
  if (!parsed.success)
    redirect(`/owner?error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  const d = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_business_with_owner", {
    p_name: d.name,
    p_category: d.category,
    p_description: d.description ?? null,
    p_address: d.address ?? null,
    p_city: d.city ?? null,
    p_state: d.state ?? null,
    p_phone_e164: d.phone ?? null,
    p_google_maps_url: d.google_maps_url ?? null,
    p_google_review_url: d.google_review_url ?? null,
    p_social_links: socialLinks(d),
    p_hours: buildHours(d.opens_at || undefined, d.closes_at || undefined, d.closed_days),
  });
  if (error) redirect(`/owner?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/owner");
  redirect(`/owner?b=${data}&notice=created`);
}

/** Owner edits allowed profile fields only; status/slug/category are
 *  blocked by the DB guard trigger even if a crafted request sends them. */
export async function updateBusinessProfile(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  // Membership gate: without it a crafted id updates 0 rows via RLS but
  // still reports "saved". requireMember fails loudly instead.
  const { supabase } = await requireMember(businessId);
  const parsed = businessProfileSchema.safeParse(formObject(formData));
  if (!businessId || !parsed.success)
    redirect(
      `/owner?b=${businessId}&error=${encodeURIComponent(parsed.success ? "Missing business" : parsed.error.issues[0].message)}`,
    );
  const d = parsed.data;
  const { data: rows, error } = await supabase
    .from("businesses")
    .update({
      name: d.name,
      description: d.description ?? null,
      address: d.address ?? null,
      city: d.city ?? null,
      state: d.state ?? null,
      phone_e164: d.phone ?? null,
      google_maps_url: d.google_maps_url ?? null,
      google_review_url: d.google_review_url ?? null,
      social_links: socialLinks(d),
    })
    .eq("id", businessId)
    .select("id");
  if (error)
    redirect(`/owner?b=${businessId}&error=${encodeURIComponent(error.message)}`);
  if (!rows?.length)
    redirect(`/owner?b=${businessId}&error=${encodeURIComponent("Business not found")}`);
  revalidatePath("/owner");
  redirect(`/owner?b=${businessId}&notice=saved`);
}

/** Owner edits opening hours. Fields: opens_at, closes_at, closed_days[]
 *  (both times or neither; both blank clears hours). */
export async function updateBusinessHours(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const back = (msg: { error?: string; notice?: string }): never =>
    redirect(`/owner?b=${businessId}&${new URLSearchParams(msg)}`);
  const parsed = businessHoursSchema.safeParse({
    opens_at: formData.get("opens_at") ?? "",
    closes_at: formData.get("closes_at") ?? "",
    closed_days: formData.getAll("closed_days"),
  });
  if (!parsed.success) return back({ error: parsed.error.issues[0].message });
  const d = parsed.data;
  if (!d.opens_at || !d.closes_at) {
    const { error } = await supabase.from("business_hours")
      .delete().eq("business_id", businessId);
    if (error) back({ error: error.message });
  } else {
    const rows = buildHours(d.opens_at, d.closes_at, d.closed_days)
      .map((h) => ({ business_id: businessId, ...h }));
    const { data, error } = await supabase.from("business_hours")
      .upsert(rows, { onConflict: "business_id,day_of_week" })
      .select("id");
    if (error) back({ error: error.message });
    if (!data?.length) back({ error: "Could not save hours." });
  }
  revalidatePath("/owner");
  back({ notice: "saved" });
}

/** Toggle public menu visibility. Fields: business_id, menu_visible. */
export async function setMenuVisible(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const raw = String(formData.get("menu_visible") ?? "").toLowerCase();
  const menuVisible = ["true", "on", "1", "yes"].includes(raw);
  const { data, error } = await supabase.from("business_settings")
    .upsert({ business_id: businessId, menu_visible: menuVisible },
      { onConflict: "business_id" })
    .select("business_id");
  if (error)
    redirect(`/owner?b=${businessId}&error=${encodeURIComponent(error.message)}`);
  if (!data?.length)
    redirect(`/owner?b=${businessId}&error=${encodeURIComponent("Could not save menu visibility")}`);
  revalidatePath("/owner");
  redirect(`/owner?b=${businessId}&notice=saved`);
}
