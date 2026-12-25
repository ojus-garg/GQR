import Link from "next/link";
import { cookies } from "next/headers";
import {
  customerDevLogin,
  customerLogout,
  customerOtpLogin,
  customerRequestOtp,
  customerRequestRedemption,
  customerRequestStamp,
  customerSetConsent,
  customerUpdateName,
} from "@/app/actions/customer";
import { RefreshPoller } from "@/components/refresh-poller";
import { Notice, btnCls, btnGhostCls, inputCls } from "@/components/ui";
import { isDevCustomerLoginEnabled } from "@/lib/customer-auth";

/** Shared customer loyalty UI (server-rendered; writes are server actions). */

export type LoyaltyReward = {
  id: string;
  name: string;
  description: string | null;
  image_url: string | null;
  stamps_cost: number;
};

export type LoyaltyHistoryItem = {
  id: string;
  label: string;
  detail: string;
  at: string;
};

export type CustomerLoyaltyData = {
  customerName: string | null;
  balance: number;
  totalEarned: number;
  stampsRequired: number;
  rewards: LoyaltyReward[];
  consentOptIn: boolean;
  pendingStamp: { expiresAt: string } | null;
  pendingRedemption: { rewardName: string; expiresAt: string } | null;
  lastStampStatus: string | null;
  lastRedemptionStatus: string | null;
  history: LoyaltyHistoryItem[];
};

export function StampDots({
  balance,
  required,
}: {
  balance: number;
  required: number;
}) {
  const filled = Math.min(balance, required);
  return (
    <div
      className="flex flex-wrap gap-1.5"
      aria-label={`${balance} stamps collected, ${required} for a full card`}
    >
      {Array.from({ length: required }, (_, i) => (
        <span
          key={i}
          className={`flex h-8 w-8 items-center justify-center rounded-full border text-sm ${
            i < filled
              ? "border-amber-600 bg-amber-500 font-bold text-white"
              : "border-dashed border-neutral-300 text-neutral-300"
          }`}
        >
          {i < filled ? "★" : "☆"}
        </span>
      ))}
    </div>
  );
}

export async function CustomerLoginForm({ returnTo }: { returnTo: string }) {
  const dev = isDevCustomerLoginEnabled();
  const otpPhone = (await cookies()).get("gqr_otp_phone")?.value;
  return (
    <div className="space-y-4">
      <p className="text-sm text-neutral-600">
        Sign in with your mobile number to collect stamps and redeem rewards.
        We verify by WhatsApp OTP — no password, no app.
      </p>
      {otpPhone ? (
        <form action={customerOtpLogin} className="space-y-3">
          <input type="hidden" name="return_to" value={returnTo} />
          <p className="text-sm text-neutral-600">
            Code sent to …{otpPhone.slice(-4)} on WhatsApp.
          </p>
          <input
            className={inputCls}
            name="otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
            placeholder="6-digit code"
            aria-label="WhatsApp OTP code"
          />
          <input
            className={inputCls}
            name="name"
            placeholder="Your name (optional)"
            aria-label="Your name"
          />
          <button className={`${btnCls} w-full py-3`} type="submit">
            Verify and sign in
          </button>
        </form>
      ) : null}
      {otpPhone && (
        <div className="space-y-3">
          <form action={customerRequestOtp}>
            <input type="hidden" name="return_to" value={returnTo} />
            <input type="hidden" name="phone" value={otpPhone} />
            <button className={`${btnGhostCls} w-full`} type="submit">
              Resend code
            </button>
          </form>
          <details>
            <summary className="cursor-pointer text-sm font-medium text-amber-800 underline">
              Use a different number
            </summary>
            <form action={customerRequestOtp} className="mt-3 space-y-3">
              <input type="hidden" name="return_to" value={returnTo} />
              <input
                className={inputCls}
                name="phone"
                inputMode="tel"
                autoComplete="tel"
                required
                placeholder="Mobile number"
                aria-label="Mobile number"
              />
              <button className={`${btnGhostCls} w-full`} type="submit">
                Send code to this number
              </button>
              <p className="text-xs text-neutral-500">
                This replaces the pending number. The old code stops being
                usable once the new one is sent, and expires on its own
                within 5 minutes either way.
              </p>
            </form>
          </details>
        </div>
      )}
      {!otpPhone && (
        <form action={customerRequestOtp} className="space-y-3">
          <input type="hidden" name="return_to" value={returnTo} />
          <input
            className={inputCls}
            name="phone"
            inputMode="tel"
            autoComplete="tel"
            required
            placeholder="Mobile number"
            aria-label="Mobile number"
          />
          <button className={`${btnCls} w-full py-3`} type="submit">
            Send WhatsApp OTP
          </button>
        </form>
      )}
      <p className="text-xs text-neutral-500">
        If WhatsApp sign-in is not live yet, the shop can still add your
        stamps at the counter.
      </p>
      {dev && (
        <form
          action={customerDevLogin}
          className="space-y-3 rounded-xl border border-dashed border-red-300 bg-red-50 p-3"
        >
          <input type="hidden" name="return_to" value={returnTo} />
          <p className="text-xs font-bold text-red-800">
            DEV LOGIN (GQR_DEV_CUSTOMER_LOGIN=1) — no OTP. Never in production.
          </p>
          <input
            className={inputCls}
            name="name"
            placeholder="Your name"
            aria-label="Your name"
          />
          <input
            className={inputCls}
            name="phone"
            inputMode="tel"
            required
            placeholder="Mobile number"
            aria-label="Mobile number (dev)"
          />
          <button className={`${btnCls} w-full`} type="submit">
            Dev sign in
          </button>
        </form>
      )}
    </div>
  );
}

