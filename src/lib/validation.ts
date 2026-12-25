import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .optional()
  .transform((v) => (v ? v : undefined))
  .refine((v) => !v || /^https?:\/\/\S+$/.test(v), "Must be a valid URL");

/** Indian mobile -> E.164 (+91...). Accepts 10-digit or +91 prefixed. */
export function toE164India(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`;
  return null;
}

export const businessProfileSchema = z.object({
  name: z.string().trim().min(2, "Business name is required").max(120),
  description: optionalText(1000),
  address: optionalText(300),
  city: optionalText(80),
  state: optionalText(80),
  phone: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? toE164India(v) : undefined))
    .refine((v) => v !== null, "Enter a valid mobile number"),
  google_maps_url: optionalUrl,
  google_review_url: optionalUrl,
  instagram: optionalUrl,
  facebook: optionalUrl,
  website: optionalUrl,
});

export const onboardingSchema = businessProfileSchema.extend({
  category: z.enum(["food_drink", "salon_beauty"]),
  opens_at: z.string().regex(/^\d{2}:\d{2}$/).optional().or(z.literal("")),
  closes_at: z.string().regex(/^\d{2}:\d{2}$/).optional().or(z.literal("")),
  closed_days: z.array(z.coerce.number().int().min(0).max(6)).default([]),
});

export function socialLinks(input: {
  instagram?: string;
  facebook?: string;
  website?: string;
}) {
  const links: Record<string, string> = {};
  if (input.instagram) links.instagram = input.instagram;
  if (input.facebook) links.facebook = input.facebook;
  if (input.website) links.website = input.website;
  return links;
}

/** Basic hours: same open/close every day except ticked closed days. */
export function buildHours(
  opensAt?: string,
  closesAt?: string,
  closedDays: number[] = [],
) {
  if (!opensAt || !closesAt) return [];
  return Array.from({ length: 7 }, (_, day) => ({
    day_of_week: day,
    opens_at: closedDays.includes(day) ? null : opensAt,
    closes_at: closedDays.includes(day) ? null : closesAt,
    is_closed: closedDays.includes(day),
  }));
}

export const credentialsSchema = z.object({
  email: z.string().trim().email("Enter a valid email"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});
