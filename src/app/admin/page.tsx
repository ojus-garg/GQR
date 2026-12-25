import Link from "next/link";
import {
  Notice, SetupNotice, Shell, StatusBadge, btnCls, btnGhostCls,
  categoryLabel, formatDate, inputCls,
} from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; category?: string }>;
}) {
  const params = await searchParams;
  if (!isSupabaseConfigured())
    return (
      <Shell title="Platform admin">
        <SetupNotice />
      </Shell>
    );
  const user = await requireAdmin();
  const supabase = await createClient();

  const { data: all } = await supabase
    .from("businesses")
    .select("status")
    .is("deleted_at", null);
  const counts = { total: 0, active: 0, pending: 0, suspended: 0, rejected: 0, expired: 0 };
  for (const row of all ?? []) {
    counts.total += 1;
    if (row.status in counts) counts[row.status as keyof typeof counts] += 1;
  }
  const { count: expiredSubs } = await supabase
    .from("business_subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("status", "active")
    .lt("ends_at", new Date().toISOString());

  let query = supabase
    .from("businesses")
    .select("id, slug, name, category, status, city, state, phone_e164, created_at")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(200);
  if (params.status) query = query.eq("status", params.status);
  if (params.category) query = query.eq("category", params.category);
  if (params.q) {
    const q = params.q.replace(/[%_,()]/g, " ").trim();
    if (q) query = query.or(`name.ilike.%${q}%,city.ilike.%${q}%,slug.ilike.%${q}%`);
  }
  const { data: businesses, error } = await query;
  const { data: auditRows } = await supabase
    .from("platform_audit_logs")
    .select("id, action, entity_type, actor_user_id, created_at, businesses(name)")
    .order("created_at", { ascending: false })
    .limit(20);

  return (
    <Shell title="Platform admin" email={user.email}>
      <div className="space-y-6">
        <p className="text-sm">
          <Link className="underline" href="/admin/messages">
            Messaging usage →
          </Link>
        </p>
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {(
            [
              ["Total", counts.total], ["Active", counts.active],
              ["Pending", counts.pending], ["Suspended", counts.suspended],
              ["Expired shops", counts.expired], ["Lapsed subs", expiredSubs ?? 0],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="rounded-2xl border border-neutral-200 bg-white p-4">
              <p className="text-2xl font-bold">{value}</p>
              <p className="text-xs tracking-wide text-neutral-500 uppercase">{label}</p>
            </div>
          ))}
        </section>

        <form method="get" className="flex flex-wrap gap-2">
          <input className={`${inputCls} min-w-48 flex-1`} name="q" placeholder="Search name, city or slug" defaultValue={params.q ?? ""} />
          <select className={`${inputCls} w-auto`} name="status" defaultValue={params.status ?? ""}>
            <option value="">All statuses</option>
            {["pending", "active", "suspended", "rejected", "expired"].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select className={`${inputCls} w-auto`} name="category" defaultValue={params.category ?? ""}>
            <option value="">All categories</option>
            <option value="food_drink">Food &amp; drink</option>
            <option value="salon_beauty">Salon &amp; beauty</option>
          </select>
          <button className={btnCls} type="submit">Filter</button>
          <Link className={btnGhostCls} href="/admin">Reset</Link>
        </form>

        {error && <Notice tone="error">{error.message}</Notice>}
        {!businesses?.length ? (
          <Notice>No businesses match. Registrations will appear here for approval.</Notice>
        ) : (
          <section className="overflow-x-auto rounded-2xl border border-neutral-200 bg-white">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-neutral-200 text-neutral-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Business</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Location</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Registered</th>
                </tr>
              </thead>
              <tbody>
                {businesses.map((b) => (
                  <tr key={b.id} className="border-b border-neutral-100 last:border-0 hover:bg-neutral-50">
                    <td className="px-4 py-3">
                      <Link className="font-medium text-amber-700 underline" href={`/admin/businesses/${b.id}`}>
                        {b.name}
                      </Link>
                      <span className="block text-xs text-neutral-500">/shop/{b.slug}</span>
                    </td>
                    <td className="px-4 py-3">{categoryLabel(b.category)}</td>
                    <td className="px-4 py-3">{[b.city, b.state].filter(Boolean).join(", ") || "—"}</td>
                    <td className="px-4 py-3"><StatusBadge status={b.status} /></td>
                    <td className="px-4 py-3">{formatDate(b.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <section className="rounded-2xl border border-neutral-200 bg-white p-5">
          <h2 className="mb-3 font-bold">Recent audit log</h2>
          {auditRows?.length ? (
            <ul className="space-y-1.5 text-sm text-neutral-700">
              {auditRows.map((row) => {
                const biz = row.businesses as unknown as { name: string } | null;
                return (
                  <li key={row.id} className="flex flex-wrap justify-between gap-2 border-b border-neutral-100 pb-1.5 last:border-0">
                    <span>
                      <strong>{row.action}</strong> · {row.entity_type}
                      {biz ? ` · ${biz.name}` : ""}
                      {row.actor_user_id
                        ? ` · actor …${row.actor_user_id.slice(-6)}`
                        : " · system"}
                    </span>
                    <span className="text-neutral-500">{formatDate(row.created_at)}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-neutral-500">No audit entries yet.</p>
          )}
          <p className="mt-3 text-xs text-neutral-500">
            Latest 20 entries. Approvals, status and subscription changes are
            recorded here.
          </p>
        </section>
      </div>
    </Shell>
  );
}
