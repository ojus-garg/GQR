import Link from "next/link";
import {
  createBusiness, setMenuVisible, updateBusinessHours,
  updateBusinessProfile,
} from "@/app/actions/owner";
import { setCounterPin, setCounterPinActive } from "@/app/actions/counter";
import { updateBusinessImages } from "@/app/actions/menu";
import { ImageUpload } from "@/components/image-upload";
import { ShopQrSection } from "@/components/shop-qr";
import {
  Field, Notice, SetupNotice, Shell, StatusBadge, btnCls, btnGhostCls,
  cardCls, categoryLabel, formatDate, inputCls,
} from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// No support desk/email exists yet — never point owners at a dead end.
const NO_SUPPORT =
  "There is no support desk yet, so reach the platform admin who onboarded you directly.";
function statusCopy(status: string, category: string) {
  const noun = category === "food_drink" ? "menu" : "services";
  const copy: Record<string, string> = {
    pending: `Your business is awaiting approval. You can complete your profile and ${noun} meanwhile; the public page and QR activate once approved.`,
    active: `Your business is live. Build your ${noun}, offers and loyalty rewards; set a counter PIN below for staff approvals; print your shop QR below.`,
    suspended: `Your business is suspended and hidden from customers. ${NO_SUPPORT}`,
    rejected: `Your application was not approved. If you think this is a mistake, ${NO_SUPPORT.charAt(0).toLowerCase()}${NO_SUPPORT.slice(1)}`,
    expired: `Your subscription has expired and the public page is hidden. Renew through the platform admin to go live again. ${NO_SUPPORT}`,
  };
  return copy[status] ?? "";
}

type Business = {
  id: string; slug: string; name: string; category: string; status: string;
  description: string | null; logo_url: string | null; cover_url: string | null;
  address: string | null; city: string | null;
  state: string | null; phone_e164: string | null;
  google_maps_url: string | null; google_review_url: string | null;
  social_links: Record<string, string> | null; created_at: string;
};

function ProfileFields({ b }: { b?: Business }) {
  const social = b?.social_links ?? {};
  return (
    <div className="grid gap-4 sm:grid-cols-2 sm:gap-5">
      <Field label="Business name *">
        <input className={inputCls} name="name" required defaultValue={b?.name ?? ""} />
      </Field>
      <Field label="Mobile number" hint="10-digit Indian number is fine.">
        <input className={inputCls} name="phone" inputMode="tel" defaultValue={b?.phone_e164 ?? ""} />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Description">
          <textarea className={inputCls} name="description" rows={3} defaultValue={b?.description ?? ""} />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label="Address">
          <input className={inputCls} name="address" defaultValue={b?.address ?? ""} />
        </Field>
      </div>
      <Field label="City"><input className={inputCls} name="city" defaultValue={b?.city ?? ""} /></Field>
      <Field label="State"><input className={inputCls} name="state" defaultValue={b?.state ?? ""} /></Field>
      <Field label="Google Maps link">
        <input className={inputCls} name="google_maps_url" type="url" placeholder="https://…" defaultValue={b?.google_maps_url ?? ""} />
      </Field>
      <Field
        label="Google review link"
        hint="Never offer stamps, discounts or anything of value in exchange for a review — Google prohibits incentivised reviews and can penalise your listing."
      >
        <input className={inputCls} name="google_review_url" type="url" placeholder="https://…" defaultValue={b?.google_review_url ?? ""} />
      </Field>
      <Field label="Instagram URL">
        <input className={inputCls} name="instagram" type="url" placeholder="https://…" defaultValue={social.instagram ?? ""} />
      </Field>
      <Field label="Facebook URL">
        <input className={inputCls} name="facebook" type="url" placeholder="https://…" defaultValue={social.facebook ?? ""} />
      </Field>
      <Field label="Website URL">
        <input className={inputCls} name="website" type="url" placeholder="https://…" defaultValue={social.website ?? ""} />
      </Field>
    </div>
  );
}

