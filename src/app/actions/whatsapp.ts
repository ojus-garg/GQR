"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/owner";
import { createServiceClient } from "@/lib/supabase/service";
import { enqueueMessage } from "@/lib/whatsapp/queue";

/** Correct ISO-8601 week key (Thursday rule), e.g. 2026-W52. */
function isoWeekKey(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay() || 7; // Mon=1..Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - day); // Thursday of this week
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

const CAMPAIGN_CAP = 200;

type MemberRow = {
  customer_id: string;
  stamps_balance: number;
  customers: { name: string | null; phone_e164: string } | null;
};

async function enqueueToMembers(opts: {
  businessId: string;
  businessName: string;
  members: MemberRow[];
  templateKey: "win_back" | "offer_announcement";
  vars: (m: MemberRow) => Record<string, string | number>;
  dedupeKey: (m: MemberRow) => string;
}) {
  let queued = 0, skipped = 0;
  for (const m of opts.members) {
    if (!m.customers) { skipped += 1; continue; }
    const result = await enqueueMessage({
      businessId: opts.businessId,
      customerId: m.customer_id,
      toPhoneE164: m.customers.phone_e164,
      templateKey: opts.templateKey,
      vars: opts.vars(m),
      dedupeKey: opts.dedupeKey(m),
    });
    if (result.ok && result.queued) queued += 1;
    else skipped += 1;
  }
  return { queued, skipped };
}

/**
 * Win-back campaign: marketing WhatsApp to customers who opted in to THIS
 * shop, have actually visited before, and have been inactive past the
 * threshold (membership also older than the threshold, so brand-new
 * members are never "won back"). Oldest last-visit first, capped at 200
 * per campaign. Consent re-checked in enqueueMessage and at send time;
 * dedupe caps it to one win-back per customer per shop per ISO week.
 */
export async function sendWinBackCampaign(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { business } = await requireMember(businessId);
  const back = (msg: { error?: string; notice?: string }): never => {
    redirect(`/owner/customers?b=${businessId}&${new URLSearchParams(msg)}`);
  };
  if (business.status !== "active")
    back({ error: "Win-back is available once your shop is active." });
  const service = createServiceClient();
  if (!service) back({ error: "Messaging is not set up on the server yet." });

  const { data: settings } = await service!
    .from("business_settings")
    .select("inactivity_threshold_days")
    .eq("business_id", businessId)
    .maybeSingle();
  const threshold =
    settings?.inactivity_threshold_days ??
    (business.category === "food_drink" ? 30 : 60);
  const cutoff = new Date(Date.now() - threshold * 86_400_000).toISOString();

  const { data: members } = await service!
    .from("customer_business_memberships")
    .select("customer_id, stamps_balance, last_visit_at, customers(name, phone_e164)")
    .eq("business_id", businessId)
    .not("last_visit_at", "is", null)
    .lt("last_visit_at", cutoff)
    .lt("created_at", cutoff)
    .order("last_visit_at", { ascending: true })
    .limit(CAMPAIGN_CAP);
  const { data: biz } = await service!
    .from("businesses").select("name").eq("id", businessId).maybeSingle();

  const weekKey = isoWeekKey();
  const { queued, skipped } = await enqueueToMembers({
    businessId,
    businessName: biz?.name ?? "Your shop",
    members: (members ?? []) as unknown as MemberRow[],
    templateKey: "win_back",
    vars: (m) => ({
      business_name: biz?.name ?? "Your shop",
      customer_name: m.customers?.name ?? "there",
      balance: m.stamps_balance,
    }),
    dedupeKey: (m) => `winback:${businessId}:${m.customer_id}:${weekKey}`,
  });
  revalidatePath("/owner/customers");
  back({
    notice: queued
      ? `Win-back queued for ${queued} opted-in inactive customer${queued === 1 ? "" : "s"} (max ${CAMPAIGN_CAP} per campaign, longest-inactive first; ${skipped} skipped: no consent or already messaged this week).`
      : `No win-back messages queued — inactive customers must first opt in to WhatsApp offers from your shop (max ${CAMPAIGN_CAP} per campaign).`,
  });
}

/**
 * Announce a live offer to opted-in members (marketing). Active business
 * + active, in-window offer only; dedupe per offer per ISO week; capped
 * at 200, longest-since-last-visit first (never-visited last).
 */
export async function announceOffer(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const offerId = String(formData.get("offer_id") ?? "");
  const { business } = await requireMember(businessId);
  const back = (msg: { error?: string; notice?: string }): never => {
    redirect(`/owner/menu?b=${businessId}&${new URLSearchParams(msg)}`);
  };
  if (business.status !== "active")
    back({ error: "Offer announcements are available once your shop is active." });
  const service = createServiceClient();
  if (!service) back({ error: "Messaging is not set up on the server yet." });

  const nowIso = new Date().toISOString();
  const { data: offer } = await service!
    .from("business_offers")
    .select("id, title, description")
    .eq("id", offerId)
    .eq("business_id", businessId)
    .eq("is_active", true)
    .lte("starts_at", nowIso)
    .or(`ends_at.is.null,ends_at.gt.${nowIso}`)
    .maybeSingle();
  if (!offer) back({ error: "That offer is not live, so it cannot be announced." });
  const { data: biz } = await service!
    .from("businesses").select("name").eq("id", businessId).maybeSingle();
  const { data: members } = await service!
    .from("customer_business_memberships")
    .select("customer_id, stamps_balance, last_visit_at, customers(name, phone_e164)")
    .eq("business_id", businessId)
    .order("last_visit_at", { ascending: true, nullsFirst: false })
    .limit(CAMPAIGN_CAP);

  const weekKey = isoWeekKey();
  const { queued, skipped } = await enqueueToMembers({
    businessId,
    businessName: biz?.name ?? "Your shop",
    members: (members ?? []) as unknown as MemberRow[],
    templateKey: "offer_announcement",
    vars: () => ({
      business_name: biz?.name ?? "Your shop",
      offer_title: offer!.title,
      offer_detail: offer!.description ?? offer!.title,
    }),
    dedupeKey: (m) => `offer:${offerId}:${m.customer_id}:${weekKey}`,
  });
  revalidatePath("/owner/menu");
  back({
    notice: queued
      ? `Offer announcement queued for ${queued} opted-in customer${queued === 1 ? "" : "s"} (max ${CAMPAIGN_CAP} per announcement; ${skipped} skipped: no consent or already announced this week).`
      : `No announcements queued — customers must first opt in to WhatsApp offers from your shop (max ${CAMPAIGN_CAP} per announcement).`,
  });
}