function statusLine(status: string | null, kind: string) {
  if (!status || status === "pending") return null;
  const copy: Record<string, string> = {
    approved: kind === "stamp" ? "Last stamp: approved ✓" : "Last reward: redeemed ✓",
    rejected: `Last ${kind} request was declined at the counter.`,
    expired: `Last ${kind} request expired — request again at the counter.`,
    cancelled: `Last ${kind} request was cancelled.`,
  };
  return copy[status] ? (
    <p className="text-sm text-neutral-600">{copy[status]}</p>
  ) : null;
}

export function CustomerLoyaltySection({
  businessId,
  businessName,
  returnTo,
  data,
  rewardsPreview = [],
}: {
  businessId: string;
  businessName: string;
  returnTo: string;
  data: CustomerLoyaltyData | null; // null = not signed in
  rewardsPreview?: LoyaltyReward[]; // shown to signed-out visitors
}) {
  return (
    <section className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-bold">Loyalty stamps</h2>
        <Link href="/my-cards" className="text-sm font-medium text-amber-800 underline">
          My cards
        </Link>
      </div>
      <div className="mt-3">
        {!data ? (
          <div className="space-y-5">
            <CustomerLoginForm returnTo={returnTo} />
            {rewardsPreview.length > 0 && (
              <div>
                <h3 className="mb-2 font-bold">Rewards you can earn</h3>
                <ul className="space-y-2">
                  {rewardsPreview.map((reward) => (
                    <li
                      key={reward.id}
                      className="flex items-center gap-3 rounded-xl border border-neutral-200 bg-white p-3"
                    >
                      {reward.image_url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={reward.image_url}
                          alt=""
                          loading="lazy"
                          className="h-12 w-12 rounded-lg object-cover"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{reward.name}</p>
                        {reward.description && (
                          <p className="text-sm text-neutral-500">{reward.description}</p>
                        )}
                        <p className="text-sm text-amber-800">
                          {reward.stamps_cost} stamps
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-neutral-500">
                  Sign in above to start collecting stamps towards these.
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            {(data.pendingStamp || data.pendingRedemption) && <RefreshPoller />}
            <div>
              <p className="text-sm text-neutral-600">
                {data.customerName ? `${data.customerName} · ` : ""}
                <strong className="text-neutral-900">{data.balance} stamps</strong>{" "}
                at {businessName}
                {data.totalEarned > data.balance &&
                  ` · ${data.totalEarned} earned all-time`}
              </p>
              <div className="mt-3">
                <StampDots balance={data.balance} required={data.stampsRequired} />
              </div>
              <p className="mt-2 text-xs text-neutral-500">
                {data.balance >= data.stampsRequired
                  ? data.rewards.some((r) => data.balance >= r.stamps_cost)
                    ? `Full card of ${data.stampsRequired} — you have enough stamps for at least one reward below.`
                    : `Full card of ${data.stampsRequired}. Rewards can cost more than a full card, so check each reward's stamp cost below.`
                  : `${data.stampsRequired - data.balance} more for a full card of ${data.stampsRequired}.`}
              </p>
            </div>

            {data.pendingStamp ? (
              <Notice>
                Stamp requested — waiting for counter approval. This page
                updates on its own; the request expires in a few minutes.
              </Notice>
            ) : (
              <form action={customerRequestStamp}>
                <input type="hidden" name="return_to" value={returnTo} />
                <input type="hidden" name="business_id" value={businessId} />
                <button className={`${btnCls} w-full py-3 text-base`} type="submit">
                  Get stamp
                </button>
              </form>
            )}
            {statusLine(data.lastStampStatus, "stamp")}

            <div>
              <h3 className="mb-2 font-bold">Rewards</h3>
                {data.rewards.length === 0 && (
                  <p className="text-sm text-neutral-600">
                    No rewards are available yet — your stamps still collect
                    and will count when the shop adds one.
                  </p>
                )}
                {data.pendingRedemption && (
                  <div className="mb-3">
                    <Notice>
                      “{data.pendingRedemption.rewardName}” requested — waiting
                      for counter approval.
                    </Notice>
                  </div>
                )}
                <ul className="space-y-2">
                  {data.rewards.map((reward) => {
                    const affordable = data.balance >= reward.stamps_cost;
                    return (
                      <li
                        key={reward.id}
                        className="flex items-center gap-3 rounded-xl border border-neutral-200 bg-white p-3"
                      >
                        {reward.image_url && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={reward.image_url}
                            alt=""
                            loading="lazy"
                            className="h-12 w-12 rounded-lg object-cover"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{reward.name}</p>
                          {reward.description && (
                            <p className="text-sm text-neutral-500">{reward.description}</p>
                          )}
                          <p className="text-sm text-amber-800">
                            {reward.stamps_cost} stamps
                            {!affordable &&
                              ` · ${reward.stamps_cost - data.balance} to go`}
                          </p>
                        </div>
                        <form action={customerRequestRedemption}>
                          <input type="hidden" name="return_to" value={returnTo} />
                          <input type="hidden" name="business_id" value={businessId} />
                          <input type="hidden" name="reward_id" value={reward.id} />
                          <button
                            className={btnCls}
                            type="submit"
                            disabled={!affordable || Boolean(data.pendingRedemption)}
                          >
                            Redeem
                          </button>
                        </form>
                      </li>
                    );
                  })}
                </ul>
              {statusLine(data.lastRedemptionStatus, "reward")}
            </div>

            <form
              action={customerSetConsent}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white p-3"
            >
              <input type="hidden" name="return_to" value={returnTo} />
              <input type="hidden" name="business_id" value={businessId} />
              <input
                type="hidden"
                name="opt_in"
                value={data.consentOptIn ? "false" : "true"}
              />
              <p className="max-w-xs text-sm text-neutral-600">
                {data.consentOptIn
                  ? `${businessName} may WhatsApp you offers.`
                  : `Get offers from ${businessName} on WhatsApp? Optional — stamps work either way.`}
              </p>
              <button className={btnGhostCls} type="submit">
                {data.consentOptIn ? "Opt out" : "Opt in"}
              </button>
            </form>

            <div>
              <h3 className="mb-2 font-bold">History</h3>
                {data.history.length === 0 && (
                  <p className="text-sm text-neutral-600">
                    No stamp history yet — your first approved stamp will
                    show up here.
                  </p>
                )}
                <ul className="divide-y divide-neutral-200/70 text-sm">
                  {data.history.map((item) => (
                    <li key={item.id} className="flex justify-between gap-3 py-2">
                      <span>
                        {item.label}
                        {item.detail && (
                          <span className="text-neutral-500"> · {item.detail}</span>
                        )}
                      </span>
                      <span className="shrink-0 text-neutral-500">
                        {new Date(item.at).toLocaleDateString("en-IN", {
                          day: "numeric",
                          month: "short",
                        })}
                      </span>
                    </li>
                  ))}
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-amber-200/70 pt-4">
              <form action={customerUpdateName} className="flex flex-1 gap-2">
                <input type="hidden" name="return_to" value={returnTo} />
                <input
                  className={inputCls}
                  name="name"
                  defaultValue={data.customerName ?? ""}
                  placeholder="Your name"
                  aria-label="Your name"
                  maxLength={80}
                />
                <button className={btnGhostCls} type="submit">
                  Save
                </button>
              </form>
              <form action={customerLogout}>
                <input type="hidden" name="return_to" value={returnTo} />
                <button className="text-sm font-medium text-neutral-600 underline" type="submit">
                  Sign out
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
