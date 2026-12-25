import { createBrowserClient } from "@supabase/ssr";
import { publicEnv } from "@/lib/env";
import { supabaseCookieOptions } from "./cookies";

/** Browser Supabase client (anon key; RLS is the security boundary). */
export function createClient() {
  const env = publicEnv();
  return createBrowserClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    { cookieOptions: supabaseCookieOptions() },
  );
}
