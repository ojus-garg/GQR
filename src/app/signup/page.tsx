import Link from "next/link";
import { redirect } from "next/navigation";
import { signup } from "@/app/actions/auth";
import { Field, Notice, SetupNotice, btnCls, inputCls } from "@/components/ui";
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
    <main className="mx-auto max-w-sm px-4 py-16">
      <p className="text-sm font-semibold tracking-widest text-amber-700 uppercase">GQR</p>
      <h1 className="mt-2 text-2xl font-bold">Create your account</h1>
      <p className="mt-2 text-sm text-neutral-600">
        For business owners. You will add your shop next; it goes live after approval.
      </p>
      <div className="mt-6 space-y-4">
        {!isSupabaseConfigured() && <SetupNotice />}
        {params.error && (
          <Notice tone="error">
            {params.error === "setup" ? "Supabase is not configured yet (see README)." : params.error}
          </Notice>
        )}
        <form action={signup} className="space-y-4">
          <Field label="Your name">
            <input className={inputCls} name="full_name" autoComplete="name" />
          </Field>
          <Field label="Email">
            <input className={inputCls} name="email" type="email" required autoComplete="email" />
          </Field>
          <Field label="Password" hint="At least 8 characters.">
            <input className={inputCls} name="password" type="password" required minLength={8} autoComplete="new-password" />
          </Field>
          <button className={`${btnCls} w-full`} type="submit">Create account</button>
        </form>
        <p className="text-sm text-neutral-600">
          Already registered? <Link className="font-medium text-amber-700 underline" href="/login">Log in</Link>
        </p>
      </div>
    </main>
  );
}
