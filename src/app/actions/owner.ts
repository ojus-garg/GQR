"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireMember } from "@/lib/owner";
import { createClient } from "@/lib/supabase/server";
import {
  buildHours,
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
  const { error } = await supabase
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
    .eq("id", businessId);
  if (error)
    redirect(`/owner?b=${businessId}&error=${encodeURIComponent(error.message)}`);
  revalidatePath("/owner");
  redirect(`/owner?b=${businessId}&notice=saved`);
}
