import type {
  CustomerLoyaltyData,
  LoyaltyHistoryItem,
} from "@/components/customer-loyalty";
import {
  createCustomerClient,
  getCustomerSession,
} from "@/lib/customer-auth";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

/**
 * Customer loyalty reads. Program/rewards are public; everything personal
 * is read AS the customer (their JWT), so RLS self-policies (migration
 * 0006) decide what comes back — a revoked session simply reads nothing
 * personal and the UI falls back to the sign-in state.
 */

const TX_LABELS: Record<string, string> = {
  stamp_earned: "Stamp earned",
  stamp_redeemed: "Reward redeemed",
  stamp_adjusted: "Stamp adjustment",
  stamp_expired: "Stamps expired",
};

function effectiveStatus(status: string, expiresAt: string) {
  return status === "pending" && new Date(expiresAt).getTime() <= Date.now()
    ? "expired"
    : status;
}

export async function loadCustomerLoyalty(
  businessId: string,
): Promise<{ loyaltyEnabled: boolean; data: CustomerLoyaltyData | null }> {
  if (!isSupabaseConfigured()) return { loyaltyEnabled: false, data: null };
  const supabase = await createClient();
  const [{ data: settings }, { data: program }, { data: rewards }] =
    await Promise.all([
      supabase
        .from("business_settings")
        .select("loyalty_enabled")
        .eq("business_id", businessId)
        .maybeSingle(),
      supabase
        .from("loyalty_programs")
        .select("stamps_required, is_active")
        .eq("business_id", businessId)
        .maybeSingle(),
      supabase
        .from("loyalty_rewards")
        .select("id, name, description, image_url, stamps_cost")
        .eq("business_id", businessId)
        .eq("is_active", true)
        .is("deleted_at", null)
        .order("stamps_cost"),
    ]);
  const loyaltyEnabled =
    (settings?.loyalty_enabled ?? true) && Boolean(program?.is_active);
  if (!loyaltyEnabled) return { loyaltyEnabled: false, data: null };

  const session = await getCustomerSession();
  if (!session) return { loyaltyEnabled: true, data: null };
  const mine = createCustomerClient(session.token);
  const [
    { data: customer },
    { data: membership },
    { data: consent },
    { data: stampRequests },
    { data: redemptions },
    { data: transactions },
  ] = await Promise.all([
    mine.from("customers").select("name").eq("id", session.customerId).maybeSingle(),
    mine
      .from("customer_business_memberships")
      .select("stamps_balance, total_stamps_earned")
      .eq("business_id", businessId)
      .eq("customer_id", session.customerId)
      .maybeSingle(),
    mine
      .from("customer_consents")
      .select("marketing_opt_in")
      .eq("business_id", businessId)
      .eq("customer_id", session.customerId)
      .maybeSingle(),
    mine
      .from("stamp_requests")
      .select("id, status, expires_at, requested_at")
      .eq("business_id", businessId)
      .eq("customer_id", session.customerId)
      .order("requested_at", { ascending: false })
      .limit(5),
    mine
      .from("reward_redemptions")
      .select("id, status, expires_at, requested_at, reward_id")
      .eq("business_id", businessId)
      .eq("customer_id", session.customerId)
      .order("requested_at", { ascending: false })
      .limit(5),
    mine
      .from("loyalty_transactions")
      .select("id, type, quantity, note, created_at")
      .eq("business_id", businessId)
      .eq("customer_id", session.customerId)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);
  // Revoked/unknown session: personal reads come back empty. Treat as
  // signed out rather than showing a phantom zero card.
  if (!customer) return { loyaltyEnabled: true, data: null };

  const rewardName = new Map((rewards ?? []).map((r) => [r.id, r.name]));
  // A reward deactivated after the request drops out of the public list;
  // the customer-member read policy (0006) still lets them see its name.
  const missingRewardIds = (redemptions ?? [])
    .map((r) => r.reward_id)
    .filter((id) => !rewardName.has(id));
  if (missingRewardIds.length) {
    const { data: extraRewards } = await mine
      .from("loyalty_rewards")
      .select("id, name")
      .in("id", missingRewardIds);
    for (const r of extraRewards ?? []) rewardName.set(r.id, r.name);
  }
  const latestStamp = stampRequests?.[0];
  const latestRedemption = redemptions?.[0];
  const stampStatus = latestStamp
    ? effectiveStatus(latestStamp.status, latestStamp.expires_at)
    : null;
  const redemptionStatus = latestRedemption
    ? effectiveStatus(latestRedemption.status, latestRedemption.expires_at)
    : null;

  const history: LoyaltyHistoryItem[] = (transactions ?? []).map((tx) => ({
    id: tx.id,
    label: TX_LABELS[tx.type] ?? tx.type,
    detail: `${tx.quantity > 0 ? "+" : ""}${tx.quantity}${tx.note ? ` · ${tx.note}` : ""}`,
    at: tx.created_at,
  }));

  return {
    loyaltyEnabled: true,
    data: {
      customerName: customer.name,
      balance: membership?.stamps_balance ?? 0,
      totalEarned: membership?.total_stamps_earned ?? 0,
      stampsRequired: program?.stamps_required ?? 10,
      rewards: rewards ?? [],
      consentOptIn: consent?.marketing_opt_in ?? false,
      pendingStamp:
        stampStatus === "pending" && latestStamp
          ? { expiresAt: latestStamp.expires_at }
          : null,
      pendingRedemption:
        redemptionStatus === "pending" && latestRedemption
          ? {
              rewardName: rewardName.get(latestRedemption.reward_id) ?? "Reward",
              expiresAt: latestRedemption.expires_at,
            }
          : null,
      lastStampStatus: stampStatus,
      lastRedemptionStatus: redemptionStatus,
      history,
    },
  };
}
