import type { Metadata } from "next";
import {
  CustomerLoyaltySection, type LoyaltyReward,
} from "@/components/customer-loyalty";
import { Notice, formatDate } from "@/components/ui";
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
    <li className={`flex gap-3 py-3 ${item.is_sold_out ? "opacity-55" : ""}`}>
      {item.image_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.image_url} alt="" loading="lazy"
          className="h-16 w-16 shrink-0 rounded-xl object-cover" />
      )}
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {food && item.is_veg !== null && (
            <span
              aria-label={item.is_veg ? "Vegetarian" : "Non-vegetarian"}
              className={`mr-1.5 inline-block h-2.5 w-2.5 rounded-full align-middle ${item.is_veg ? "bg-emerald-600" : "bg-red-700"}`}
            />
          )}
          {item.name}
          {item.is_bestseller && (
            <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
              {food ? "Bestseller" : "Popular service"}
            </span>
          )}
          {item.is_sold_out && (
            <span className="ml-2 rounded-full bg-neutral-200 px-2 py-0.5 text-xs font-semibold text-neutral-600">
              {food ? "Sold out" : "Unavailable"}
            </span>
          )}
        </p>
        {item.description && (
          <p className="mt-0.5 text-sm text-neutral-500">{item.description}</p>
        )}
      </div>
      <p className="shrink-0 font-semibold">{formatPrice(item.price_paise)}</p>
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
      <main className="mx-auto max-w-md px-6 py-20 text-center">
        <p className="text-sm font-semibold tracking-widest text-amber-700 uppercase">GQR</p>
        <h1 className="mt-2 text-2xl font-bold">This shop page isn&apos;t available</h1>
        <p className="mt-2 text-neutral-600">
          {isSupabaseConfigured()
            ? "The shop may not be live yet, or the link is wrong. Check the QR code and try again."
            : "GQR is still being set up. Please try again soon."}
        </p>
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
    <main className="mx-auto max-w-2xl pb-16">
      {b.cover_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={b.cover_url} alt="" className="h-44 w-full object-cover sm:h-56" />
      )}
      <div className="px-5">
        <div className="flex items-end gap-4">
          {b.logo_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={b.logo_url} alt={`${b.name} logo`}
              className={`h-20 w-20 rounded-2xl border-4 border-white object-cover shadow ${b.cover_url ? "-mt-10" : "mt-6"}`} />
          )}
          <h1 className={`text-3xl font-bold tracking-tight ${b.logo_url ? "" : "mt-8"}`}>
            {b.name}
          </h1>
        </div>
        {b.description && <p className="mt-3 text-neutral-600">{b.description}</p>}
        {addressLine && <p className="mt-2 text-sm text-neutral-500">{addressLine}</p>}

        <div className="mt-4 flex flex-wrap gap-2">
          {b.phone_e164 && (
            <a href={`tel:${b.phone_e164}`}
              className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white">
              Call
            </a>
          )}
          {b.google_maps_url && (
            <a href={b.google_maps_url} target="_blank" rel="noreferrer"
              className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium">
              Directions
            </a>
          )}
          {b.google_review_url && (
            <a href={b.google_review_url} target="_blank" rel="noreferrer"
              className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium">
              Review us on Google
            </a>
          )}
          {Object.entries(social).map(([name, url]) => (
            <a key={name} href={url} target="_blank" rel="noreferrer"
              className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium capitalize">
              {name}
            </a>
          ))}
        </div>

        {(flash.error || flash.notice) && (
          <div className="mt-4">
            {flash.error && <Notice tone="error">{flash.error}</Notice>}
            {flash.notice && <Notice tone="success">{flash.notice}</Notice>}
          </div>
        )}

        {loyalty.loyaltyEnabled && (
          <CustomerLoyaltySection
            businessId={b.id}
            businessName={b.name}
            returnTo={`/shop/${b.slug}`}
            data={loyalty.data}
            rewardsPreview={preview}
          />
        )}

        {hours.length > 0 && (
          <section className="mt-6 rounded-2xl border border-neutral-200 bg-white p-4">
            <h2 className="mb-2 font-bold">Opening hours</h2>
            <ul className="grid gap-1 text-sm sm:grid-cols-2">
              {[...hours].sort((a, c) =>
                ((a.day_of_week - today + 7) % 7) - ((c.day_of_week - today + 7) % 7),
              ).map((h) => (
                <li key={h.day_of_week}
                  className={`flex justify-between gap-4 ${h.day_of_week === today ? "font-semibold" : "text-neutral-600"}`}>
                  <span>{DAYS[h.day_of_week]}{h.day_of_week === today ? " (today)" : ""}</span>
                  <span>{h.is_closed ? "Closed" : `${fmtTime(h.opens_at)} – ${fmtTime(h.closes_at)}`}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {offers.length > 0 && (
          <section className="mt-6">
            <h2 className="mb-3 text-xl font-bold">Offers</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {offers.map((offer) => (
                <article key={offer.id}
                  className="overflow-hidden rounded-2xl border border-amber-200 bg-amber-50">
                  {offer.image_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={offer.image_url} alt="" loading="lazy"
                      className="h-32 w-full object-cover" />
                  )}
                  <div className="p-4">
                    <h3 className="font-bold text-amber-900">{offer.title}</h3>
                    {offer.description && (
                      <p className="mt-1 text-sm text-amber-800">{offer.description}</p>
                    )}
                    {offer.ends_at && (
                      <p className="mt-1 text-xs font-medium text-amber-700">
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
          <section className="mt-6 rounded-2xl border border-neutral-200 bg-white p-4">
            <h2 className="mb-1 text-sm font-semibold tracking-wide text-amber-700 uppercase">
              {food ? "Today's special" : "Featured service"}
            </h2>
            <ul><ItemRow item={featured} food={food} /></ul>
          </section>
        )}

        {menuVisible ? (
          <section className="mt-8">
            <h2 className="mb-2 text-xl font-bold">{food ? "Menu" : "Services"}</h2>
            {items.length === 0 && (
              <p className="text-neutral-500">
                {food ? "Menu" : "Service list"} coming soon.
              </p>
            )}
            {categories.map((category) => {
              const catItems = items.filter((i) => i.category_id === category.id);
              if (!catItems.length) return null;
              return (
                <div key={category.id} className="mt-5">
                  <h3 className="font-bold text-neutral-800">{category.name}</h3>
                  <ul className="divide-y divide-neutral-100">
                    {catItems.map((item) => <ItemRow key={item.id} item={item} food={food} />)}
                  </ul>
                </div>
              );
            })}
            {uncategorised.length > 0 && (
              <div className="mt-5">
                {categories.length > 0 && <h3 className="font-bold text-neutral-800">More</h3>}
                <ul className="divide-y divide-neutral-100">
                  {uncategorised.map((item) => <ItemRow key={item.id} item={item} food={food} />)}
                </ul>
              </div>
            )}
          </section>
        ) : (
          <p className="mt-8 text-neutral-500">
            {food ? "Menu" : "Service list"} is not available online right now.
          </p>
        )}

        <p className="mt-12 text-center text-xs text-neutral-400">
          Powered by GQR
        </p>
      </div>
    </main>
  );
}
