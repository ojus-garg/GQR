import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";

/**
 * Service-role client. SERVER ONLY — never import from a client component.
 * Bypasses RLS, so use it only in audited server actions after their own
 * authorization checks (counter PIN verify is the Stage-5 example).
 * Returns null when the key is not configured so callers can fail honestly
 * with a setup notice instead of crashing or faking success.
 */
export function createServiceClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  return createSupabaseClient(publicEnv().NEXT_PUBLIC_SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
