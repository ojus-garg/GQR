import Link from "next/link";
import { redirect } from "next/navigation";
import { signup } from "@/app/actions/auth";
import { Field, Logo, Notice, SetupNotice, btnCls, cardCls, inputCls } from "@/components/ui";
import { getUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  if (await getUser()) redirect("/owner");
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10 sm:py-16">
      <div className={`${cardCls} w-full max-w-md p-6 shadow-lift sm:p-9`}>
        <Logo />
        <h1 className="mt-6 text-[28px] font-extrabold tracking-tight text-ink">Create your account</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">
        For business owners. You will add your shop next; it goes live after approval.
      </p>
        <div className="mt-7 space-y-4">
          {!isSupabaseConfigured() && <SetupNotice />}
          {params.error && (
            <Notice tone="error">
              {params.error === "setup" ? "Supabase is not configured yet (see README)." : params.error}
            </Notice>
          )}
          <form action={signup} className="space-y-5">
            <Field label="Your name">
              <input className={inputCls} name="full_name" autoComplete="name" />
            </Field>
            <Field label="Email">
              <input className={inputCls} name="email" type="email" required autoComplete="email" />
            </Field>
            <Field label="Password" hint="At least 8 characters.">
              <input className={inputCls} name="password" type="password" required minLength={8} autoComplete="new-password" />
            </Field>
            <button className={`${btnCls} w-full rounded-2xl py-3.5 text-base`} type="submit">Create account</button>
          </form>
          <p className="border-t border-line-soft pt-4 text-sm text-ink-soft">
            Already registered? <Link className="font-semibold text-brand underline-offset-4 hover:underline" href="/login">Log in</Link>
          </p>
        </div>
      </div>
    </main>
  );
}
