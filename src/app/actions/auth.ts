"use server";

import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { z } from "zod";
import { log } from "@/lib/log";
import { getSiteUrl } from "@/lib/site-url";
import { credentialsSchema } from "@/lib/validation";

/** Internal-path whitelist: no protocol-relative, backslash, control-char
 *  or encoded-separator tricks (open-redirect hardening). */
const NEXT_PREFIXES = ["/owner", "/admin", "/counter", "/my-cards", "/shop", "/login", "/signup"];
function safeNext(raw: FormDataEntryValue | null) {
  const next = typeof raw === "string" ? raw.trim() : "";
  if (
    !next.startsWith("/") || next.startsWith("//") ||
    /[\\\u0000-\u001f\u007f\s]/.test(next) ||
    /%(?:2f|5c)/i.test(next)
  ) return "/owner";
  const path = next.split(/[?#]/)[0];
  const allowed = path === "/" || NEXT_PREFIXES.some(
    (p) => path === p || path.startsWith(`${p}/`),
  );
  return allowed ? next : "/owner";
}

export async function login(formData: FormData) {
  if (!isSupabaseConfigured()) redirect("/login?error=setup");
  const parsed = credentialsSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) redirect("/login?error=invalid");
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) redirect("/login?error=credentials");
  redirect(safeNext(formData.get("next")));
}

export async function signup(formData: FormData) {
  if (!isSupabaseConfigured()) redirect("/signup?error=setup");
  const parsed = credentialsSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success)
    redirect(`/signup?error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    ...parsed.data,
    options: {
      data: { full_name: String(formData.get("full_name") ?? "").trim() || null },
    },
  });
  if (error) redirect(`/signup?error=${encodeURIComponent(error.message)}`);
  // With email confirmation on, there is no session yet.
  if (!data.session) redirect("/login?notice=confirm-email");
  redirect("/owner");
}

export async function logout() {
  if (isSupabaseConfigured()) {
    const supabase = await createClient();
    await supabase.auth.signOut();
  }
  redirect("/login");
}

/** Forgot password: always the same notice (no account enumeration). */
export async function requestPasswordReset(formData: FormData) {
  if (!isSupabaseConfigured()) redirect("/forgot-password?error=setup");
  const email = z.string().trim().email().safeParse(formData.get("email"));
  if (!email.success) redirect("/forgot-password?error=invalid-email");
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email.data, {
    redirectTo: `${await getSiteUrl()}/reset-password`,
  });
  if (error) log.warn("auth.password_reset_failed", { code: error.code ?? null });
  redirect("/forgot-password?notice=sent");
}

/** Set a new password from the recovery-link session (/reset-password). */
export async function updatePassword(formData: FormData) {
  if (!isSupabaseConfigured()) redirect("/reset-password?error=setup");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? formData.get("confirm_password") ?? "");
  if (password.length < 8)
    redirect(`/reset-password?error=${encodeURIComponent("Password must be at least 8 characters")}`);
  if (password !== confirm)
    redirect(`/reset-password?error=${encodeURIComponent("Passwords do not match")}`);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/forgot-password?error=link-expired");
  const { error } = await supabase.auth.updateUser({ password });
  if (error) redirect(`/reset-password?error=${encodeURIComponent(error.message)}`);
  redirect("/login?notice=password-updated");
}
