import Link from "next/link";
import {
  createCategory, createItem, createOffer, deleteCategory, deleteItem,
  deleteOffer, moveCategory, moveItem, setFeatured, toggleOffer,
  toggleSoldOut, updateCategory, updateItem, updateOffer,
} from "@/app/actions/menu";
import { announceOffer } from "@/app/actions/whatsapp";
import { ImageUpload } from "@/components/image-upload";
import {
  Field, Notice, SetupNotice, Shell, StatCard, btnCls, btnGhostCls,
  cardCls, formatDate, inputCls,
} from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";
import { formatPrice, getMyBusinesses } from "@/lib/owner";
import { createClient } from "@/lib/supabase/server";

type Category = { id: string; name: string; sort_order: number };
type Item = {
  id: string; category_id: string | null; name: string;
  description: string | null; price_paise: number; image_url: string | null;
  is_veg: boolean | null; is_bestseller: boolean; is_sold_out: boolean;
  sort_order: number;
};
type Offer = {
  id: string; title: string; description: string | null;
  image_url: string | null; starts_at: string; ends_at: string | null;
  is_active: boolean;
};

// Date inputs are IST calendar days (actions store IST day start/end),
 // so prefill with the IST date, not the UTC slice.
const dateInput = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
    : "";

export default async function OwnerMenuPage({
  searchParams,
}: {
  searchParams: Promise<{ b?: string; error?: string; notice?: string }>;
}) {
  const params = await searchParams;
  if (!isSupabaseConfigured())
    return <Shell title="Menu" nav={[
          { href: "/owner", label: "Overview" },
          { href: "/owner/menu", label: "Menu", active: true },
          { href: "/owner/loyalty", label: "Loyalty" },
          { href: "/owner/customers", label: "Customers" },
          { href: "/owner/qr", label: "QR" },
        ]}><SetupNotice /></Shell>;
  const user = await requireUser("/owner/menu");
  const businesses = await getMyBusinesses();
  const business = businesses.find((b) => b.id === params.b) ?? businesses[0];
  if (!business)
    return (
      <Shell title="Menu" email={user.email} nav={[
          { href: "/owner", label: "Overview" },
          { href: "/owner/menu", label: "Menu", active: true },
          { href: "/owner/loyalty", label: "Loyalty" },
          { href: "/owner/customers", label: "Customers" },
          { href: "/owner/qr", label: "QR" },
        ]}>
        <Notice>Register your business first, then build your menu or services here.</Notice>
        <p className="mt-4"><Link className={btnCls} href="/owner">Go to business setup</Link></p>
      </Shell>
    );

  const food = business.category === "food_drink";
  const noun = food ? "menu" : "services";
  const itemNoun = food ? "item" : "service";
  const supabase = await createClient();
  const [{ data: catData }, { data: itemData }, { data: offerData }, { data: featured }] =
    await Promise.all([
      supabase.from("menu_categories").select("id, name, sort_order")
        .eq("business_id", business.id).is("deleted_at", null)
        .order("sort_order").order("created_at"),
      supabase.from("menu_items")
        .select("id, category_id, name, description, price_paise, image_url, is_veg, is_bestseller, is_sold_out, sort_order")
        .eq("business_id", business.id).is("deleted_at", null)
        .order("sort_order").order("created_at"),
      supabase.from("business_offers")
        .select("id, title, description, image_url, starts_at, ends_at, is_active")
        .eq("business_id", business.id).order("created_at", { ascending: false }),
      supabase.from("featured_items").select("menu_item_id, starts_at, ends_at")
        .eq("business_id", business.id)
        .order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
  const categories = (catData ?? []) as Category[];
  const items = (itemData ?? []) as Item[];
  const offers = (offerData ?? []) as Offer[];
  const now = Date.now();
  const offerLive = (o: Offer) =>
    o.is_active && Date.parse(o.starts_at) <= now &&
    (!o.ends_at || Date.parse(o.ends_at) > now);

  const itemForm = (item?: Item) => (
    <form action={item ? updateItem : createItem} className="grid gap-4 sm:grid-cols-2 sm:gap-5">
      <input type="hidden" name="business_id" value={business.id} />
      {item && <input type="hidden" name="id" value={item.id} />}
      <Field label={`${food ? "Item" : "Service"} name *`}>
        <input className={inputCls} name="name" required defaultValue={item?.name ?? ""} />
      </Field>
      <Field label="Price (₹) *">
        <input className={inputCls} name="price" required inputMode="decimal"
          placeholder="149" defaultValue={item ? String(item.price_paise / 100) : ""} />
      </Field>
      <Field label="Category">
        <select className={inputCls} name="category_id" defaultValue={item?.category_id ?? ""}>
          <option value="">Uncategorised</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      {food && (
        <Field label="Veg / non-veg">
          <select className={inputCls} name="is_veg"
            defaultValue={item?.is_veg === null || !item ? "" : item.is_veg ? "veg" : "non_veg"}>
            <option value="">Not marked</option>
            <option value="veg">Veg</option>
            <option value="non_veg">Non-veg</option>
          </select>
        </Field>
      )}
      <div className="sm:col-span-2">
        <Field label="Description">
          <textarea className={inputCls} name="description" rows={2} defaultValue={item?.description ?? ""} />
        </Field>
      </div>
      <ImageUpload businessId={business.id} kind="menu" initial={item?.image_url ?? ""} />
      <div className="flex flex-wrap items-end gap-4 pb-1">
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-soft">
          <input type="checkbox" className="size-4 shrink-0 accent-brand" name="is_bestseller" defaultChecked={item?.is_bestseller ?? false} />
          {food ? "Bestseller" : "Popular service"}
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-soft">
          <input type="checkbox" className="size-4 shrink-0 accent-brand" name="is_sold_out" defaultChecked={item?.is_sold_out ?? false} />
          {food ? "Sold out" : "Unavailable"}
        </label>
      </div>
      <div className="sm:col-span-2">
        <button className={btnCls} type="submit">{item ? "Save" : `Add ${itemNoun}`}</button>
      </div>
    </form>
  );

  const offerForm = (offer?: Offer) => (
    <form action={offer ? updateOffer : createOffer} className="grid gap-4 sm:grid-cols-2 sm:gap-5">
      <input type="hidden" name="business_id" value={business.id} />
      {offer && <input type="hidden" name="id" value={offer.id} />}
      <Field label="Offer title *">
        <input className={inputCls} name="title" required defaultValue={offer?.title ?? ""} />
      </Field>
      <div className="flex items-end pb-1">
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-soft">
          <input type="checkbox" className="size-4 shrink-0 accent-brand" name="is_active" defaultChecked={offer?.is_active ?? true} />
          Active
        </label>
      </div>
      <div className="sm:col-span-2">
        <Field label="Description">
          <textarea className={inputCls} name="description" rows={2} defaultValue={offer?.description ?? ""} />
        </Field>
      </div>
      <Field label="Starts">
        <input className={inputCls} name="starts_at" type="date" defaultValue={dateInput(offer?.starts_at ?? null)} />
      </Field>
      <Field label="Ends" hint="Same-day end is allowed: the offer stays live through that day, then hides itself automatically. Blank = no end date.">
        <input className={inputCls} name="ends_at" type="date" defaultValue={dateInput(offer?.ends_at ?? null)} />
      </Field>
      <ImageUpload businessId={business.id} kind="offer" initial={offer?.image_url ?? ""} />
      <div className="flex items-end">
        <button className={btnCls} type="submit">{offer ? "Save offer" : "Add offer"}</button>
      </div>
    </form>
  );

  const moveButtons = (
    action: typeof moveItem, id: string,
  ) => (
    <span className="flex gap-1">
      {(["up", "down"] as const).map((dir) => (
        <form key={dir} action={action}>
          <input type="hidden" name="business_id" value={business.id} />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="direction" value={dir} />
          <button className="inline-flex size-9 items-center justify-center rounded-xl border border-line bg-card text-sm font-semibold text-ink-soft transition hover:border-brand/40 hover:text-brand" type="submit" aria-label={`Move ${dir}`}>
            {dir === "up" ? "↑" : "↓"}
          </button>
        </form>
      ))}
    </span>
  );

  return (
    <Shell title={`${food ? "Menu" : "Services"} — ${business.name}`} email={user.email} nav={[
          { href: `/owner?b=${business.id}`, label: "Overview" },
          { href: `/owner/menu?b=${business.id}`, label: "Menu", active: true },
          { href: `/owner/loyalty?b=${business.id}`, label: "Loyalty" },
          { href: `/owner/customers?b=${business.id}`, label: "Customers" },
          { href: `/owner/qr?b=${business.id}`, label: "QR" },
        ]}>
      <div className="space-y-5 sm:space-y-6">
        {params.error && <Notice tone="error">{params.error}</Notice>}
        {params.notice && <Notice tone="success">{params.notice}</Notice>}
        <div className="flex flex-wrap items-center gap-2">
          {business.status === "active" && (
            <Link className={btnGhostCls} href={`/shop/${business.slug}`}>View public page</Link>
          )}
          {businesses.length > 1 && businesses.filter((b) => b.id !== business.id).map((b) => (
            <Link key={b.id} className={btnGhostCls} href={`/owner/menu?b=${b.id}`}>{b.name}</Link>
          ))}
        </div>

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Categories" value={categories.length} />
          <StatCard label={food ? "Items" : "Services"} value={items.length} />
          <StatCard label="Offers" value={offers.length} />
          <StatCard label="Live offers" value={offers.filter(offerLive).length} hint="Showing on your public page now" />
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-3 text-lg font-bold tracking-tight text-ink">{food ? "Today's special" : "Featured service"}</h2>
          <form action={setFeatured} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="business_id" value={business.id} />
            <div className="min-w-56 flex-1">
              <Field label={`Pick a ${itemNoun} to highlight`}>
                <select className={inputCls} name="menu_item_id"
                  defaultValue={featured?.menu_item_id ?? ""}>
                  <option value="">None</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>{i.name} · {formatPrice(i.price_paise)}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Starts (optional)" hint="Blank = right away.">
              <input className={inputCls} name="starts_at" type="date"
                defaultValue={dateInput(featured?.starts_at ?? null)} />
            </Field>
            <Field label="Ends (optional)" hint="Blank = until you change it.">
              <input className={inputCls} name="ends_at" type="date"
                defaultValue={dateInput(featured?.ends_at ?? null)} />
            </Field>
            <button className={btnCls} type="submit">Save</button>
          </form>
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-3 text-lg font-bold tracking-tight text-ink">Categories</h2>
          <ul className="mb-4 space-y-2">
            {categories.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-cream/50 p-2">
                <form action={updateCategory} className="flex min-w-52 flex-1 gap-2">
                  <input type="hidden" name="business_id" value={business.id} />
                  <input type="hidden" name="id" value={c.id} />
                  <input className={inputCls} name="name" defaultValue={c.name} required />
                  <button className={btnGhostCls} type="submit">Save</button>
                </form>
                {moveButtons(moveCategory, c.id)}
                <form action={deleteCategory}>
                  <input type="hidden" name="business_id" value={business.id} />
                  <input type="hidden" name="id" value={c.id} />
                  <button className={"inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-card px-4 py-2 text-sm font-semibold text-ink-soft transition hover:border-danger/40 hover:text-danger"} type="submit">Delete</button>
                </form>
              </li>
            ))}
            {!categories.length && <li className="rounded-xl border border-dashed border-line bg-cream/50 px-4 py-6 text-center text-sm text-muted">No categories yet — add your first one below.</li>}
          </ul>
          <form action={createCategory} className="flex flex-col gap-2 border-t border-line-soft pt-4 sm:flex-row">
            <input type="hidden" name="business_id" value={business.id} />
            <input className={inputCls} name="name" required
              placeholder={food ? "e.g. Coffees" : "e.g. Hair"} />
            <button className={btnCls} type="submit">Add category</button>
          </form>
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-3 text-lg font-bold tracking-tight text-ink">{food ? "Items" : "Services"} ({items.length})</h2>
          <ul className="mb-5 space-y-3">
            {items.map((item) => (
              <li key={item.id} className="rounded-2xl border border-line-soft bg-card p-4 transition hover:shadow-card">
                <div className="flex flex-wrap items-center gap-3">
                  {item.image_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.image_url} alt="" loading="lazy"
                      className="size-14 shrink-0 rounded-xl object-cover ring-1 ring-line-soft" />
                  )}
                  <div className="min-w-40 flex-1">
                    <p className="font-bold text-ink">
                      {item.name}{" "}
                      <span className="ml-1 font-semibold text-brand">{formatPrice(item.price_paise)}</span>
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">
                      {categories.find((c) => c.id === item.category_id)?.name ?? "Uncategorised"}
                      {food && item.is_veg !== null && ` · ${item.is_veg ? "Veg" : "Non-veg"}`}
                      {item.is_bestseller && (food ? " · Bestseller" : " · Popular service")}
                      {item.is_sold_out && ` · ${food ? "Sold out" : "Unavailable"}`}
                    </p>
                  </div>
                  <form action={toggleSoldOut}>
                    <input type="hidden" name="business_id" value={business.id} />
                    <input type="hidden" name="id" value={item.id} />
                    <input type="hidden" name="is_sold_out" value={String(!item.is_sold_out)} />
                    <button className={btnGhostCls} type="submit">
                      {item.is_sold_out ? "Mark available" : food ? "Mark sold out" : "Mark unavailable"}
                    </button>
                  </form>
                  {moveButtons(moveItem, item.id)}
                  <form action={deleteItem}>
                    <input type="hidden" name="business_id" value={business.id} />
                    <input type="hidden" name="id" value={item.id} />
                    <button className={"inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-card px-4 py-2 text-sm font-semibold text-ink-soft transition hover:border-danger/40 hover:text-danger"} type="submit">Delete</button>
                  </form>
                </div>
                <details className="mt-3 border-t border-line-soft pt-3">
                  <summary className="cursor-pointer text-sm font-semibold text-brand underline-offset-2 hover:underline">Edit</summary>
                  <div className="mt-3">{itemForm(item)}</div>
                </details>
              </li>
            ))}
            {!items.length && (
              <li className="rounded-xl border border-dashed border-line bg-cream/50 px-4 py-6 text-center text-sm text-muted">
                No {noun} yet — add your first {itemNoun} below.
              </li>
            )}
          </ul>
          <h3 className="mb-3 border-t border-line-soft pt-5 text-[15px] font-bold tracking-tight text-ink">Add {itemNoun}</h3>
          {itemForm()}
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-1 text-lg font-bold tracking-tight text-ink">Offers</h2>
          <p className="mb-3 text-sm text-muted">
            “Announce on WhatsApp” sends a live offer only to customers who
            opted in to offers from your shop. It costs per message, so use
            it for offers worth announcing.
          </p>
          <ul className="mb-5 space-y-3">
            {offers.map((offer) => (
              <li key={offer.id} className="rounded-2xl border border-line-soft bg-card p-4 transition hover:shadow-card">
                <div className="flex flex-wrap items-center gap-3">
                  {offer.image_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={offer.image_url} alt="" loading="lazy"
                      className="size-14 shrink-0 rounded-xl object-cover ring-1 ring-line-soft" />
                  )}
                  <div className="min-w-40 flex-1">
                    <p className="font-bold text-ink">{offer.title}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">
                      Starts {formatDate(offer.starts_at)} ·{" "}
                      {offer.ends_at ? `Ends ${formatDate(offer.ends_at)}` : "No end date"} ·{" "}
                      {offerLive(offer) ? "Live on public page" : "Not showing (inactive or outside dates)"}
                    </p>
                  </div>
                  {offerLive(offer) && (
                    <form action={announceOffer}>
                      <input type="hidden" name="business_id" value={business.id} />
                      <input type="hidden" name="offer_id" value={offer.id} />
                      <button className={btnGhostCls} type="submit">
                        Announce on WhatsApp
                      </button>
                    </form>
                  )}
                  <form action={toggleOffer}>
                    <input type="hidden" name="business_id" value={business.id} />
                    <input type="hidden" name="id" value={offer.id} />
                    <input type="hidden" name="is_active" value={String(!offer.is_active)} />
                    <button className={btnGhostCls} type="submit">
                      {offer.is_active ? "Deactivate" : "Activate"}
                    </button>
                  </form>
                  <form action={deleteOffer}>
                    <input type="hidden" name="business_id" value={business.id} />
                    <input type="hidden" name="id" value={offer.id} />
                    <button className={"inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-card px-4 py-2 text-sm font-semibold text-ink-soft transition hover:border-danger/40 hover:text-danger"} type="submit">Delete</button>
                  </form>
                </div>
                <details className="mt-3 border-t border-line-soft pt-3">
                  <summary className="cursor-pointer text-sm font-semibold text-brand underline-offset-2 hover:underline">Edit</summary>
                  <div className="mt-3">{offerForm(offer)}</div>
                </details>
              </li>
            ))}
            {!offers.length && <li className="rounded-xl border border-dashed border-line bg-cream/50 px-4 py-6 text-center text-sm text-muted">No offers yet — add one below.</li>}
          </ul>
          <h3 className="mb-3 border-t border-line-soft pt-5 text-[15px] font-bold tracking-tight text-ink">Add offer</h3>
          {offerForm()}
        </section>
      </div>
    </Shell>
  );
}
