import { z } from "zod";

/**
 * Environment validation. Parsed lazily so `next build` works before
 * Supabase credentials exist; helpers throw a clear error when actually used.
 */
const publicEnvSchema = z.object({
  // Normalise to origin: a pasted dashboard/rest URL or trailing slash
  // otherwise breaks Auth with "Invalid path specified in request URL".
  NEXT_PUBLIC_SUPABASE_URL: z
    .string()
    .url()
    .transform((value) => new URL(value).origin),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
});

/** True when Supabase credentials exist; pages show a setup notice otherwise. */
export function isSupabaseConfigured() {
  return publicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  }).success;
}

export function publicEnv() {
  const parsed = publicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
  if (!parsed.success) {
    throw new Error(
      "Missing Supabase env vars. Copy .env.example to .env.local and fill NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY.",
    );
  }
  return parsed.data;
}
