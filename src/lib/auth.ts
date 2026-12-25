import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

/** Current user or null. Never throws when Supabase env is missing. */
export async function getUser() {
  if (!isSupabaseConfigured()) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

export async function requireUser(next = "/owner") {
  const user = await getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  return user;
}

/** Server-side admin check against user_roles (RLS + RPCs re-check too). */
export async function isPlatformAdmin(userId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .eq("role", "platform_admin")
    .maybeSingle();
  return Boolean(data);
}

export async function requireAdmin() {
  const user = await requireUser("/admin");
  if (!(await isPlatformAdmin(user.id))) redirect("/owner?error=not-admin");
  return user;
}
