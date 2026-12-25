import Link from "next/link";
import { requestPasswordReset } from "@/app/actions/auth";
import { Field, Logo, Notice, SetupNotice, btnCls, cardCls, inputCls } from "@/components/ui";
import { isSupabaseConfigured } from "@/lib/env";

/** Owner/admin password reset, step 1: request the email link. */
export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const params = await searchParams;
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10 sm:py-16">
      <div className={`${cardCls} w-full max-w-md p-6 shadow-lift sm:p-9`}>
        <Logo />
        <h1 className="mt-6 text-[28px] font-extrabold tracking-tight text-ink">Forgot password</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">
        Enter the email you registered with. If an account exists for it, we
        email a link to set a new password — the reply is the same either
        way, so this page cannot be used to check who has an account.
      </p>
        <div className="mt-7 space-y-4">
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
          <form action={requestPasswordReset} className="space-y-5">
            <Field label="Email">
              <input className={inputCls} name="email" type="email" required autoComplete="email" />
            </Field>
            <button className={`${btnCls} w-full rounded-2xl py-3.5 text-base`} type="submit">
              Email me a reset link
            </button>
          </form>
          <p className="border-t border-line-soft pt-4 text-sm text-ink-soft">
            Remembered it?{" "}
            <Link className="font-semibold text-brand underline-offset-4 hover:underline" href="/login">
              Log in
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
