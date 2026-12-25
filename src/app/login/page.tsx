import Link from "next/link";
import { redirect } from "next/navigation";
import { login } from "@/app/actions/auth";
import { Field, Notice, SetupNotice, btnCls, inputCls } from "@/components/ui";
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
    <main className="mx-auto max-w-sm px-4 py-16">
      <p className="text-sm font-semibold tracking-widest text-amber-700 uppercase">GQR</p>
      <h1 className="mt-2 text-2xl font-bold">Log in</h1>
      <div className="mt-6 space-y-4">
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
        <form action={login} className="space-y-4">
          <input type="hidden" name="next" value={next} />
          <Field label="Email">
            <input className={inputCls} name="email" type="email" required autoComplete="email" />
          </Field>
          <Field label="Password">
            <input className={inputCls} name="password" type="password" required autoComplete="current-password" />
          </Field>
          <button className={`${btnCls} w-full`} type="submit">Log in</button>
        </form>
        <p className="text-sm text-neutral-600">
          <Link className="font-medium text-amber-700 underline" href="/forgot-password">
            Forgot password?
          </Link>
        </p>
        <p className="text-sm text-neutral-600">
          New business? <Link className="font-medium text-amber-700 underline" href="/signup">Create an account</Link>
        </p>
      </div>
    </main>
  );
}
