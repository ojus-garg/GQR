"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const STATUSES = ["pending", "active", "suspended", "rejected", "expired"];

/** Every action re-checks admin server-side; the RPCs check again in DB. */
async function rpc(
  businessId: string,
  fn: string,
  args: Record<string, unknown>,
  notice: string,
) {
  await requireAdmin();
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, args);
  if (error)
    redirect(`/admin/businesses/${businessId}?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/admin");
  revalidatePath(`/admin/businesses/${businessId}`);
  redirect(`/admin/businesses/${businessId}?notice=${notice}`);
}

export async function setBusinessStatus(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!STATUSES.includes(status))
    redirect(`/admin/businesses/${businessId}?error=Invalid%20status`);
  await rpc(
    businessId,
    "admin_set_business_status",
    {
      p_business_id: businessId,
      p_status: status,
      p_reason: String(formData.get("reason") ?? "").trim() || null,
    },
    "status-updated",
  );
}

export async function assignSubscription(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const days = Number(formData.get("duration_days"));
  await rpc(
    businessId,
    "admin_assign_subscription",
    {
      p_business_id: businessId,
      p_plan_id: String(formData.get("plan_id") ?? ""),
      p_duration_days: Number.isInteger(days) && days > 0 ? days : null,
    },
    "subscription-assigned",
  );
}

export async function extendSubscription(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  await rpc(
    businessId,
    "admin_extend_subscription",
    { p_business_id: businessId, p_days: Number(formData.get("days")) },
    "subscription-extended",
  );
}

export async function suspendSubscription(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  await rpc(
    businessId,
    "admin_suspend_subscription",
    { p_business_id: businessId },
    "subscription-suspended",
  );
}
