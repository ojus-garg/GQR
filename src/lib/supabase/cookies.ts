/**
 * Shared Supabase auth cookie options (server, browser, proxy must agree
 * or sessions flip-flop). secure in production; httpOnly stays false
 * because the browser Supabase client reads the session cookie itself —
 * RLS, not cookie secrecy, is the authorization boundary for that token.
 */
export function supabaseCookieOptions() {
  return {
    path: "/",
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    httpOnly: false,
  };
}
