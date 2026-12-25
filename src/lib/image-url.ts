import { publicEnv } from "@/lib/env";

/**
 * Uploaded photos must live in this business's own storage folder.
 * Base URL trailing slashes are stripped; ".." path segments (raw or
 * percent-encoded) and backslashes are rejected so a crafted URL cannot
 * escape the folder prefix.
 */
export function ownImageUrl(businessId: string, url?: string | null) {
  if (!url) return true;
  if (url.includes("\\")) return false;
  let decoded = url;
  try { decoded = decodeURIComponent(url); } catch { return false; }
  if (decoded.split("/").includes("..")) return false;
  const base = publicEnv().NEXT_PUBLIC_SUPABASE_URL.replace(/\/+$/, "");
  const prefix = `${base}/storage/v1/object/public/business-assets/${businessId}/`;
  return url.startsWith(prefix) && url.length > prefix.length;
}
