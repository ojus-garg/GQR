import { cookies } from "next/headers";
import { counterLogin } from "@/app/actions/counter";
import { CounterQueue } from "@/components/counter-queue";
import { Field, Notice, btnCls, inputCls } from "@/components/ui";
import {
  COUNTER_COOKIE,
  isCounterAuthConfigured,
  verifyCounterJwt,
} from "@/lib/counter-auth";
import { isSupabaseConfigured, publicEnv } from "@/lib/env";

/**
 * Counter device screen (Stage 5). Login = shop slug + PIN, verified in
 * Postgres with lockout; session is a scoped JWT in an httpOnly cookie.
 * This identity can only see/decide this shop's pending loyalty requests —
 * no owner, admin or customer-list access (RLS + RPC claims, migration 0005).
 */
export default async function CounterPage({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string; error?: string }>;
}) {
  const params = await searchParams;

  if (!isSupabaseConfigured() || !isCounterAuthConfigured()) {
    return (
      <main className="mx-auto max-w-md px-4 py-16">
        <h1 className="text-2xl font-bold">GQR Counter</h1>
        <div className="mt-4">
          <Notice>
            Counter login is not set up yet. The owner must configure Supabase
            plus <code>SUPABASE_SERVICE_ROLE_KEY</code> and{" "}
            <code>SUPABASE_JWT_SECRET</code> on the server and apply migration
            0005 (see README). Nothing is faked in the meantime.
          </Notice>
        </div>
      </main>
    );
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(COUNTER_COOKIE)?.value;
  const session = verifyCounterJwt(token);
  if (session && token) {
    const env = publicEnv();
    return (
      <CounterQueue
        supabaseUrl={env.NEXT_PUBLIC_SUPABASE_URL}
        anonKey={env.NEXT_PUBLIC_SUPABASE_ANON_KEY}
        token={token}
        businessId={session.businessId}
        businessName={session.businessName}
        sessionExpiresAt={session.expiresAt}
      />
    );
  }

  return (
    <main className="mx-auto max-w-md px-4 py-16">
      <p className="text-sm font-semibold tracking-widest text-amber-700 uppercase">
        GQR Counter
      </p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">Counter login</h1>
      <p className="mt-2 text-sm text-neutral-600">
        Enter the shop name from its GQR link and the counter PIN set by the
        owner. This device will only see stamp and reward approvals.
      </p>
      {params.error && (
        <div className="mt-4">
          <Notice tone="error">{params.error}</Notice>
        </div>
      )}
      <form action={counterLogin} className="mt-6 space-y-4">
        <Field label="Shop link name" hint="The part after /shop/ in your GQR link.">
          <input
            className={inputCls}
            name="slug"
            required
            autoCapitalize="none"
            autoCorrect="off"
            defaultValue={params.shop ?? ""}
            placeholder="e.g. brew-bros"
          />
        </Field>
        <Field label="Counter PIN">
          <input
            className={`${inputCls} text-center text-2xl tracking-[0.4em]`}
            name="pin"
            required
            type="password"
            inputMode="numeric"
            autoComplete="off"
            pattern="[0-9]{4,8}"
            maxLength={8}
            placeholder="••••"
          />
        </Field>
        <button className={`${btnCls} w-full py-3 text-base`} type="submit">
          Open counter
        </button>
      </form>
    </main>
  );
}
