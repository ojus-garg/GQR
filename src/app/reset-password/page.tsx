import Link from "next/link";
import { updatePassword } from "@/app/actions/auth";
import { Field, Notice, SetupNotice, btnCls, inputCls } from "@/components/ui";
import { getUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";

/**
 * Owner/admin password reset, step 2. Opened from the emailed link, which
 * establishes a short-lived recovery session; without one the form cannot
 * work and we say so instead of failing silently.
 */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const params = await searchParams;
  const user = isSupabaseConfigured() ? await getUser() : null;
  return (
    <main className="mx-auto max-w-sm px-4 py-16">
      <p className="text-sm font-semibold tracking-widest text-amber-700 uppercase">GQR</p>
      <h1 className="mt-2 text-2xl font-bold">Set a new password</h1>
      <div className="mt-6 space-y-4">
        {!isSupabaseConfigured() && <SetupNotice />}
        {isSupabaseConfigured() && !user && (
          <Notice tone="error">
            This page only works from the reset link in your email, and that
            link may have expired.{" "}
            <Link className="font-medium underline" href="/forgot-password">
              Request a fresh link
            </Link>
            .
          </Notice>
        )}
        {params.notice && <Notice tone="success">{params.notice}</Notice>}
        {params.error && (
          <Notice tone="error">
            {params.error === "setup"
              ? "Password reset is not set up yet — Supabase must be configured first (see README)."
              : params.error}
          </Notice>
        )}
        <form action={updatePassword} className="space-y-4">
          <Field label="New password" hint="At least 8 characters.">
            <input
              className={inputCls}
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
            />
          </Field>
          <Field label="Confirm new password">
            <input
              className={inputCls}
              name="confirm"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
            />
          </Field>
          <button className={`${btnCls} w-full`} type="submit">
            Update password
          </button>
        </form>
        <p className="text-sm text-neutral-600">
          <Link className="font-medium text-amber-700 underline" href="/login">
            Back to log in
          </Link>
        </p>
      </div>
    </main>
  );
}
