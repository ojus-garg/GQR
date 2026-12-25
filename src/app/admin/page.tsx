import Link from "next/link";
import {
  Notice, SetupNotice, Shell, StatCard, StatusBadge, btnCls,
  btnGhostCls, cardCls, categoryLabel, formatDate, inputCls, tableWrapCls,
  tdCls, thCls,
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
      <Shell title="Platform admin" nav={[
          { href: "/admin", label: "Businesses", active: true },
          { href: "/admin/messages", label: "Messages" },
        ]}>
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
    <Shell title="Platform admin" email={user.email} nav={[
          { href: "/admin", label: "Businesses", active: true },
          { href: "/admin/messages", label: "Messages" },
        ]}>
      <div className="space-y-5 sm:space-y-6">
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {(
            [
              ["Total", counts.total], ["Active", counts.active],
              ["Pending", counts.pending], ["Suspended", counts.suspended],
              ["Expired shops", counts.expired], ["Lapsed subs", expiredSubs ?? 0],
            ] as const
          ).map(([label, value]) => (
            <StatCard key={label} label={label} value={value} />
          ))}
        </section>

        <form method="get" className={`${cardCls} flex flex-wrap items-center gap-2 p-3 sm:p-4`}>
          <span className="min-w-48 flex-1"><input className={inputCls} name="q" placeholder="Search name, city or slug" defaultValue={params.q ?? ""} /></span>
          <span className="w-full sm:w-44"><select className={inputCls} name="status" defaultValue={params.status ?? ""}>
            <option value="">All statuses</option>
            {["pending", "active", "suspended", "rejected", "expired"].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select></span>
          <span className="w-full sm:w-48"><select className={inputCls} name="category" defaultValue={params.category ?? ""}>
            <option value="">All categories</option>
            <option value="food_drink">Food &amp; drink</option>
            <option value="salon_beauty">Salon &amp; beauty</option>
          </select></span>
          <button className={btnCls} type="submit">Filter</button>
          <Link className={btnGhostCls} href="/admin">Reset</Link>
        </form>

        {error && <Notice tone="error">{error.message}</Notice>}
        {!businesses?.length ? (
          <Notice>No businesses match. Registrations will appear here for approval.</Notice>
        ) : (
          <section className={tableWrapCls}>
            <table className="w-full min-w-[680px] text-left">
              <thead className="border-b border-line-soft bg-cream/60">
                <tr>
                  <th className={thCls}>Business</th>
                  <th className={thCls}>Category</th>
                  <th className={thCls}>Location</th>
                  <th className={thCls}>Status</th>
                  <th className={thCls}>Registered</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {businesses.map((b) => (
                  <tr key={b.id} className="transition hover:bg-cream/50">
                    <td className={tdCls}>
                      <Link className="font-bold text-ink underline decoration-brand/40 underline-offset-2 transition hover:text-brand hover:decoration-brand" href={`/admin/businesses/${b.id}`}>
                        {b.name}
                      </Link>
                      <span className="block text-xs text-muted">/shop/{b.slug}</span>
                    </td>
                    <td className={tdCls}>{categoryLabel(b.category)}</td>
                    <td className={tdCls}>{[b.city, b.state].filter(Boolean).join(", ") || "—"}</td>
                    <td className={tdCls}><StatusBadge status={b.status} /></td>
                    <td className={tdCls}>{formatDate(b.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-3 text-lg font-bold tracking-tight text-ink">Recent audit log</h2>
          {auditRows?.length ? (
            <ul className="divide-y divide-line-soft text-sm text-ink-soft">
              {auditRows.map((row) => {
                const biz = row.businesses as unknown as { name: string } | null;
                return (
                  <li key={row.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span>
                      <strong>{row.action}</strong> · {row.entity_type}
                      {biz ? ` · ${biz.name}` : ""}
                      {row.actor_user_id
                        ? ` · actor …${row.actor_user_id.slice(-6)}`
                        : " · system"}
                    </span>
                    <span className="text-muted">{formatDate(row.created_at)}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed border-line bg-cream/50 px-4 py-6 text-center text-sm text-muted">No audit entries yet.</p>
          )}
          <p className="mt-3 text-xs text-muted">
            Latest 20 entries. Approvals, status and subscription changes are
            recorded here.
          </p>
        </section>
      </div>
    </Shell>
  );
}
