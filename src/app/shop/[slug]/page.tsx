import type { Metadata } from "next";
import {
  CustomerLoyaltySection, type LoyaltyReward,
} from "@/components/customer-loyalty";
import { Logo, Notice, btnCls, btnGhostCls, cardCls, formatDate } from "@/components/ui";
import { loadCustomerLoyalty } from "@/lib/customer-data";
import { isSupabaseConfigured } from "@/lib/env";
import { formatPrice, type Business } from "@/lib/owner";
import { createClient } from "@/lib/supabase/server";

/**
 * Public customer page. RLS only exposes ACTIVE businesses and their
 * catalogue to anon, so pending/suspended/rejected shops (and unknown
 * slugs) all land on the same honest unavailable page — nothing leaks
 * about which case it is. View-only: no ordering, cart or payments.
 * Loyalty section: stamp card + rewards for signed-in customers
 * (WhatsApp OTP sign-in), rewards preview for signed-out visitors.
 */

type Item = {
  id: string; category_id: string | null; name: string;
  description: string | null; price_paise: number; image_url: string | null;
  is_veg: boolean | null; is_bestseller: boolean; is_sold_out: boolean;
};

async function loadShop(slug: string) {
  if (!isSupabaseConfigured()) return null;
  const supabase = await createClient();
  const { data: business } = await supabase
    .from("businesses")
    .select("*")
    .eq("slug", slug)
    .eq("status", "active")
    .is("deleted_at", null)
    .maybeSingle();
  if (!business) return null;
  const b = business as Business;
  const nowIso = new Date().toISOString();
  const [{ data: settings }, { data: hours }, { data: categories },
    { data: items }, { data: offers }, { data: featured }] = await Promise.all([
    supabase.from("business_settings").select("menu_visible")
      .eq("business_id", b.id).maybeSingle(),
    supabase.from("business_hours")
      .select("day_of_week, opens_at, closes_at, is_closed")
      .eq("business_id", b.id).order("day_of_week"),
    supabase.from("menu_categories").select("id, name")
      .eq("business_id", b.id).eq("is_active", true).is("deleted_at", null)
      .order("sort_order").order("created_at"),
    supabase.from("menu_items")
      .select("id, category_id, name, description, price_paise, image_url, is_veg, is_bestseller, is_sold_out")
      .eq("business_id", b.id).is("deleted_at", null)
      .order("sort_order").order("created_at"),
    supabase.from("business_offers")
      .select("id, title, description, image_url, ends_at")
      .eq("business_id", b.id).eq("is_active", true)
      .lte("starts_at", nowIso)
      .or(`ends_at.is.null,ends_at.gt.${nowIso}`)
      .order("created_at", { ascending: false }),
    supabase.from("featured_items").select("menu_item_id")
      .eq("business_id", b.id).lte("starts_at", nowIso)
      .or(`ends_at.is.null,ends_at.gt.${nowIso}`)
      .order("starts_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return {
    business: b,
    menuVisible: settings?.menu_visible ?? true,
    hours: hours ?? [],
    categories: categories ?? [],
    items: (items ?? []) as Item[],
    offers: offers ?? [],
    featuredId: featured?.menu_item_id ?? null,
  };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const shop = await loadShop(slug);
  if (!shop) return { title: "Shop unavailable · GQR" };
  return {
    title: `${shop.business.name} · GQR`,
    description: shop.business.description ?? undefined,
  };
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const fmtTime = (t: string | null) => (t ? t.slice(0, 5) : "");

function ItemRow({ item, food }: { item: Item; food: boolean }) {
  return (
    <li className={`flex gap-4 rounded-2xl border border-line-soft bg-card p-3.5 shadow-card sm:p-4 ${item.is_sold_out ? "opacity-60" : ""}`}>
      {item.image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.image_url} alt="" loading="lazy"
          className="size-20 shrink-0 rounded-xl object-cover sm:size-24" />
      ) : (
        <span aria-hidden className="grid size-20 shrink-0 place-items-center rounded-xl bg-cream text-xl font-extrabold text-brand/50 sm:size-24">
          {item.name.charAt(0).toUpperCase()}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5 font-bold text-ink">
          {food && item.is_veg !== null && (
            <span
              role="img"
              aria-label={item.is_veg ? "Vegetarian" : "Non-vegetarian"}
              title={item.is_veg ? "Vegetarian" : "Non-vegetarian"}
              className={`inline-grid size-4 shrink-0 place-items-center rounded-[4px] border-2 ${item.is_veg ? "border-brand" : "border-danger"}`}
            >
              <span aria-hidden className={`size-2 rounded-full ${item.is_veg ? "bg-brand" : "bg-danger"}`} />
            </span>
          )}
          <span>{item.name}</span>
          {item.is_bestseller && (
            <span className="rounded-full bg-stamp-tint px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-stamp uppercase ring-1 ring-stamp/25 ring-inset">
              {food ? "Bestseller" : "Popular service"}
            </span>
          )}
          {item.is_sold_out && (
            <span className="rounded-full bg-cream px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-muted uppercase ring-1 ring-line ring-inset">
              {food ? "Sold out" : "Unavailable"}
            </span>
          )}
        </p>
        {item.description && (
          <p className="mt-1 text-sm leading-relaxed text-muted">{item.description}</p>
        )}
        <p className="mt-2 text-[15px] font-extrabold tracking-tight text-ink">{formatPrice(item.price_paise)}</p>
      </div>
    </li>
  );
}

export default async function ShopPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { slug } = await params;
  const flash = await searchParams;
  const shop = await loadShop(slug);
  if (!shop)
    return (
      <main className="flex min-h-dvh items-center justify-center px-4 py-10">
        <div className={`${cardCls} w-full max-w-md p-8 text-center shadow-lift sm:p-10`}>
          <div className="flex justify-center"><Logo /></div>
          <h1 className="mt-6 text-2xl font-extrabold tracking-tight text-ink">This shop page isn&apos;t available</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          {isSupabaseConfigured()
            ? "The shop may not be live yet, or the link is wrong. Check the QR code and try again."
            : "GQR is still being set up. Please try again soon."}
          </p>
        </div>
      </main>
    );

  const { business: b, menuVisible, hours, categories, items, offers, featuredId } = shop;
  const food = b.category === "food_drink";
  const featured = items.find((i) => i.id === featuredId);
  const uncategorised = items.filter(
    (i) => !i.category_id || !categories.some((c) => c.id === i.category_id),
  );
  const loyalty = await loadCustomerLoyalty(b.id);
  // Signed-out visitors still see what stamps can earn (public read).
  let preview: LoyaltyReward[] = [];
  if (loyalty.loyaltyEnabled && !loyalty.data) {
    const supabase = await createClient();
    const { data } = await supabase
      .from("loyalty_rewards")
      .select("id, name, description, image_url, stamps_cost")
      .eq("business_id", b.id)
      .eq("is_active", true)
      .is("deleted_at", null)
      .order("stamps_cost");
    preview = data ?? [];
  }
  const today = new Date().getDay();
  const social = b.social_links ?? {};
  const addressLine = [b.address, b.city, b.state].filter(Boolean).join(", ");

  return (
    <main className="mx-auto w-full max-w-2xl pb-32 sm:max-w-3xl">
      {b.cover_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={b.cover_url} alt="" className="h-52 w-full object-cover sm:h-72 sm:rounded-b-[2rem]" />
      ) : (
        <div aria-hidden className="h-24 w-full bg-brand sm:rounded-b-[2rem]" />
      )}
      <div className="px-5 sm:px-6">
        <div className="flex items-end gap-4">
          {b.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={b.logo_url} alt={`${b.name} logo`}
              className="-mt-12 size-24 shrink-0 rounded-3xl border-4 border-paper bg-card object-cover shadow-lift" />
          ) : (
            <span aria-hidden className="-mt-12 grid size-24 shrink-0 place-items-center rounded-3xl border-4 border-paper bg-brand text-4xl font-extrabold text-white shadow-lift">
              {b.name.charAt(0).toUpperCase()}
            </span>
          )}
          <div className="min-w-0 pb-1">
            <span className="inline-flex rounded-full bg-brand-tint px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-brand-deep uppercase">
              {food ? "Food & drink" : "Salon & beauty"}
            </span>
            <h1 className="mt-1.5 text-[32px] leading-tight font-extrabold tracking-tight text-ink sm:text-4xl">
              {b.name}
            </h1>
          </div>
        </div>
        {b.description && <p className="mt-4 max-w-prose leading-relaxed text-ink-soft">{b.description}</p>}
        {addressLine && (
          <p className="mt-3 inline-flex max-w-full items-center gap-1.5 rounded-full border border-line-soft bg-card px-3.5 py-1.5 text-sm font-medium text-ink-soft shadow-card">
            <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0 text-brand" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11Z" /><circle cx="12" cy="10" r="2.6" /></svg>
            <span className="truncate">{addressLine}</span>
          </p>
        )}

        <div className="mt-5 flex flex-wrap gap-2.5">
          {b.phone_e164 && (
            <a href={`tel:${b.phone_e164}`} className={`${btnCls} rounded-full px-5`}>
              Call
            </a>
          )}
          {b.google_maps_url && (
            <a href={b.google_maps_url} target="_blank" rel="noreferrer"
              className={`${btnGhostCls} rounded-full px-5 py-2.5`}>
              Directions
            </a>
          )}
          {b.google_review_url && (
            <a href={b.google_review_url} target="_blank" rel="noreferrer"
              className={`${btnGhostCls} rounded-full px-5 py-2.5`}>
              Review us on Google
            </a>
          )}
          {Object.entries(social).map(([name, url]) => (
            <a key={name} href={url} target="_blank" rel="noreferrer"
              className={`${btnGhostCls} rounded-full px-5 py-2.5 capitalize`}>
              {name}
            </a>
          ))}
        </div>

        {(flash.error || flash.notice) && (
          <div className="mt-5 space-y-3">
            {flash.error && <Notice tone="error">{flash.error}</Notice>}
            {flash.notice && <Notice tone="success">{flash.notice}</Notice>}
          </div>
        )}

        {loyalty.loyaltyEnabled && (
          <div id="loyalty" className="scroll-mt-6">
          <CustomerLoyaltySection
            businessId={b.id}
            businessName={b.name}
            returnTo={`/shop/${b.slug}`}
            data={loyalty.data}
            rewardsPreview={preview}
          />
          </div>
        )}

        {hours.length > 0 && (
          <section className={`${cardCls} mt-8 p-5 sm:p-6`}>
            <h2 className="mb-3 text-lg font-extrabold tracking-tight text-ink">Opening hours</h2>
            <ul className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
              {[...hours].sort((a, c) =>
                ((a.day_of_week - today + 7) % 7) - ((c.day_of_week - today + 7) % 7),
              ).map((h) => (
                <li key={h.day_of_week}
                  className={`flex justify-between gap-4 rounded-lg px-2.5 py-1.5 ${h.day_of_week === today ? "bg-brand-tint font-bold text-brand-deep" : "text-ink-soft"}`}>
                  <span>{DAYS[h.day_of_week]}{h.day_of_week === today ? " (today)" : ""}</span>
                  <span className={h.is_closed ? "font-semibold text-danger" : "tabular-nums"}>{h.is_closed ? "Closed" : `${fmtTime(h.opens_at)} – ${fmtTime(h.closes_at)}`}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {offers.length > 0 && (
          <section className="mt-10">
            <h2 className="mb-4 text-[22px] font-extrabold tracking-tight text-ink">Offers</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {offers.map((offer) => (
                <article key={offer.id}
                  className="overflow-hidden rounded-3xl border border-stamp/25 bg-card shadow-card">
                  {offer.image_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={offer.image_url} alt="" loading="lazy"
                      className="h-36 w-full object-cover" />
                  )}
                  <div className="p-5">
                    <h3 className="text-base font-extrabold tracking-tight text-ink">{offer.title}</h3>
                    {offer.description && (
                      <p className="mt-1 text-sm leading-relaxed text-ink-soft">{offer.description}</p>
                    )}
                    {offer.ends_at && (
                      <p className="mt-3 inline-flex rounded-full bg-stamp-tint px-2.5 py-0.5 text-xs font-bold text-stamp">
                        Ends {formatDate(offer.ends_at)}
                      </p>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {featured && menuVisible && (
          <section className="mt-10 rounded-3xl border border-stamp/30 bg-stamp-tint/40 p-4 shadow-card sm:p-5">
            <h2 className="mb-3 text-[11px] font-bold tracking-[0.14em] text-stamp uppercase">
              {food ? "Today's special" : "Featured service"}
            </h2>
            <ul className="space-y-3"><ItemRow item={featured} food={food} /></ul>
          </section>
        )}

        {menuVisible ? (
          <section id="menu" className="mt-10 scroll-mt-6">
            <h2 className="mb-1 text-[22px] font-extrabold tracking-tight text-ink">{food ? "Menu" : "Services"}</h2>
            {items.length === 0 && (
              <p className="mt-3 rounded-2xl border border-dashed border-line bg-card/70 px-5 py-10 text-center text-sm text-muted">
                {food ? "Menu" : "Service list"} coming soon.
              </p>
            )}
            {categories.map((category) => {
              const catItems = items.filter((i) => i.category_id === category.id);
              if (!catItems.length) return null;
              return (
                <div key={category.id} className="mt-7">
                  <h3 className="sticky top-0 z-10 -mx-1 bg-paper/90 px-1 py-2.5 text-base font-extrabold tracking-tight text-ink backdrop-blur-sm">{category.name}</h3>
                  <ul className="mt-2 space-y-3">
                    {catItems.map((item) => <ItemRow key={item.id} item={item} food={food} />)}
                  </ul>
                </div>
              );
            })}
            {uncategorised.length > 0 && (
              <div className="mt-7">
                {categories.length > 0 && <h3 className="sticky top-0 z-10 -mx-1 bg-paper/90 px-1 py-2.5 text-base font-extrabold tracking-tight text-ink backdrop-blur-sm">More</h3>}
                <ul className="mt-2 space-y-3">
                  {uncategorised.map((item) => <ItemRow key={item.id} item={item} food={food} />)}
                </ul>
              </div>
            )}
          </section>
        ) : (
          <p className="mt-10 rounded-2xl border border-dashed border-line bg-card/70 px-5 py-10 text-center text-sm text-muted">
            {food ? "Menu" : "Service list"} is not available online right now.
          </p>
        )}

        <div className="mt-14 flex items-center justify-center gap-2 text-xs font-medium text-muted">
          <span>Powered by</span>
          <Logo />
        </div>
        <nav
          aria-label="Legal"
          className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs font-semibold text-muted"
        >
          <a href="/privacy" className="transition hover:text-brand">Privacy</a>
          <a href="/terms" className="transition hover:text-brand">Terms</a>
          <a href="/refund" className="transition hover:text-brand">Refunds</a>
        </nav>
      </div>

      {(loyalty.loyaltyEnabled || menuVisible || b.phone_e164) && (
        <nav
          aria-label="Quick actions"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-line-soft bg-card/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lift backdrop-blur-md"
        >
          <div className="mx-auto flex max-w-2xl gap-3">
            {b.phone_e164 && (
              <a href={`tel:${b.phone_e164}`} className={`${btnGhostCls} flex-1 rounded-2xl py-3 text-base`}>
                Call shop
              </a>
            )}
            {loyalty.loyaltyEnabled ? (
              <a href="#loyalty" className={`${btnCls} flex-1 rounded-2xl py-3 text-base`}>
                Loyalty stamps
              </a>
            ) : menuVisible ? (
              <a href="#menu" className={`${btnCls} flex-1 rounded-2xl py-3 text-base`}>
                {food ? "View menu" : "View services"}
              </a>
            ) : null}
          </div>
        </nav>
      )}
    </main>
  );
}
