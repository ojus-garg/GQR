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

/**
 * Indian mobile -> E.164 (+91...). ONLY Indian 10-digit mobiles starting
 * 6-9, optionally prefixed with 91 / +91. Foreign numbers, landlines and
 * short codes are rejected. Callers: OTP login, owner add-customer,
 * business profile phone, dev login — all Indian-mobile contexts, so a
 * business landline can no longer be saved as the profile phone.
 */
export function toE164India(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s\-()]/g, "");
  const m = /^(?:\+91|91)?([6-9]\d{9})$/.exec(cleaned);
  return m ? `+91${m[1]}` : null;
}

/** IST (UTC+05:30) day boundaries for a YYYY-MM-DD date input. */
export function istDayStart(date: string): string {
  return /T/.test(date) ? new Date(date).toISOString() : `${date}T00:00:00+05:30`;
}
export function istDayEnd(date: string): string {
  return /T/.test(date) ? new Date(date).toISOString() : `${date}T23:59:59+05:30`;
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

const hoursFields = {
  opens_at: z.string().regex(/^\d{2}:\d{2}$/, "Enter opening time as HH:MM").optional().or(z.literal("")),
  closes_at: z.string().regex(/^\d{2}:\d{2}$/, "Enter closing time as HH:MM").optional().or(z.literal("")),
  closed_days: z.array(z.coerce.number().int().min(0).max(6)).default([]),
};
const bothOrNeitherHours = (d: { opens_at?: string; closes_at?: string }) =>
  Boolean(d.opens_at) === Boolean(d.closes_at);
const hoursRefine = {
  message: "Enter both opening and closing times, or leave both blank",
  path: ["closes_at"],
};

export const onboardingSchema = businessProfileSchema
  .extend({ category: z.enum(["food_drink", "salon_beauty"]), ...hoursFields })
  .refine(bothOrNeitherHours, hoursRefine);

/** Owner hours edit (same both-or-neither rule as onboarding). */
export const businessHoursSchema = z.object(hoursFields).refine(bothOrNeitherHours, hoursRefine);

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

/** Rupees typed by owner -> paise stored. Accepts "149", "149.50". */
export const priceToPaise = z
  .string()
  .trim()
  .regex(/^\d{1,7}(\.\d{1,2})?$/, "Enter a price like 149 or 149.50")
  .transform((v) => Math.round(parseFloat(v) * 100));

export const menuCategorySchema = z.object({
  name: z.string().trim().min(1, "Category name is required").max(80),
});

export const menuItemSchema = z.object({
  name: z.string().trim().min(1, "Item name is required").max(120),
  description: optionalText(500),
  price: priceToPaise,
  category_id: z.string().uuid().optional().or(z.literal("")),
  image_url: optionalUrl,
  is_veg: z.enum(["veg", "non_veg", ""]).optional().default(""),
  is_bestseller: z.coerce.boolean().optional().default(false),
  is_sold_out: z.coerce.boolean().optional().default(false),
});

const optionalDate = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined))
  .refine((v) => {
    if (!v) return true;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (m) {
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
      return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
    }
    return !Number.isNaN(Date.parse(v));
  }, "Enter a valid date");

export const offerSchema = z
  .object({
    title: z.string().trim().min(1, "Offer title is required").max(120),
    description: optionalText(500),
    image_url: optionalUrl,
    starts_at: optionalDate,
    ends_at: optionalDate,
    is_active: z.coerce.boolean().optional().default(false),
  })
  .refine(
    // Same-day offers are valid: end date is expanded to 23:59:59 IST.
    (d) => !d.starts_at || !d.ends_at || d.ends_at >= d.starts_at,
    { message: "End date must be on or after start date", path: ["ends_at"] },
  );

/** Counter PIN: 4-8 digits (enforced again in the set_counter_pin RPC). */
export const counterPinSchema = z
  .object({
    pin: z.string().regex(/^\d{4,8}$/, "PIN must be 4 to 8 digits"),
    confirm_pin: z.string(),
  })
  .refine((d) => d.pin === d.confirm_pin, {
    message: "PINs do not match",
    path: ["confirm_pin"],
  });

export const loyaltySettingsSchema = z.object({
  stamps_required: z.coerce.number().int().min(1).max(100),
  program_active: z.coerce.boolean().optional().default(false),
  loyalty_enabled: z.coerce.boolean().optional().default(false),
  max_stamps_per_day: z.coerce.number().int().min(1).max(10),
  min_stamp_gap_minutes: z.coerce.number().int().min(0).max(1440),
  inactivity_threshold_days: z.coerce.number().int().min(1).max(365),
});

export const rewardSchema = z.object({
  name: z.string().trim().min(1, "Reward name is required").max(120),
  description: optionalText(500),
  image_url: optionalUrl,
  stamps_cost: z.coerce.number().int().min(1).max(1000),
  validity_days: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? Number(v) : undefined))
    .refine((v) => v === undefined || (Number.isInteger(v) && v >= 1 && v <= 3650),
      "Validity must be a whole number of days"),
  is_active: z.coerce.boolean().optional().default(false),
});
