import Link from "next/link";
import QRCode from "qrcode";
import { PrintButton } from "@/components/print-button";
import { SetupNotice, Shell } from "@/components/ui";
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
      <Shell title="Shop QR">
        <SetupNotice />
      </Shell>
    );
  const user = await requireUser();
  const businesses = await getMyBusinesses();
  const business = businesses.find((b) => b.id === params.b) ?? businesses[0];
  if (!business)
    return (
      <Shell title="Shop QR" email={user.email}>
        <p className="text-neutral-600">
          Register your business first — the QR appears here after that.
        </p>
      </Shell>
    );
  const url = await shopUrl(business.slug);
  const png = await QRCode.toDataURL(url, { width: 1200, margin: 2 });

  return (
    <Shell title="Shop QR" email={user.email}>
      <div className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
        <Link href={`/owner?b=${business.id}`} className="text-sm font-medium text-amber-800 underline">
          ← Back to dashboard
        </Link>
        <PrintButton />
        <a className="text-sm font-medium text-amber-800 underline" href={png} download={`gqr-${business.slug}.png`}>
          Download PNG
        </a>
      </div>
      <div className="mx-auto max-w-md rounded-3xl border-2 border-neutral-900 bg-white p-8 text-center print:border-0">
        {business.logo_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={business.logo_url}
            alt=""
            className="mx-auto mb-4 h-16 w-16 rounded-2xl object-cover"
          />
        )}
        <h2 className="text-3xl font-bold tracking-tight">{business.name}</h2>
        <p className="mt-1 text-neutral-600">
          Scan for {business.category === "food_drink" ? "menu" : "services"},
          offers &amp; loyalty stamps
        </p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={png}
          alt={`QR code for ${business.name}`}
          className="mx-auto my-6 h-72 w-72"
        />
        <p className="break-all text-sm text-neutral-500">{url}</p>
        <p className="mt-4 text-xs font-semibold tracking-widest text-amber-700 uppercase">
          Powered by GQR
        </p>
        {business.status !== "active" && (
          <p className="mt-3 text-sm text-red-700 print:hidden">
            Shop is {business.status} — this code starts working once approved.
          </p>
        )}
      </div>
    </Shell>
  );
}
