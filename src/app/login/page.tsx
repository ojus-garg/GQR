import Link from "next/link";
import { redirect } from "next/navigation";
import { login } from "@/app/actions/auth";
import { Field, Logo, Notice, SetupNotice, btnCls, cardCls, inputCls } from "@/components/ui";
import { getUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";

const ERRORS: Record<string, string> = {
  setup: "Supabase is not configured yet (see README).",
  invalid: "Enter a valid email and a password of at least 8 characters.",
  credentials: "Wrong email or password, or email not confirmed yet.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; notice?: string }>;
}) {
  const params = await searchParams;
  const next =
    params.next?.startsWith("/") && !params.next.startsWith("//")
      ? params.next
      : "/owner";
  if (await getUser()) redirect(next);
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10 sm:py-16">
      <div className={`${cardCls} w-full max-w-md p-6 shadow-lift sm:p-9`}>
        <Logo />
        <h1 className="mt-6 text-[28px] font-extrabold tracking-tight text-ink">Log in</h1>
        <p className="mt-1.5 text-sm text-muted">Welcome back to your shop dashboard.</p>
        <div className="mt-7 space-y-4">
          {!isSupabaseConfigured() && <SetupNotice />}
          {params.notice === "confirm-email" && (
            <Notice tone="success">Account created. Confirm your email, then log in.</Notice>
          )}
          {params.notice === "reset-email-sent" && (
            <Notice tone="success">
              If an account exists for that email, a password-reset link is on
              its way. Check your inbox (and spam).
            </Notice>
          )}
          {params.notice === "password-updated" && (
            <Notice tone="success">Password updated. Log in with the new password.</Notice>
          )}
          {params.error && <Notice tone="error">{ERRORS[params.error] ?? params.error}</Notice>}
          <form action={login} className="space-y-5">
            <input type="hidden" name="next" value={next} />
            <Field label="Email">
              <input className={inputCls} name="email" type="email" required autoComplete="email" />
            </Field>
            <Field label="Password">
              <input className={inputCls} name="password" type="password" required autoComplete="current-password" />
            </Field>
            <button className={`${btnCls} w-full rounded-2xl py-3.5 text-base`} type="submit">Log in</button>
          </form>
          <p className="text-sm text-ink-soft">
            <Link className="font-semibold text-brand underline-offset-4 hover:underline" href="/forgot-password">
              Forgot password?
            </Link>
          </p>
          <p className="border-t border-line-soft pt-4 text-sm text-ink-soft">
            New business? <Link className="font-semibold text-brand underline-offset-4 hover:underline" href="/signup">Create an account</Link>
          </p>
        </div>
      </div>
    </main>
  );
}
