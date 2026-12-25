// Shell only (Stage 2). Real admin auth + business approval land here;
// access must be enforced server-side + RLS, never by hiding this route.
export default function AdminPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-2xl font-bold">Platform admin</h1>
      <p className="mt-2 text-neutral-600">
        Coming in Stage 2: business approvals, subscriptions and platform
        overview. This page is an honest placeholder — nothing here works yet.
      </p>
    </main>
  );
}
