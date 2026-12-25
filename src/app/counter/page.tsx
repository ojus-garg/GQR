// Shell only (Stage 5). PIN login + realtime stamp/redemption queue land
// here. Counter auth design (scoped server-issued session) is still pending;
// see TODOs in supabase/migrations/0001_foundation.sql.
export default function CounterPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-2xl font-bold">Counter</h1>
      <p className="mt-2 text-neutral-600">
        Coming in Stage 5: PIN login and live stamp approvals. This page is an
        honest placeholder — nothing here works yet.
      </p>
    </main>
  );
}
