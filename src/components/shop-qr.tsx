import Link from "next/link";
import QRCode from "qrcode";
import { btnCls, btnGhostCls } from "@/components/ui";
import { shopUrl } from "@/lib/site-url";

/**
 * Owner QR tools: preview + PNG/SVG download + printable standee link.
 * Generated server-side from the public shop URL (NEXT_PUBLIC_SITE_URL in
 * production so printed codes point at the real domain).
 */
export async function ShopQrSection({
  businessId,
  businessName,
  slug,
  status,
  category,
}: {
  businessId: string;
  businessName: string;
  slug: string;
  status: string;
  category?: string;
}) {
  const noun = category === "salon_beauty" ? "services" : "menu";
  const url = await shopUrl(slug);
  const [png, svg] = await Promise.all([
    QRCode.toDataURL(url, { width: 1024, margin: 2 }),
    QRCode.toString(url, { type: "svg", margin: 2 }),
  ]);
  const svgHref = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-5">
      <h2 className="mb-1 font-bold">Shop QR code</h2>
      <p className="mb-4 text-sm text-neutral-500">
        Customers scan this to open your page, see the{" "}
        {status === "active" ? noun : "page once approved"} and collect
        loyalty stamps. Print it for the counter.
        {status !== "active" &&
          " Your shop is not live yet — the code starts working on approval."}
      </p>
      <div className="flex flex-wrap items-start gap-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={png}
          alt={`QR code for ${businessName}`}
          className="h-44 w-44 rounded-xl border border-neutral-200"
        />
        <div className="min-w-56 flex-1 space-y-3">
          <p className="break-all text-sm text-neutral-600">{url}</p>
          <div className="flex flex-wrap gap-2">
            <a className={btnCls} href={png} download={`gqr-${slug}.png`}>
              Download PNG
            </a>
            <a className={btnGhostCls} href={svgHref} download={`gqr-${slug}.svg`}>
              Download SVG
            </a>
            <Link className={btnGhostCls} href={`/owner/qr?b=${businessId}`}>
              Printable standee
            </Link>
          </div>
          <p className="text-xs text-neutral-500">
            PNG suits WhatsApp/printing at home; SVG stays sharp at any size
            for a print shop.
          </p>
        </div>
      </div>
    </section>
  );
}
