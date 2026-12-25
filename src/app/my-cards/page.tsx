import Link from "next/link";
import {
  customerLogout,
  customerLogoutEverywhere,
  customerSetConsent,
  customerUpdateName,
} from "@/app/actions/customer";
import { CustomerLoginForm, StampDots } from "@/components/customer-loyalty";
import { Notice, btnGhostCls, inputCls } from "@/components/ui";
import {
  createCustomerClient,
  getCustomerSession,
} from "@/lib/customer-auth";
import { isSupabaseConfigured } from "@/lib/env";

/**
 * My Cards: one customer identity, a separate stamp balance per shop.
 * All reads run AS the customer (JWT + RLS self-policies, migration 0006),
 * so this page can only ever show the signed-in customer's own cards.
 */
export default async function MyCardsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const params = await searchParams;
  const session = isSupabaseConfigured() ? await getCustomerSession() : null;

  let customer: { name: string | null; phone_e164: string } | null = null;
  let cards: {
    businessId: string;
    slug: string;
    name: string;
    status: string;
    logoUrl: string | null;
    balance: number;
    totalEarned: number;
    stampsRequired: number;
    lastVisitAt: string | null;
    consentOptIn: boolean;
  }[] = [];

  if (session) {
    const mine = createCustomerClient(session.token);
    const { data } = await mine
      .from("customers")
      .select("name, phone_e164")
      .eq("id", session.customerId)
      .maybeSingle();
    customer = data;
    if (customer) {
      const [{ data: memberships }, { data: consents }] = await Promise.all([
        mine
          .from("customer_business_memberships")
          .select(
            "business_id, stamps_balance, total_stamps_earned, last_visit_at, businesses(slug, name, status, logo_url)",
          )
          .eq("customer_id", session.customerId)
          .order("last_visit_at", { ascending: false, nullsFirst: false }),
        mine
          .from("customer_consents")
          .select("business_id, marketing_opt_in")
          .eq("customer_id", session.customerId),
      ]);
      // loyalty_programs has no FK from memberships; fetch keyed by
      // business_id (customer-member read policy, migration 0006).
      const { data: programs } = await mine
        .from("loyalty_programs")
        .select("business_id, stamps_required")
        .in(
          "business_id",
          (memberships ?? []).map((m) => m.business_id),
        );
      const requiredByBusiness = new Map(
        (programs ?? []).map((p) => [p.business_id, p.stamps_required]),
      );
      const consentByBusiness = new Map(
        (consents ?? []).map((c) => [c.business_id, c.marketing_opt_in]),
      );
      cards = (memberships ?? []).flatMap((m) => {
        const business = m.businesses as unknown as {
          slug: string;
          name: string;
          status: string;
          logo_url: string | null;
        } | null;
        if (!business) return [];
        return [
          {
            businessId: m.business_id,
            slug: business.slug,
            name: business.name,
            status: business.status,
            logoUrl: business.logo_url,
            balance: m.stamps_balance,
            totalEarned: m.total_stamps_earned,
            stampsRequired: requiredByBusiness.get(m.business_id) ?? 10,
            lastVisitAt: m.last_visit_at,
            consentOptIn: consentByBusiness.get(m.business_id) ?? false,
          },
        ];
      });
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-5 py-10">
      <p className="text-sm font-semibold tracking-widest text-amber-700 uppercase">
        GQR
      </p>
      <h1 className="mt-1 text-3xl font-bold tracking-tight">My cards</h1>
      <div className="mt-4 space-y-3">
        {params.error && <Notice tone="error">{params.error}</Notice>}
        {params.notice && <Notice tone="success">{params.notice}</Notice>}
      </div>

      {!customer ? (
        <section className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
          <p className="mb-4 text-neutral-600">
            Your stamp cards from every GQR shop live here, each with its own
            balance.
          </p>
          {isSupabaseConfigured() ? (
            <CustomerLoginForm returnTo="/my-cards" />
          ) : (
            <Notice>GQR is still being set up. Please try again soon.</Notice>
          )}
        </section>
      ) : (
        <>
          <p className="mt-3 text-neutral-600">
            {customer.name ? `${customer.name} · ` : ""}
            {customer.phone_e164}
          </p>
          {cards.length === 0 ? (
            <p className="mt-6 text-neutral-600">
              No cards yet. Scan a shop&apos;s GQR code and collect your first
              stamp — the card will appear here.
            </p>
          ) : (
            <ul className="mt-6 space-y-4">
              {cards.map((card) => (
                <li
                  key={card.businessId}
                  className="rounded-2xl border border-neutral-200 bg-white p-5"
                >
                  <div className="flex items-center gap-3">
                    {card.logoUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={card.logoUrl}
                        alt=""
                        loading="lazy"
                        className="h-11 w-11 rounded-xl object-cover"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-bold">{card.name}</p>
                      <p className="text-sm text-neutral-500">
                        {card.balance} stamps
                        {card.totalEarned > card.balance &&
                          ` · ${card.totalEarned} earned all-time`}
                        {card.lastVisitAt &&
                          ` · last visit ${new Date(card.lastVisitAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`}
                      </p>
                    </div>
                    {card.status === "active" ? (
                      <Link
                        href={`/shop/${card.slug}`}
                        className="shrink-0 text-sm font-medium text-amber-800 underline"
                      >
                        Open shop
                      </Link>
                    ) : (
                      <span className="shrink-0 text-xs text-neutral-400">
                        Shop not live
                      </span>
                    )}
                  </div>
                  <div className="mt-3">
                    <StampDots balance={card.balance} required={card.stampsRequired} />
                  </div>
                  <form
                    action={customerSetConsent}
                    className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-3"
                  >
                    <input type="hidden" name="return_to" value="/my-cards" />
                    <input type="hidden" name="business_id" value={card.businessId} />
                    <input
                      type="hidden"
                      name="opt_in"
                      value={card.consentOptIn ? "false" : "true"}
                    />
                    <p className="text-sm text-neutral-600">
                      {card.consentOptIn
                        ? "Offers on WhatsApp: on"
                        : "Offers on WhatsApp: off"}
                    </p>
                    <button className={btnGhostCls} type="submit">
                      {card.consentOptIn ? "Opt out" : "Opt in"}
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}

          <section className="mt-8 rounded-2xl border border-neutral-200 bg-white p-5">
            <h2 className="mb-3 font-bold">Your details</h2>
            <form action={customerUpdateName} className="flex gap-2">
              <input type="hidden" name="return_to" value="/my-cards" />
              <input
                className={inputCls}
                name="name"
                defaultValue={customer.name ?? ""}
                placeholder="Your name"
                aria-label="Your name"
                maxLength={80}
              />
              <button className={btnGhostCls} type="submit">
                Save
              </button>
            </form>
            <div className="mt-4 flex flex-wrap gap-4">
              <form action={customerLogout}>
                <input type="hidden" name="return_to" value="/my-cards" />
                <button className="text-sm font-medium text-neutral-600 underline" type="submit">
                  Sign out
                </button>
              </form>
              <form action={customerLogoutEverywhere}>
                <input type="hidden" name="return_to" value="/my-cards" />
                <button className="text-sm font-medium text-red-700 underline" type="submit">
                  Sign out on all devices
                </button>
              </form>
            </div>
          </section>
        </>
      )}
    </main>
  );
}
