import Link from "next/link";
import QRCode from "qrcode";
import { PrintButton } from "@/components/print-button";
import { Notice, SetupNotice, Shell, btnGhostCls } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";
import { getMyBusinesses } from "@/lib/owner";
import { shopUrl } from "@/lib/site-url";

/** Printable counter standee for the owner's shop QR. */
export default async function OwnerQrPage({
  searchParams,
}: {
  searchParams: Promise<{ b?: string }>;
}) {
  const params = await searchParams;
  if (!isSupabaseConfigured())
    return (
      <Shell title="Shop QR" nav={[
          { href: "/owner", label: "Overview" },
          { href: "/owner/menu", label: "Menu" },
          { href: "/owner/loyalty", label: "Loyalty" },
          { href: "/owner/customers", label: "Customers" },
          { href: "/owner/qr", label: "QR", active: true },
        ]}>
        <SetupNotice />
      </Shell>
    );
  const user = await requireUser();
  const businesses = await getMyBusinesses();
  const business = businesses.find((b) => b.id === params.b) ?? businesses[0];
  if (!business)
    return (
      <Shell title="Shop QR" email={user.email} nav={[
          { href: "/owner", label: "Overview" },
          { href: "/owner/menu", label: "Menu" },
          { href: "/owner/loyalty", label: "Loyalty" },
          { href: "/owner/customers", label: "Customers" },
          { href: "/owner/qr", label: "QR", active: true },
        ]}>
        <Notice>Register your business first — the QR appears here after that.</Notice>
        <p className="mt-4"><Link className={btnGhostCls} href="/owner">Go to business setup</Link></p>
      </Shell>
    );
  const url = await shopUrl(business.slug);
  const png = await QRCode.toDataURL(url, { width: 1200, margin: 2 });

  return (
    <Shell title="Shop QR" email={user.email} nav={[
          { href: `/owner?b=${business.id}`, label: "Overview" },
          { href: `/owner/menu?b=${business.id}`, label: "Menu" },
          { href: `/owner/loyalty?b=${business.id}`, label: "Loyalty" },
          { href: `/owner/customers?b=${business.id}`, label: "Customers" },
          { href: `/owner/qr?b=${business.id}`, label: "QR", active: true },
        ]}>
      <div className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
        <Link href={`/owner?b=${business.id}`} className={btnGhostCls}>
          ← Back to dashboard
        </Link>
        <PrintButton />
        <a className={btnGhostCls} href={png} download={`gqr-${business.slug}.png`}>
          Download PNG
        </a>
      </div>
      <div className="mx-auto max-w-md rounded-[28px] border border-line bg-card p-8 text-center shadow-lift print:border-0 print:shadow-none sm:p-10">
        {business.logo_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={business.logo_url}
            alt=""
            className="mx-auto mb-4 size-16 rounded-2xl object-cover ring-1 ring-line-soft"
          />
        )}
        <h2 className="text-3xl font-extrabold tracking-tight text-ink">{business.name}</h2>
        <p className="mt-1.5 text-ink-soft">
          Scan for {business.category === "food_drink" ? "menu" : "services"},
          offers &amp; loyalty stamps
        </p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={png}
          alt={`QR code for ${business.name}`}
          className="mx-auto my-6 size-72 max-w-full rounded-2xl bg-card p-2 ring-1 ring-line-soft"
        />
        <p className="break-all rounded-xl bg-cream/70 px-3 py-2 text-sm font-medium text-ink-soft">{url}</p>
        <p className="mt-5 text-xs font-extrabold tracking-[0.18em] text-brand uppercase">
          Powered by GQR
        </p>
        {business.status !== "active" && (
          <p className="mt-4 rounded-xl bg-danger-tint px-3 py-2 text-sm font-medium text-danger print:hidden">
            Shop is {business.status} — this code starts working once approved.
          </p>
        )}
      </div>
    </Shell>
  );
}