export default async function OwnerPage({
  searchParams,
}: {
  searchParams: Promise<{ b?: string; new?: string; error?: string; notice?: string }>;
}) {
  const params = await searchParams;
  if (!isSupabaseConfigured())
    return (
      <Shell title="Business owner" nav={[
          { href: "/owner", label: "Overview", active: true },
          { href: "/owner/menu", label: "Menu" },
          { href: "/owner/loyalty", label: "Loyalty" },
          { href: "/owner/customers", label: "Customers" },
          { href: "/owner/qr", label: "QR" },
        ]}>
        <SetupNotice />
      </Shell>
    );
  const user = await requireUser();
  const supabase = await createClient();
  const { data: memberships } = await supabase
    .from("business_memberships")
    .select("business_id, role")
    .eq("user_id", user.id);
  const ids = (memberships ?? []).map((m) => m.business_id);
  const { data: businesses } = ids.length
    ? await supabase.from("businesses").select("*").in("id", ids).is("deleted_at", null).order("created_at")
    : { data: [] as Business[] };
  const list = (businesses ?? []) as Business[];
  const selected = list.find((b) => b.id === params.b) ?? list[0];
  const { data: subscription } = selected
    ? await supabase
        .from("business_subscriptions")
        .select("status, starts_at, ends_at, subscription_plans(name)")
        .eq("business_id", selected.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null };
  // Counter PIN status (never the PIN/hash — RPC returns flags only).
  // Tolerates migration 0005 not being applied yet.
  const { data: pinRows } = selected
    ? await supabase.rpc("counter_pin_status", { p_business_id: selected.id })
    : { data: null };
  const pinStatus = (Array.isArray(pinRows) ? pinRows[0] : pinRows) as
    | { is_set: boolean; is_active: boolean; locked_until: string | null }
    | null
    | undefined;
  const showRegister = !selected || params.new === "1";
  // Current hours/visibility, prefilled into the edit forms below.
  const [{ data: hourRows }, { data: settings }] = selected
    ? await Promise.all([
        supabase.from("business_hours")
          .select("day_of_week, opens_at, closes_at, is_closed")
          .eq("business_id", selected.id).order("day_of_week"),
        supabase.from("business_settings").select("menu_visible")
          .eq("business_id", selected.id).maybeSingle(),
      ])
    : [{ data: null }, { data: null }];
  const hours = hourRows ?? [];
  const openDays = hours.filter((h) => !h.is_closed);
  const closedDaySet = new Set(
    hours.filter((h) => h.is_closed).map((h) => h.day_of_week),
  );
  const opensAt = openDays[0]?.opens_at?.slice(0, 5) ?? "";
  const closesAt = openDays[0]?.closes_at?.slice(0, 5) ?? "";
  const hoursVary = openDays.some(
    (h) => h.opens_at?.slice(0, 5) !== opensAt || h.closes_at?.slice(0, 5) !== closesAt,
  );
  const menuVisible = settings?.menu_visible ?? true;
  const catalogueNoun = selected?.category === "food_drink" ? "menu" : "services";

  return (
    <Shell title="Business owner" email={user.email} nav={selected ? [
          { href: `/owner?b=${selected.id}`, label: "Overview", active: true },
          { href: `/owner/menu?b=${selected.id}`, label: "Menu" },
          { href: `/owner/loyalty?b=${selected.id}`, label: "Loyalty" },
          { href: `/owner/customers?b=${selected.id}`, label: "Customers" },
          { href: `/owner/qr?b=${selected.id}`, label: "QR" },
        ] : [
          { href: "/owner", label: "Overview", active: true },
          { href: "/owner/menu", label: "Menu" },
          { href: "/owner/loyalty", label: "Loyalty" },
          { href: "/owner/customers", label: "Customers" },
          { href: "/owner/qr", label: "QR" },
        ]}>
      <div className="space-y-5 sm:space-y-6">
        {params.error && <Notice tone="error">{params.error === "not-admin" ? "That area is for platform admins." : params.error}</Notice>}
        {params.notice === "created" && <Notice tone="success">Business registered — it is now pending approval.</Notice>}
        {params.notice === "saved" && <Notice tone="success">Profile saved.</Notice>}
        {params.notice && params.notice !== "created" && params.notice !== "saved" && (
          <Notice tone="success">{params.notice}</Notice>
        )}

        {list.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-muted">Business</span>
            {list.map((b) => (
              <Link key={b.id} href={`/owner?b=${b.id}`}
                aria-current={b.id === selected?.id ? "true" : undefined}
                className={`rounded-full border px-3.5 py-1.5 text-sm font-semibold transition ${b.id === selected?.id ? "border-brand bg-brand text-white shadow-card" : "border-line bg-card text-ink-soft hover:border-brand/40 hover:text-brand"}`}>
                {b.name}
              </Link>
            ))}
          </div>
        )}

        {selected && !showRegister ? (
          <>
            <section className={`${cardCls} p-5 sm:p-6`}>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-2xl font-extrabold tracking-tight text-ink">{selected.name}</h2>
                <StatusBadge status={selected.status} />
                <span className="rounded-full bg-cream px-2.5 py-1 text-xs font-bold text-ink-soft">{categoryLabel(selected.category)}</span>
              </div>
              <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-ink-soft">{statusCopy(selected.status, selected.category)}</p>
              <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-3">
                <div className="rounded-xl bg-cream/60 px-4 py-3"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">Public URL</dt>
                  <dd className="mt-1 font-semibold break-all text-ink">{selected.status === "active"
                    ? <Link className="font-semibold text-brand underline decoration-brand/30 underline-offset-2 transition hover:decoration-brand" href={`/shop/${selected.slug}`}>/shop/{selected.slug}</Link>
                    : `/shop/${selected.slug} (after approval)`}</dd></div>
                <div className="rounded-xl bg-cream/60 px-4 py-3"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">Registered</dt><dd className="mt-1 font-semibold text-ink">{formatDate(selected.created_at)}</dd></div>
                <div className="rounded-xl bg-cream/60 px-4 py-3"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">Subscription</dt>
                  <dd className="mt-1 font-semibold text-ink">{subscription
                    ? `${(subscription.subscription_plans as unknown as { name: string } | null)?.name ?? "Plan"} · ${subscription.status} · till ${formatDate(subscription.ends_at)}`
                    : "None assigned yet"}</dd></div>
              </dl>
              <p className="mt-4 text-sm">
                <Link className="font-semibold text-brand underline decoration-brand/30 underline-offset-2 transition hover:decoration-brand" href="/owner?new=1">
                  Register another business
                </Link>
              </p>
            </section>

            <section className={`${cardCls} p-5 sm:p-6`}>
              <h2 className="mb-1 text-lg font-bold tracking-tight text-ink">{selected.category === "food_drink" ? "Menu, offers & today's special" : "Services, offers & featured service"}</h2>
              <p className="mb-4 text-sm text-muted">Categories, prices, photos, offers — this is what customers see on your public page.</p>
              <div className="flex flex-wrap gap-2">
                <Link className={btnCls} href={`/owner/menu?b=${selected.id}`}>
                  Manage {selected.category === "food_drink" ? "menu" : "services"}
                </Link>
                <Link className={btnGhostCls} href={`/owner/loyalty?b=${selected.id}`}>
                  Loyalty &amp; rewards
                </Link>
                <Link className={btnGhostCls} href={`/owner/customers?b=${selected.id}`}>
                  Customers
                </Link>
                <Link className={btnGhostCls} href={`/owner/qr?b=${selected.id}`}>
                  Shop QR
                </Link>
              </div>
            </section>

            <ShopQrSection
              businessId={selected.id}
              businessName={selected.name}
              slug={selected.slug}
              status={selected.status}
              category={selected.category}
            />

            <section className={`${cardCls} p-5 sm:p-6`}>
              <h2 className="mb-4 text-lg font-bold tracking-tight text-ink">Logo &amp; cover photo</h2>
              <form action={updateBusinessImages} className="grid gap-4 sm:grid-cols-2">
                <input type="hidden" name="business_id" value={selected.id} />
                <ImageUpload businessId={selected.id} kind="logo" name="logo_url" label="Logo" initial={selected.logo_url ?? ""} />
                <ImageUpload businessId={selected.id} kind="cover" name="cover_url" label="Cover photo" initial={selected.cover_url ?? ""} />
                <div className="sm:col-span-2">
                  <button className={btnCls} type="submit">Save photos</button>
                </div>
              </form>
            </section>

            <section className={`${cardCls} p-5 sm:p-6`}>
              <h2 className="mb-1 text-lg font-bold tracking-tight text-ink">Opening hours &amp; {catalogueNoun} visibility</h2>
              <p className="mb-4 text-sm text-muted">
                {hours.length
                  ? "Prefilled with your current hours. Saving applies the same open/close times to every day that is not ticked closed."
                  : "No hours set yet — set them here and they will show on your public page."}
                {hoursVary &&
                  " Your days currently have different times; saving here will make them all the same."}
                {" "}Leave both times blank and save to clear your hours.
              </p>
              <form action={updateBusinessHours} className="space-y-4">
                <input type="hidden" name="business_id" value={selected.id} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Opens at">
                    <input className={inputCls} name="opens_at" type="time" defaultValue={opensAt} />
                  </Field>
                  <Field label="Closes at">
                    <input className={inputCls} name="closes_at" type="time" defaultValue={closesAt} />
                  </Field>
                </div>
                <fieldset>
                  <legend className="text-[13px] font-semibold tracking-wide text-ink-soft">Closed on</legend>
                  <div className="mt-2 flex flex-wrap gap-3">
                    {DAYS.map((day, i) => (
                      <label key={day} className="flex cursor-pointer items-center gap-2 rounded-full border border-line bg-card px-3 py-1.5 text-sm font-medium text-ink-soft transition hover:border-brand/40 has-checked:border-brand has-checked:bg-brand-tint has-checked:text-brand-deep">
                        <input
                          type="checkbox" className="size-4 shrink-0 accent-brand"
                          name="closed_days"
                          value={i}
                          defaultChecked={closedDaySet.has(i)}
                        />{" "}
                        {day}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <button className={btnCls} type="submit">Save hours</button>
              </form>
              <form action={setMenuVisible} className="mt-6 border-t border-line-soft pt-5">
                <input type="hidden" name="business_id" value={selected.id} />
                <input type="hidden" name="menu_visible" value={String(!menuVisible)} />
                <p className="mb-2 text-sm text-ink-soft">
                  Your {catalogueNoun}{" "}
                  {selected.category === "food_drink"
                    ? menuVisible ? "is" : "is not"
                    : menuVisible ? "are" : "are not"}{" "}
                  currently visible on your public page.
                </p>
                <button className={btnGhostCls} type="submit">
                  {menuVisible
                    ? `Hide ${catalogueNoun} from public page`
                    : `Show ${catalogueNoun} on public page`}
                </button>
              </form>
            </section>

            <section className={`${cardCls} p-5 sm:p-6`}>
              <h2 className="mb-1 text-lg font-bold tracking-tight text-ink">Counter PIN</h2>
              <p className="mb-4 text-sm text-muted">
                Staff open{" "}
                <Link className="font-semibold text-brand underline decoration-brand/30 underline-offset-2 transition hover:decoration-brand" href={`/counter?shop=${selected.slug}`}>
                  /counter?shop={selected.slug}
                </Link>{" "}
                on the counter phone and log in with this PIN to approve stamps
                and rewards. They cannot see your dashboard, {catalogueNoun} or customer
                list.{" "}
                {pinStatus?.is_set
                  ? pinStatus.is_active
                    ? "Counter login is enabled."
                    : "Counter login is currently disabled."
                  : "No PIN set yet."}
                {pinStatus?.locked_until &&
                  ` Locked after wrong PINs until ${new Date(pinStatus.locked_until).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}.`}
              </p>
              <form action={setCounterPin} className="grid gap-4 sm:grid-cols-3">
                <input type="hidden" name="business_id" value={selected.id} />
                <Field label={pinStatus?.is_set ? "New PIN (4–8 digits)" : "PIN (4–8 digits)"}>
                  <input className={inputCls} name="pin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" maxLength={8} required autoComplete="off" />
                </Field>
                <Field label="Confirm PIN">
                  <input className={inputCls} name="confirm_pin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" maxLength={8} required autoComplete="off" />
                </Field>
                <div className="flex items-end">
                  <button className={btnCls} type="submit">
                    {pinStatus?.is_set ? "Change PIN" : "Set PIN"}
                  </button>
                </div>
              </form>
              {pinStatus?.is_set && (
                <form action={setCounterPinActive} className="mt-3">
                  <input type="hidden" name="business_id" value={selected.id} />
                  <input type="hidden" name="active" value={pinStatus.is_active ? "false" : "true"} />
                  <button className="text-sm font-semibold text-danger underline decoration-danger/30 underline-offset-2 transition hover:decoration-danger" type="submit">
                    {pinStatus.is_active
                      ? "Disable counter login (cuts off logged-in devices)"
                      : "Enable counter login"}
                  </button>
                </form>
              )}
            </section>

            <section className={`${cardCls} p-5 sm:p-6`}>
              <h2 className="mb-4 text-lg font-bold tracking-tight text-ink">Business profile</h2>
              <form action={updateBusinessProfile} className="space-y-4">
                <input type="hidden" name="business_id" value={selected.id} />
                <ProfileFields b={selected} />
                <button className={btnCls} type="submit">Save profile</button>
              </form>
            </section>
          </>
        ) : (
          <section className={`${cardCls} p-5 sm:p-6`}>
            <h2 className="mb-1 text-lg font-bold tracking-tight text-ink">
              {selected ? "Register another business" : "Register your business"}
            </h2>
            <p className="mb-4 text-sm text-muted">
              The new business stays pending until approved. You can add its
              logo, menu or services, and offers right after registering.
              {selected && (
                <>
                  {" "}
                  <Link className="font-semibold text-brand underline decoration-brand/30 underline-offset-2 transition hover:decoration-brand" href={`/owner?b=${selected.id}`}>
                    Back to {selected.name}
                  </Link>
                </>
              )}
            </p>
            <form action={createBusiness} className="space-y-4">
              <Field label="Category *">
                <select className={inputCls} name="category" required defaultValue="food_drink">
                  <option value="food_drink">Food &amp; drink</option>
                  <option value="salon_beauty">Salon &amp; beauty</option>
                </select>
              </Field>
              <ProfileFields />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Opens at"><input className={inputCls} name="opens_at" type="time" /></Field>
                <Field label="Closes at"><input className={inputCls} name="closes_at" type="time" /></Field>
              </div>
              <fieldset>
                <legend className="text-[13px] font-semibold tracking-wide text-ink-soft">Closed on</legend>
                <div className="mt-2 flex flex-wrap gap-3">
                  {DAYS.map((day, i) => (
                    <label key={day} className="flex cursor-pointer items-center gap-2 rounded-full border border-line bg-card px-3 py-1.5 text-sm font-medium text-ink-soft transition hover:border-brand/40 has-checked:border-brand has-checked:bg-brand-tint has-checked:text-brand-deep">
                      <input type="checkbox" className="size-4 shrink-0 accent-brand" name="closed_days" value={i} /> {day}
                    </label>
                  ))}
                </div>
              </fieldset>
              <button className={btnCls} type="submit">Register business</button>
            </form>
          </section>
        )}
      </div>
    </Shell>
  );
}
