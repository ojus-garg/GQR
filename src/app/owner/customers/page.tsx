import Link from "next/link";
import {
  addCustomer, approveRedemption, approveStamp, rejectRedemption,
  rejectStamp, requestStampForCustomer,
} from "@/app/actions/loyalty";
import { sendWinBackCampaign } from "@/app/actions/whatsapp";
import {
  Field, Notice, SetupNotice, Shell, StatCard, btnCls, btnGhostCls,
  cardCls, formatDate, inputCls, tableWrapCls, tdCls, thCls,
} from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";
import { getMyBusinesses } from "@/lib/owner";
import { createClient } from "@/lib/supabase/server";

type Member = {
  customer_id: string; stamps_balance: number; total_stamps_earned: number;
  last_visit_at: string | null; created_at: string;
  customers: { name: string | null; phone_e164: string } | null;
};
type PendingStamp = {
  id: string; requested_at: string; expires_at: string;
  customers: { name: string | null; phone_e164: string } | null;
};
type PendingRedemption = PendingStamp & {
  loyalty_rewards: { name: string; stamps_cost: number } | null;
};
type Tx = {
  id: string; type: string; quantity: number; note: string | null;
  created_at: string;
  customers: { name: string | null; phone_e164: string } | null;
};

const who = (c: { name: string | null; phone_e164: string } | null) =>
  c ? `${c.name ?? "Customer"} · …${c.phone_e164.slice(-4)}` : "Customer";

