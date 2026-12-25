/** WhatsApp provider abstraction. SERVER ONLY.
 *  One central platform number; shops never connect their own accounts.
 *  MSG91 is the first implementation; Meta Cloud API can replace it by
 *  implementing this interface — queue/OTP code never imports a provider
 *  directly. */

export type MessageCategory = "authentication" | "utility" | "marketing";

/** Canonical GQR template keys. Provider template names come from env so
 *  renaming a Meta-approved template never needs a code change. */
export const TEMPLATE_KEYS = [
  "otp_login",
  "stamp_confirmation",
  "reward_unlocked",
  "reward_redeemed",
  "offer_announcement",
  "win_back",
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export const TEMPLATE_CATEGORY: Record<TemplateKey, MessageCategory> = {
  otp_login: "authentication",
  stamp_confirmation: "utility",
  reward_unlocked: "utility",
  reward_redeemed: "utility",
  offer_announcement: "marketing",
  win_back: "marketing",
};

/** Ordered body variables each template expects ({{1}}, {{2}}, ...). */
export const TEMPLATE_VARS: Record<TemplateKey, string[]> = {
  otp_login: ["code"],
  stamp_confirmation: ["business_name", "balance"],
  reward_unlocked: ["business_name", "reward_name", "balance"],
  reward_redeemed: ["business_name", "reward_name", "balance"],
  offer_announcement: ["business_name", "offer_title", "offer_detail"],
  win_back: ["business_name", "customer_name", "balance"],
};

export type SendTemplateInput = {
  toPhoneE164: string;
  templateKey: TemplateKey;
  vars: Record<string, string | number>;
};

export type SendResult =
  | { ok: true; providerMessageId: string | null; raw: unknown }
  | { ok: false; error: string; retryable: boolean; raw?: unknown };

export interface WhatsAppProvider {
  readonly name: string;
  isConfigured(): boolean;
  /** Human-readable reason sends cannot happen, or null when ready. */
  configProblem(): string | null;
  sendTemplate(input: SendTemplateInput): Promise<SendResult>;
}

/** Provider template name for a canonical key, from env, with the key
 *  itself as the default (name your Meta templates after the keys). */
export function providerTemplateName(key: TemplateKey): string {
  const envName = `WHATSAPP_TEMPLATE_${key.toUpperCase()}`;
  return process.env[envName]?.trim() || key;
}

export function isTemplateKey(v: unknown): v is TemplateKey {
  return typeof v === "string" && (TEMPLATE_KEYS as readonly string[]).includes(v);
}

/** Error string if template key unknown or a required var is missing/blank. */
export function templateVarsError(
  key: unknown,
  vars: Record<string, string | number> | null | undefined,
): string | null {
  if (!isTemplateKey(key)) return `Unknown WhatsApp template: ${String(key)}`;
  const missing = TEMPLATE_VARS[key].filter(
    (name) => vars?.[name] === undefined || vars?.[name] === null || String(vars[name]).trim() === "",
  );
  return missing.length ? `Missing template variables for ${key}: ${missing.join(", ")}` : null;
}
