import Link from "next/link";
import { requestPasswordReset } from "@/app/actions/auth";
import { Field, Notice, SetupNotice, btnCls, inputCls } from "@/components/ui";
import { isSupabaseConfigured } from "@/lib/env";

/** Owner/admin password reset, step 1: request the email link. */
export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const params = await searchParams;
  return (
    <main className="mx-auto max-w-sm px-4 py-16">
      <p className="text-sm font-semibold tracking-widest text-amber-700 uppercase">GQR</p>
      <h1 className="mt-2 text-2xl font-bold">Forgot password</h1>
      <p className="mt-2 text-sm text-neutral-600">
        Enter the email you registered with. If an account exists for it, we
        email a link to set a new password — the reply is the same either
        way, so this page cannot be used to check who has an account.
      </p>
      <div className="mt-6 space-y-4">
        {!isSupabaseConfigured() && <SetupNotice />}
        {params.notice === "sent" && (
          <Notice tone="success">
            If an account exists for that email, a reset link is on its way.
            Check your inbox (and spam) — the link expires, so use it soon.
          </Notice>
        )}
        {params.error && (
          <Notice tone="error">
            {params.error === "setup"
              ? "Password reset is not set up yet — Supabase (and its email sending) must be configured first (see README)."
              : params.error === "invalid-email"
                ? "Enter a valid email address."
                : params.error === "link-expired"
                  ? "That reset link has expired or was already used. Request a fresh one below."
                  : params.error}
          </Notice>
        )}
        <form action={requestPasswordReset} className="space-y-4">
          <Field label="Email">
            <input className={inputCls} name="email" type="email" required autoComplete="email" />
          </Field>
          <button className={`${btnCls} w-full`} type="submit">
            Email me a reset link
          </button>
        </form>
        <p className="text-sm text-neutral-600">
          Remembered it?{" "}
          <Link className="font-medium text-amber-700 underline" href="/login">
            Log in
          </Link>
        </p>
      </div>
    </main>
  );
}
