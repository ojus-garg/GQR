import Link from "next/link";
import {
  addCustomer, approveRedemption, approveStamp, rejectRedemption,
  rejectStamp, requestStampForCustomer,
} from "@/app/actions/loyalty";
import { sendWinBackCampaign } from "@/app/actions/whatsapp";
import {
  Field, Notice, SetupNotice, Shell, btnCls, btnGhostCls, formatDate, inputCls,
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
    return <Shell title="Customers"><SetupNotice /></Shell>;
  const user = await requireUser("/owner/customers");
  const businesses = await getMyBusinesses();
  const business = businesses.find((b) => b.id === params.b) ?? businesses[0];
  if (!business)
    return (
      <Shell title="Customers" email={user.email}>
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
    <Shell title="Customers" email={user.email}>
      <div className="space-y-6">
        {params.error && <Notice tone="error">{params.error}</Notice>}
        {params.notice && <Notice tone="success">{params.notice}</Notice>}
        <p className="text-sm text-neutral-500">
          {business.name} ·{" "}
          <Link className="underline" href={`/owner/loyalty?b=${business.id}`}>Loyalty rules &amp; rewards</Link>{" · "}
          <Link className="underline" href={`/owner?b=${business.id}`}>Business</Link>
        </p>

        {(pendingStamps.length > 0 || pendingRedemptions.length > 0) && (
          <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
            <h2 className="mb-1 font-bold">Waiting for approval</h2>
            <p className="mb-4 text-sm text-neutral-600">
              Requests expire after 5 minutes. Staff can approve from the
              counter screen (/counter); approving here works the same way.
            </p>
            <div className="space-y-3">
              {pendingStamps.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-3">
                  <p className="text-sm"><strong>Stamp</strong> · {who(r.customers)}</p>
                  <div className="flex gap-2">
                    {decideForm(approveStamp, r.id, "Approve stamp", true)}
                    {decideForm(rejectStamp, r.id, "Reject")}
                  </div>
                </div>
              ))}
              {pendingRedemptions.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-3">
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

        <section className="rounded-2xl border border-neutral-200 bg-white p-5">
          <h2 className="mb-1 font-bold">Add a customer</h2>
          <p className="mb-4 text-sm text-neutral-500">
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

        <section className="rounded-2xl border border-neutral-200 bg-white p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-bold">
              Customers ({members.length})
              <span className="ml-2 text-sm font-normal text-neutral-500">
                inactive = visited before, no visit in {threshold} days
              </span>
            </h2>
            <form method="get" className="flex flex-wrap gap-2">
              <input type="hidden" name="b" value={business.id} />
              <input className={`${inputCls} w-48`} name="q" placeholder="Search name or mobile"
                defaultValue={params.q ?? ""} />
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" name="inactive" value="1"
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
            <span className="text-xs text-neutral-500">
              Goes to customers who visited before but have not visited in{" "}
              {threshold} days, opted in to offers from your shop only, max
              200 customers per run, max once per customer per week.
            </span>
          </form>
          {listCapped && (
            <p className="mb-3 text-xs text-neutral-500">
              Showing the 500 most recent customers — this list is capped, and
              search/filter above only look within these 500.
            </p>
          )}
          {members.length === 0 ? (
            <p className="text-sm text-neutral-500">
              No customers yet. Add one above — stamps and rewards will show here.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-neutral-200 text-neutral-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Customer</th>
                    <th className="px-3 py-2 font-medium">Stamps</th>
                    <th className="px-3 py-2 font-medium">Total earned</th>
                    <th className="px-3 py-2 font-medium">Last visit</th>
                    <th className="px-3 py-2 font-medium">Joined</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.customer_id} className="border-b border-neutral-100 last:border-0">
                      <td className="px-3 py-2">
                        <span className="font-medium">{m.customers?.name ?? "Customer"}</span>
                        <span className="block text-xs text-neutral-500">{m.customers?.phone_e164}</span>
                        {isInactive(m) && (
                          <span className="mt-0.5 inline-block rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-800">
                            Inactive
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-semibold">{m.stamps_balance}</td>
                      <td className="px-3 py-2">{m.total_stamps_earned}</td>
                      <td className="px-3 py-2">{formatDate(m.last_visit_at)}</td>
                      <td className="px-3 py-2">{formatDate(m.created_at)}</td>
                      <td className="px-3 py-2 text-right">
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

        <section className="rounded-2xl border border-neutral-200 bg-white p-5">
          <h2 className="mb-4 font-bold">Recent stamp history</h2>
          {txs.length === 0 ? (
            <p className="text-sm text-neutral-500">No stamps yet.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {txs.map((t) => (
                <li key={t.id} className="flex flex-wrap justify-between gap-2 border-b border-neutral-100 pb-2 last:border-0">
                  <span>
                    <strong>{t.quantity > 0 ? `+${t.quantity}` : t.quantity}</strong>{" "}
                    {t.type.replace("stamp_", "")} · {who(t.customers)}
                    {t.note ? ` · ${t.note}` : ""}
                  </span>
                  <span className="text-neutral-500">{formatDate(t.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Shell>
  );
}