export default async function OwnerCustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ b?: string; q?: string; inactive?: string; error?: string; notice?: string }>;
}) {
  const params = await searchParams;
  if (!isSupabaseConfigured())
    return <Shell title="Customers" nav={[
          { href: "/owner", label: "Overview" },
          { href: "/owner/menu", label: "Menu" },
          { href: "/owner/loyalty", label: "Loyalty" },
          { href: "/owner/customers", label: "Customers", active: true },
          { href: "/owner/qr", label: "QR" },
        ]}><SetupNotice /></Shell>;
  const user = await requireUser("/owner/customers");
  const businesses = await getMyBusinesses();
  const business = businesses.find((b) => b.id === params.b) ?? businesses[0];
  if (!business)
    return (
      <Shell title="Customers" email={user.email} nav={[
          { href: "/owner", label: "Overview" },
          { href: "/owner/menu", label: "Menu" },
          { href: "/owner/loyalty", label: "Loyalty" },
          { href: "/owner/customers", label: "Customers", active: true },
          { href: "/owner/qr", label: "QR" },
        ]}>
        <Notice>Register your business first, then customers appear here.</Notice>
        <p className="mt-4"><Link className={btnCls} href="/owner">Go to business setup</Link></p>
      </Shell>
    );

  const supabase = await createClient();
  const nowIso = new Date().toISOString();
  const [{ data: settings }, { data: memberData }, { data: stampData },
    { data: redemptionData }, { data: txData }] = await Promise.all([
    supabase.from("business_settings")
      .select("inactivity_threshold_days")
      .eq("business_id", business.id).maybeSingle(),
    supabase.from("customer_business_memberships")
      .select("customer_id, stamps_balance, total_stamps_earned, last_visit_at, created_at, customers(name, phone_e164)")
      .eq("business_id", business.id)
      .order("last_visit_at", { ascending: false, nullsFirst: false })
      .limit(500),
    supabase.from("stamp_requests")
      .select("id, requested_at, expires_at, customers(name, phone_e164)")
      .eq("business_id", business.id).eq("status", "pending")
      .gt("expires_at", nowIso).order("requested_at"),
    supabase.from("reward_redemptions")
      .select("id, requested_at, expires_at, customers(name, phone_e164), loyalty_rewards(name, stamps_cost)")
      .eq("business_id", business.id).eq("status", "pending")
      .gt("expires_at", nowIso).order("requested_at"),
    supabase.from("loyalty_transactions")
      .select("id, type, quantity, note, created_at, customers(name, phone_e164)")
      .eq("business_id", business.id)
      .order("created_at", { ascending: false }).limit(30),
  ]);
  const threshold = settings?.inactivity_threshold_days
    ?? (business.category === "food_drink" ? 30 : 60);
  const inactiveBefore = Date.now() - threshold * 86_400_000;
  // Inactive = visited before, but not in the threshold window.
  // Never-visited customers are not win-back targets.
  const isInactive = (m: Member) =>
    Boolean(m.last_visit_at) && Date.parse(m.last_visit_at!) < inactiveBefore;
  const listCapped = (memberData ?? []).length >= 500;
  let members = (memberData ?? []) as unknown as Member[];
  if (params.q) {
    const q = params.q.toLowerCase();
    members = members.filter((m) =>
      (m.customers?.name ?? "").toLowerCase().includes(q)
      || (m.customers?.phone_e164 ?? "").includes(q));
  }
  if (params.inactive) members = members.filter(isInactive);
  const pendingStamps = (stampData ?? []) as unknown as PendingStamp[];
  const pendingRedemptions = (redemptionData ?? []) as unknown as PendingRedemption[];
  const txs = (txData ?? []) as unknown as Tx[];

  const decideForm = (
    action: (fd: FormData) => Promise<void>, id: string, label: string, primary = false,
  ) => (
    <form action={action}>
      <input type="hidden" name="business_id" value={business.id} />
      <input type="hidden" name="id" value={id} />
      <button className={primary ? btnCls : btnGhostCls} type="submit">{label}</button>
    </form>
  );

  return (
    <Shell title="Customers" email={user.email} nav={[
          { href: `/owner?b=${business.id}`, label: "Overview" },
          { href: `/owner/menu?b=${business.id}`, label: "Menu" },
          { href: `/owner/loyalty?b=${business.id}`, label: "Loyalty" },
          { href: `/owner/customers?b=${business.id}`, label: "Customers", active: true },
          { href: `/owner/qr?b=${business.id}`, label: "QR" },
        ]}>
      <div className="space-y-5 sm:space-y-6">
        {params.error && <Notice tone="error">{params.error}</Notice>}
        {params.notice && <Notice tone="success">{params.notice}</Notice>}
        <p className="text-sm text-muted">
          Customers and stamp approvals for{" "}
          <span className="font-semibold text-ink">{business.name}</span>
        </p>
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <StatCard label="Customers shown" value={members.length} />
          <StatCard label="Waiting for approval" value={pendingStamps.length + pendingRedemptions.length} hint="Requests expire after 5 minutes" />
          <StatCard label="Inactive (shown)" value={members.filter(isInactive).length} hint={`No visit in ${threshold} days`} />
        </section>

        {(pendingStamps.length > 0 || pendingRedemptions.length > 0) && (
          <section className="rounded-2xl border border-stamp/30 bg-stamp-tint/50 p-5 shadow-card sm:p-6">
            <h2 className="mb-1 text-lg font-bold tracking-tight text-ink">Waiting for approval</h2>
            <p className="mb-4 text-sm leading-relaxed text-ink-soft">
              Requests expire after 5 minutes. Staff can approve from the
              counter screen (/counter); approving here works the same way.
            </p>
            <div className="space-y-3">
              {pendingStamps.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stamp/20 bg-card p-3.5 shadow-card">
                  <p className="text-sm"><strong>Stamp</strong> · {who(r.customers)}</p>
                  <div className="flex gap-2">
                    {decideForm(approveStamp, r.id, "Approve stamp", true)}
                    {decideForm(rejectStamp, r.id, "Reject")}
                  </div>
                </div>
              ))}
              {pendingRedemptions.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stamp/20 bg-card p-3.5 shadow-card">
                  <p className="text-sm">
                    <strong>Redeem {r.loyalty_rewards?.name ?? "reward"}</strong>
                    {r.loyalty_rewards ? ` (${r.loyalty_rewards.stamps_cost} stamps)` : ""}
                    {" · "}{who(r.customers)}
                  </p>
                  <div className="flex gap-2">
                    {decideForm(approveRedemption, r.id, "Approve redemption", true)}
                    {decideForm(rejectRedemption, r.id, "Reject")}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-1 text-lg font-bold tracking-tight text-ink">Add a customer</h2>
          <p className="mb-4 text-sm text-muted">
            By mobile number. Customers can also sign in themselves with
            WhatsApp OTP from your shop page.
          </p>
          <form action={addCustomer} className="grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="business_id" value={business.id} />
            <Field label="Name">
              <input className={inputCls} name="name" placeholder="Customer name" />
            </Field>
            <Field label="Mobile number *">
              <input className={inputCls} name="phone" required inputMode="tel"
                placeholder="98765 43210" />
            </Field>
            <div className="flex items-end">
              <button className={btnCls} type="submit">Add customer</button>
            </div>
          </form>
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold tracking-tight text-ink">
              Customers ({members.length})
              <span className="ml-2 block text-sm font-normal text-muted sm:inline">
                inactive = visited before, no visit in {threshold} days
              </span>
            </h2>
            <form method="get" className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="b" value={business.id} />
              <span className="w-full sm:w-56">
                <input className={inputCls} name="q" placeholder="Search name or mobile"
                  defaultValue={params.q ?? ""} />
              </span>
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-soft">
                <input type="checkbox" className="size-4 shrink-0 accent-brand" name="inactive" value="1"
                  defaultChecked={Boolean(params.inactive)} /> Inactive only
              </label>
              <button className={btnCls} type="submit">Filter</button>
            </form>
          </div>
          <form action={sendWinBackCampaign} className="mb-4 flex flex-wrap items-center gap-3">
            <input type="hidden" name="business_id" value={business.id} />
            <button className={btnGhostCls} type="submit">
              WhatsApp win-back to inactive customers
            </button>
            <span className="text-xs text-muted">
              Goes to customers who visited before but have not visited in{" "}
              {threshold} days, opted in to offers from your shop only, max
              200 customers per run, max once per customer per week.
            </span>
          </form>
          {listCapped && (
            <p className="mb-3 text-xs text-muted">
              Showing the 500 most recent customers — this list is capped, and
              search/filter above only look within these 500.
            </p>
          )}
          {members.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line bg-cream/50 px-4 py-6 text-center text-sm text-muted">
              No customers yet. Add one above — stamps and rewards will show here.
            </p>
          ) : (
            <div className={tableWrapCls}>
              <table className="w-full min-w-[680px] text-left">
                <thead className="border-b border-line-soft bg-cream/60">
                  <tr>
                    <th className={thCls}>Customer</th>
                    <th className={thCls}>Stamps</th>
                    <th className={thCls}>Total earned</th>
                    <th className={thCls}>Last visit</th>
                    <th className={thCls}>Joined</th>
                    <th className={thCls} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {members.map((m) => (
                    <tr key={m.customer_id} className="transition hover:bg-cream/50">
                      <td className={tdCls}>
                        <span className="font-bold text-ink">{m.customers?.name ?? "Customer"}</span>
                        <span className="block text-xs text-muted">{m.customers?.phone_e164}</span>
                        {isInactive(m) && (
                          <span className="mt-1 inline-block rounded-full bg-stamp-tint px-2 py-0.5 text-xs font-bold text-stamp ring-1 ring-inset ring-stamp/25">
                            Inactive
                          </span>
                        )}
                      </td>
                      <td className={tdCls}><span className="inline-flex min-w-8 justify-center rounded-full bg-stamp-tint px-2 py-0.5 font-bold text-stamp">{m.stamps_balance}</span></td>
                      <td className={tdCls}>{m.total_stamps_earned}</td>
                      <td className={tdCls}>{formatDate(m.last_visit_at)}</td>
                      <td className={tdCls}>{formatDate(m.created_at)}</td>
                      <td className={`${tdCls} text-right`}>
                        <form action={requestStampForCustomer}>
                          <input type="hidden" name="business_id" value={business.id} />
                          <input type="hidden" name="customer_id" value={m.customer_id} />
                          <button className={btnGhostCls} type="submit">Request stamp</button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-4 text-lg font-bold tracking-tight text-ink">Recent stamp history</h2>
          {txs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line bg-cream/50 px-4 py-6 text-center text-sm text-muted">No stamps yet.</p>
          ) : (
            <ul className="divide-y divide-line-soft text-sm">
              {txs.map((t) => (
                <li key={t.id} className="flex flex-wrap justify-between gap-2 py-2.5">
                  <span>
                    <strong className="text-stamp">{t.quantity > 0 ? `+${t.quantity}` : t.quantity}</strong>{" "}
                    {t.type.replace("stamp_", "")} · {who(t.customers)}
                    {t.note ? ` · ${t.note}` : ""}
                  </span>
                  <span className="text-muted">{formatDate(t.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Shell>
  );
}
