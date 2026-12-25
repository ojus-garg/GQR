import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { publicEnv } from "@/lib/env";
import { supabaseCookieOptions } from "./cookies";

/**
 * Server Supabase client bound to the request's auth cookies.
 * Uses the anon key, so RLS still applies to every query.
 * The service-role key must only be used in audited server actions
 * (counter/customer custom-auth flows) and never sent to the browser.
 */
export async function createClient() {
  const env = publicEnv();
  const cookieStore = await cookies();
  return createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookieOptions: supabaseCookieOptions(),
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet) => {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Called from a Server Component; middleware refresh handles it.
          }
        },
      },
    },
  );
}
