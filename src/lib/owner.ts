import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type Business = {
  id: string; slug: string; name: string; category: string; status: string;
  description: string | null; logo_url: string | null; cover_url: string | null;
  address: string | null; city: string | null; state: string | null;
  phone_e164: string | null; google_maps_url: string | null;
  google_review_url: string | null;
  social_links: Record<string, string> | null; created_at: string;
};

/** Businesses the signed-in user belongs to (RLS-scoped). */
export async function getMyBusinesses(): Promise<Business[]> {
  const user = await requireUser();
  const supabase = await createClient();
  const { data: memberships } = await supabase
    .from("business_memberships")
    .select("business_id")
    .eq("user_id", user.id);
  const ids = (memberships ?? []).map((m) => m.business_id);
  if (!ids.length) return [];
  const { data } = await supabase
    .from("businesses")
    .select("*")
    .in("id", ids)
    .is("deleted_at", null)
    .order("created_at");
  return (data ?? []) as Business[];
}

/**
 * Server-side membership gate for every owner write. The client-sent
 * business_id is never trusted: it must match a membership row for the
 * signed-in user, and RLS re-checks the same rule in Postgres.
 */
export async function requireMember(businessId: string) {
  const user = await requireUser();
  const supabase = await createClient();
  const { data: membership } = await supabase
    .from("business_memberships")
    .select("business_id, role")
    .eq("business_id", businessId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!membership) redirect("/owner?error=Not%20your%20business");
  const { data: business } = await supabase
    .from("businesses")
    .select("id, slug, category, status")
    .eq("id", businessId)
    .maybeSingle();
  if (!business) redirect("/owner?error=Business%20not%20found");
  return { user, supabase, business };
}

export function formatPrice(paise: number) {
  const rupees = paise / 100;
  return `₹${Number.isInteger(rupees) ? rupees : rupees.toFixed(2)}`;
}
