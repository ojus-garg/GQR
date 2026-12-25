import Link from "next/link";
import {
  createReward, deleteReward, toggleReward, updateLoyaltySettings,
  updateReward,
} from "@/app/actions/loyalty";
import { ImageUpload } from "@/components/image-upload";
import {
  Field, Notice, SetupNotice, Shell, StatCard, btnCls, btnGhostCls,
  cardCls, inputCls,
} from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";
import { getMyBusinesses } from "@/lib/owner";
import { createClient } from "@/lib/supabase/server";

type Reward = {
  id: string; name: string; description: string | null;
  image_url: string | null; stamps_cost: number;
  validity_days: number | null; is_active: boolean;
};

export default async function OwnerLoyaltyPage({
  searchParams,
}: {
  searchParams: Promise<{ b?: string; error?: string; notice?: string }>;
}) {
  const params = await searchParams;
  if (!isSupabaseConfigured())
    return <Shell title="Loyalty" nav={[
          { href: "/owner", label: "Overview" },
          { href: "/owner/menu", label: "Menu" },
          { href: "/owner/loyalty", label: "Loyalty", active: true },
          { href: "/owner/customers", label: "Customers" },
          { href: "/owner/qr", label: "QR" },
        ]}><SetupNotice /></Shell>;
  const user = await requireUser("/owner/loyalty");
  const businesses = await getMyBusinesses();
  const business = businesses.find((b) => b.id === params.b) ?? businesses[0];
  if (!business)
    return (
      <Shell title="Loyalty" email={user.email} nav={[
          { href: "/owner", label: "Overview" },
          { href: "/owner/menu", label: "Menu" },
          { href: "/owner/loyalty", label: "Loyalty", active: true },
          { href: "/owner/customers", label: "Customers" },
          { href: "/owner/qr", label: "QR" },
        ]}>
        <Notice>Register your business first, then set up loyalty here.</Notice>
        <p className="mt-4"><Link className={btnCls} href="/owner">Go to business setup</Link></p>
      </Shell>
    );

  const supabase = await createClient();
  const [{ data: program }, { data: settings }, { data: rewardData }] =
    await Promise.all([
      supabase.from("loyalty_programs")
        .select("stamps_required, is_active")
        .eq("business_id", business.id).maybeSingle(),
      supabase.from("business_settings")
        .select("loyalty_enabled, max_stamps_per_day, min_stamp_gap_minutes, inactivity_threshold_days")
        .eq("business_id", business.id).maybeSingle(),
      supabase.from("loyalty_rewards")
        .select("id, name, description, image_url, stamps_cost, validity_days, is_active")
        .eq("business_id", business.id).is("deleted_at", null)
        .order("stamps_cost").order("created_at"),
    ]);
  const rewards = (rewardData ?? []) as Reward[];
  const food = business.category === "food_drink";

  const rewardForm = (reward?: Reward) => (
    <form action={reward ? updateReward : createReward} className="grid gap-4 sm:grid-cols-2 sm:gap-5">
      <input type="hidden" name="business_id" value={business.id} />
      {reward && <input type="hidden" name="id" value={reward.id} />}
      <Field label="Reward name *">
        <input className={inputCls} name="name" required
          placeholder={food ? "Free coffee" : "Free haircut"}
          defaultValue={reward?.name ?? ""} />
      </Field>
      <Field label="Stamps needed *">
        <input className={inputCls} name="stamps_cost" required type="number"
          min={1} max={1000} defaultValue={reward?.stamps_cost ?? program?.stamps_required ?? 10} />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Description">
          <textarea className={inputCls} name="description" rows={2}
            defaultValue={reward?.description ?? ""} />
        </Field>
      </div>
      <ImageUpload businessId={business.id} kind="reward" label="Reward photo"
        initial={reward?.image_url ?? ""} />
      <div className="grid gap-3">
        <Field label="Validity (days, optional)" hint="Stored only — not enforced yet. What it should mean (e.g. days to redeem after unlocking) is still a pending product decision, so do not promise customers an expiry based on this.">
          <input className={inputCls} name="validity_days" type="number" min={1}
            defaultValue={reward?.validity_days ?? ""} />
        </Field>
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-soft">
          <input type="checkbox" className="size-4 shrink-0 accent-brand" name="is_active" defaultChecked={reward?.is_active ?? true} />
          Active (customers can redeem)
        </label>
      </div>
      <div className="sm:col-span-2">
        <button className={btnCls} type="submit">
          {reward ? "Save reward" : "Add reward"}
        </button>
      </div>
    </form>
  );

  return (
    <Shell title="Loyalty" email={user.email} nav={[
          { href: `/owner?b=${business.id}`, label: "Overview" },
          { href: `/owner/menu?b=${business.id}`, label: "Menu" },
          { href: `/owner/loyalty?b=${business.id}`, label: "Loyalty", active: true },
          { href: `/owner/customers?b=${business.id}`, label: "Customers" },
          { href: `/owner/qr?b=${business.id}`, label: "QR" },
        ]}>
      <div className="space-y-5 sm:space-y-6">
        {params.error && <Notice tone="error">{params.error}</Notice>}
        {params.notice && <Notice tone="success">{params.notice}</Notice>}
        <p className="text-sm text-muted">
          Stamp card and rewards for{" "}
          <span className="font-semibold text-ink">{business.name}</span>
        </p>
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <StatCard label="Rewards" value={rewards.length} />
          <StatCard label="Active rewards" value={rewards.filter((r) => r.is_active).length} hint="Customers can redeem these" />
          <StatCard label="Stamps per card" value={program?.stamps_required ?? 10} hint="One approved visit = one stamp" />
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-1 text-lg font-bold tracking-tight text-ink">Stamp card rules</h2>
          <p className="mb-4 text-sm text-muted">
            One approved visit = one stamp. Defaults: {food ? "food 2/day with a 1-hour gap" : "salon 1/day"}.
            Rules are enforced on the server, never by the customer&apos;s phone.
          </p>
          <form action={updateLoyaltySettings} className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="business_id" value={business.id} />
            <Field label="Stamps to fill a card *">
              <input className={inputCls} name="stamps_required" type="number"
                min={1} max={100} required defaultValue={program?.stamps_required ?? 10} />
            </Field>
            <Field label="Max stamps per customer per day *">
              <input className={inputCls} name="max_stamps_per_day" type="number"
                min={1} max={10} required defaultValue={settings?.max_stamps_per_day ?? (food ? 2 : 1)} />
            </Field>
            <Field label="Minimum gap between stamps (minutes) *">
              <input className={inputCls} name="min_stamp_gap_minutes" type="number"
                min={0} max={1440} required defaultValue={settings?.min_stamp_gap_minutes ?? (food ? 60 : 0)} />
            </Field>
            <Field label="Inactive after (days) *" hint="For win-back lists.">
              <input className={inputCls} name="inactivity_threshold_days" type="number"
                min={1} max={365} required defaultValue={settings?.inactivity_threshold_days ?? (food ? 30 : 60)} />
            </Field>
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-soft">
              <input type="checkbox" className="size-4 shrink-0 accent-brand" name="loyalty_enabled"
                defaultChecked={settings?.loyalty_enabled ?? true} />
              Loyalty enabled
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-soft">
              <input type="checkbox" className="size-4 shrink-0 accent-brand" name="program_active"
                defaultChecked={program?.is_active ?? true} />
              Program active
            </label>
            <div className="sm:col-span-2">
              <button className={btnCls} type="submit">Save rules</button>
            </div>
          </form>
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-4 text-lg font-bold tracking-tight text-ink">Rewards</h2>
          {rewards.length === 0 && (
            <p className="mb-4 rounded-xl border border-dashed border-line bg-cream/50 px-4 py-6 text-center text-sm text-muted">
              No rewards yet. Add the reward customers earn when their card fills.
            </p>
          )}
          <div className="space-y-4">
            {rewards.map((r) => (
              <details key={r.id} className="rounded-2xl border border-line-soft bg-cream/40 p-4 transition open:bg-card open:shadow-card sm:p-5">
                <summary className="cursor-pointer font-bold text-ink">
                  {r.name} · {r.stamps_cost} stamps
                  {!r.is_active && <span className="ml-2 rounded-full bg-cream px-2 py-0.5 text-xs font-bold text-muted">inactive</span>}
                </summary>
                <div className="mt-4">{rewardForm(r)}</div>
                <div className="mt-3 flex gap-2">
                  <form action={toggleReward}>
                    <input type="hidden" name="business_id" value={business.id} />
                    <input type="hidden" name="id" value={r.id} />
                    <input type="hidden" name="is_active" value={String(!r.is_active)} />
                    <button className={btnGhostCls} type="submit">
                      {r.is_active ? "Deactivate" : "Activate"}
                    </button>
                  </form>
                  <form action={deleteReward}>
                    <input type="hidden" name="business_id" value={business.id} />
                    <input type="hidden" name="id" value={r.id} />
                    <button className={"inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-card px-4 py-2 text-sm font-semibold text-ink-soft transition hover:border-danger/40 hover:text-danger"} type="submit">Delete</button>
                  </form>
                </div>
              </details>
            ))}
          </div>
          <h3 className="mt-7 mb-3 border-t border-line-soft pt-5 text-[15px] font-bold tracking-tight text-ink">Add a reward</h3>
          {rewardForm()}
        </section>
      </div>
    </Shell>
  );
}
