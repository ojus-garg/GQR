import { headers } from "next/headers";

/**
 * Absolute site origin for QR codes / public links. NEXT_PUBLIC_SITE_URL
 * wins (set it in production so printed QRs never point at a preview or
 * localhost origin); otherwise fall back to the request origin.
 */
export async function getSiteUrl(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto =
    h.get("x-forwarded-proto") ??
    (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function shopUrl(slug: string): Promise<string> {
  return `${await getSiteUrl()}/shop/${slug}`;
}
