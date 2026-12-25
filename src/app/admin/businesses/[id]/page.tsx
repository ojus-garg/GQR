import Link from "next/link";
import { notFound } from "next/navigation";
import {
  assignSubscription, extendSubscription, setBusinessStatus, suspendSubscription,
} from "@/app/actions/admin";
import {
  Field, Notice, SetupNotice, Shell, StatusBadge, btnCls, btnGhostCls,
  cardCls, categoryLabel, formatDate, inputCls,
} from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

const NEXT_ACTIONS: Record<string, { status: string; label: string }[]> = {
  pending: [
    { status: "active", label: "Approve" },
    { status: "rejected", label: "Reject" },
    { status: "suspended", label: "Suspend" },
  ],
  active: [
    { status: "suspended", label: "Suspend" },
    { status: "expired", label: "Mark expired" },
  ],
  suspended: [
    { status: "active", label: "Reactivate" },
    { status: "expired", label: "Mark expired" },
    { status: "rejected", label: "Reject" },
  ],
  rejected: [
    { status: "pending", label: "Back to pending" },
    { status: "active", label: "Approve" },
  ],
  expired: [
    { status: "active", label: "Reactivate" },
    { status: "suspended", label: "Suspend" },
  ],
};

export default async function AdminBusinessPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  if (!isSupabaseConfigured())
    return (
      <Shell title="Business detail" nav={[
          { href: "/admin", label: "Businesses", active: true },
          { href: "/admin/messages", label: "Messages" },
        ]}>
        <SetupNotice />
      </Shell>
    );
  const user = await requireAdmin();
  const supabase = await createClient();
  const { data: b } = await supabase
    .from("businesses")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (!b) notFound();

  const [{ data: plans }, { data: subs }, { data: history }, { count: customers }] =
    await Promise.all([
      supabase.from("subscription_plans").select("id, slug, name, price_paise, duration_days").eq("is_active", true).order("price_paise"),
      supabase.from("business_subscriptions").select("id, status, starts_at, ends_at, subscription_plans(name)").eq("business_id", id).order("created_at", { ascending: false }),
      supabase.from("business_status_history").select("from_status, to_status, reason, created_at").eq("business_id", id).order("created_at", { ascending: false }).limit(10),
      supabase.from("customer_business_memberships").select("id", { count: "exact", head: true }).eq("business_id", id),
    ]);
  const activeSub = subs?.find((s) => s.status === "active");
  // Owner/member contact: admin RLS can read memberships + profiles
  // (name/phone only — profile has no email; that lives in Auth).
  const { data: memberRows } = await supabase
    .from("business_memberships")
    .select("user_id, role")
    .eq("business_id", id);
  const memberIds = (memberRows ?? []).map((m) => m.user_id);
  const { data: profileRows } = memberIds.length
    ? await supabase.from("profiles")
        .select("id, full_name, phone_e164").in("id", memberIds)
    : { data: [] };
  const profileById = new Map((profileRows ?? []).map((p) => [p.id, p]));
  const social = (b.social_links ?? {}) as Record<string, string>;

  return (
    <Shell title={b.name} email={user.email} nav={[
          { href: "/admin", label: "Businesses", active: true },
          { href: "/admin/messages", label: "Messages" },
        ]}>
      <div className="space-y-5 sm:space-y-6">
        <Link className={btnGhostCls} href="/admin">← All businesses</Link>
        {sp.error && <Notice tone="error">{sp.error}</Notice>}
        {sp.notice && <Notice tone="success">Done: {sp.notice.replace(/-/g, " ")}.</Notice>}

        <section className={`${cardCls} p-5 sm:p-6`}>
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge status={b.status} />
            <span className="rounded-full bg-cream px-2.5 py-1 text-xs font-bold text-ink-soft">{categoryLabel(b.category)}</span>
            <span className="text-sm font-medium text-muted">/shop/{b.slug}</span>
            {b.status === "active" && (
              <Link className="ml-auto text-sm font-semibold text-brand underline decoration-brand/30 underline-offset-2 transition hover:decoration-brand" href={`/shop/${b.slug}`}>View public page</Link>
            )}
          </div>
          <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-xl bg-cream/60 px-4 py-3"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">Description</dt><dd className="mt-1 font-medium text-ink">{b.description || "—"}</dd></div>
            <div className="rounded-xl bg-cream/60 px-4 py-3"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">Address</dt>
              <dd className="mt-1 font-medium text-ink">{[b.address, b.city, b.state].filter(Boolean).join(", ") || "—"}</dd></div>
            <div className="rounded-xl bg-cream/60 px-4 py-3"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">Phone</dt><dd className="mt-1 font-medium text-ink">{b.phone_e164 || "—"}</dd></div>
            <div className="rounded-xl bg-cream/60 px-4 py-3"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">Customers joined</dt><dd className="mt-1 text-lg font-extrabold text-ink">{customers ?? 0}</dd></div>
            <div className="rounded-xl bg-cream/60 px-4 py-3"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">Registered</dt><dd className="mt-1 font-medium text-ink">{formatDate(b.created_at)}</dd></div>
            <div className="rounded-xl bg-cream/60 px-4 py-3"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">Links</dt>
              <dd className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                {b.google_maps_url && <a className="font-semibold text-brand underline decoration-brand/30 underline-offset-2 transition hover:decoration-brand" href={b.google_maps_url}>Maps</a>}
                {b.google_review_url && <a className="font-semibold text-brand underline decoration-brand/30 underline-offset-2 transition hover:decoration-brand" href={b.google_review_url}>Reviews</a>}
                {Object.entries(social).map(([k, v]) => (
                  <a key={k} className="font-semibold text-brand capitalize underline decoration-brand/30 underline-offset-2 transition hover:decoration-brand" href={v}>{k}</a>
                ))}
                {!b.google_maps_url && !b.google_review_url && !Object.keys(social).length && "—"}
              </dd></div>
          </dl>

          <form action={setBusinessStatus} className="mt-6 flex flex-wrap items-end gap-2 border-t border-line-soft pt-5">
            <input type="hidden" name="business_id" value={b.id} />
            <div className="min-w-48 flex-1">
              <Field label="Reason (optional, saved to history)">
                <input className={inputCls} name="reason" />
              </Field>
            </div>
            {(NEXT_ACTIONS[b.status] ?? []).map((a) => (
              <button key={a.status} className={a.status === "active" ? btnCls : btnGhostCls}
                type="submit" name="status" value={a.status}>
                {a.label}
              </button>
            ))}
          </form>
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-3 text-lg font-bold tracking-tight text-ink">Owner &amp; members</h2>
          {memberRows?.length ? (
            <ul className="divide-y divide-line-soft text-sm text-ink-soft">
              {memberRows.map((m) => {
                const profile = profileById.get(m.user_id);
                return (
                  <li key={m.user_id} className="flex flex-wrap justify-between gap-2 py-2.5">
                    <span>
                      <strong className="capitalize">{m.role}</strong> ·{" "}
                      {profile?.full_name || "Name not set"}
                    </span>
                    <span className="text-muted">
                      {profile?.phone_e164 || "No phone on profile"}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed border-line bg-cream/50 px-4 py-6 text-center text-sm text-muted">No members found.</p>
          )}
          <p className="mt-3 text-xs text-muted">
            Login email is not stored on the profile — check Supabase Auth if
            you need it.
          </p>
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-3 text-lg font-bold tracking-tight text-ink">Subscription (manual, no payments)</h2>
          {activeSub ? (
            <p className="mb-4 text-sm">
              Current: <strong>{(activeSub.subscription_plans as unknown as { name: string } | null)?.name}</strong>
              {" "}· {formatDate(activeSub.starts_at)} → {formatDate(activeSub.ends_at)}
              {new Date(activeSub.ends_at) < new Date() && (
                <span className="ml-2 rounded-full bg-stamp-tint px-2 py-0.5 text-xs font-bold text-stamp ring-1 ring-inset ring-stamp/25">lapsed — extend or reassign</span>
              )}
            </p>
          ) : (
            <p className="mb-4 text-sm text-ink-soft">No active subscription.</p>
          )}
          <div className="grid gap-4 sm:grid-cols-3 sm:gap-5">
            <form action={assignSubscription} className="space-y-3 rounded-2xl bg-cream/50 p-4">
              <input type="hidden" name="business_id" value={b.id} />
              <Field label="Assign plan">
                <select className={inputCls} name="plan_id" required>
                  {(plans ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — ₹{(p.price_paise / 100).toLocaleString("en-IN")} / {p.duration_days}d
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Days (blank = plan default)">
                <input className={inputCls} name="duration_days" type="number" min={1} max={3650} />
              </Field>
              <button className={btnCls} type="submit">Assign</button>
            </form>
            <form action={extendSubscription} className="space-y-3 rounded-2xl bg-cream/50 p-4">
              <input type="hidden" name="business_id" value={b.id} />
              <Field label="Extend active by days">
                <input className={inputCls} name="days" type="number" min={1} max={3650} required defaultValue={30} />
              </Field>
              <button className={btnGhostCls} type="submit" disabled={!activeSub}>Extend</button>
            </form>
            <form action={suspendSubscription} className="space-y-3 rounded-2xl bg-cream/50 p-4">
              <input type="hidden" name="business_id" value={b.id} />
              <Field label="Suspend subscription">
                <input className={inputCls} disabled value={activeSub ? "Stops current plan" : "Nothing active"} readOnly />
              </Field>
              <button className={btnGhostCls} type="submit" disabled={!activeSub}>Suspend plan</button>
            </form>
          </div>
          {!!subs?.length && (
            <ul className="mt-5 divide-y divide-line-soft border-t border-line-soft text-sm text-ink-soft">
              {subs.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 py-2.5">
                  {(s.subscription_plans as unknown as { name: string } | null)?.name ?? "Plan"} ·{" "}
                  <StatusBadge status={s.status} /> {formatDate(s.starts_at)} → {formatDate(s.ends_at)}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-3 text-lg font-bold tracking-tight text-ink">Status history</h2>
          {history?.length ? (
            <ul className="divide-y divide-line-soft text-sm text-ink-soft">
              {history.map((h, i) => (
                <li key={i} className="py-2.5">
                  {formatDate(h.created_at)}: {h.from_status ?? "new"} → <strong>{h.to_status}</strong>
                  {h.reason ? ` — ${h.reason}` : ""}
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed border-line bg-cream/50 px-4 py-6 text-center text-sm text-muted">No history yet.</p>
          )}
        </section>
      </div>
    </Shell>
  );
}
