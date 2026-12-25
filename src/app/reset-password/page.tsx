import Link from "next/link";
import { updatePassword } from "@/app/actions/auth";
import { Field, Logo, Notice, SetupNotice, btnCls, cardCls, inputCls } from "@/components/ui";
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
    <main className="flex min-h-dvh items-center justify-center px-4 py-10 sm:py-16">
      <div className={`${cardCls} w-full max-w-md p-6 shadow-lift sm:p-9`}>
        <Logo />
        <h1 className="mt-6 text-[28px] font-extrabold tracking-tight text-ink">Set a new password</h1>
        <div className="mt-7 space-y-4">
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
          <form action={updatePassword} className="space-y-5">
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
            <button className={`${btnCls} w-full rounded-2xl py-3.5 text-base`} type="submit">
              Update password
            </button>
          </form>
          <p className="border-t border-line-soft pt-4 text-sm text-ink-soft">
            <Link className="font-semibold text-brand underline-offset-4 hover:underline" href="/login">
              Back to log in
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
