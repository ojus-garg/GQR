"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/owner";
import { createServiceClient } from "@/lib/supabase/service";
import { enqueueMessage } from "@/lib/whatsapp/queue";

/**
 * Win-back campaign: enqueue a marketing WhatsApp to inactive customers
 * who opted in to THIS shop. Consent is enforced again inside
 * enqueueMessage and at send time. Dedupe key caps it to one win-back
 * per customer per shop per ISO week, however often the button is hit.
 */
export async function sendWinBackCampaign(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { business } = await requireMember(businessId);
  const back = (msg: { error?: string; notice?: string }): never => {
    redirect(`/owner/customers?b=${businessId}&${new URLSearchParams(msg)}`);
  };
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
    .or(`last_visit_at.is.null,last_visit_at.lt.${cutoff}`)
    .limit(200);
  const { data: biz } = await service!
    .from("businesses").select("name").eq("id", businessId).maybeSingle();

  const now = new Date();
  const weekKey = `${now.getUTCFullYear()}-W${Math.ceil(
    ((now.getTime() - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7,
  )}`;
  let queued = 0, skipped = 0;
  for (const m of members ?? []) {
    const customer = m.customers as unknown as
      { name: string | null; phone_e164: string } | null;
    if (!customer) { skipped += 1; continue; }
    const result = await enqueueMessage({
      businessId,
      customerId: m.customer_id,
      toPhoneE164: customer.phone_e164,
      templateKey: "win_back",
      vars: {
        business_name: biz?.name ?? "Your shop",
        customer_name: customer.name ?? "there",
        balance: m.stamps_balance,
      },
      dedupeKey: `winback:${businessId}:${m.customer_id}:${weekKey}`,
    });
    if (result.ok && result.queued) queued += 1;
    else skipped += 1;
  }
  revalidatePath("/owner/customers");
  back({
    notice: queued
      ? `Win-back queued for ${queued} opted-in inactive customer${queued === 1 ? "" : "s"} (${skipped} skipped: no consent or already messaged this week).`
      : "No win-back messages queued — inactive customers must first opt in to WhatsApp offers from your shop.",
  });
}
