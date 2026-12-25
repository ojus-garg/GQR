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
import { Notice, btnCls, btnGhostCls, cardCls, inputCls } from "@/components/ui";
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
      className="flex flex-wrap gap-2"
      role="img"
      aria-label={`${balance} stamps collected, ${required} for a full card`}
    >
      {Array.from({ length: required }, (_, i) => (
        <span
          key={i}
          aria-hidden
          className={`grid size-9 place-items-center rounded-full text-sm sm:size-10 ${
            i < filled
              ? "bg-brand font-extrabold text-white shadow-card ring-2 ring-stamp-tint"
              : "border-2 border-dashed border-line bg-cream/60 text-muted/50"
          }`}
        >
          {i < filled ? (
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12.5 9.5 18 20 6.5" /></svg>
          ) : (
            <span className="size-1.5 rounded-full bg-current" />
          )}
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
      <p className="text-sm leading-relaxed text-ink-soft">
        Sign in with your mobile number to collect stamps and redeem rewards.
        We verify by WhatsApp OTP — no password, no app.
      </p>
      {otpPhone ? (
        <form action={customerOtpLogin} className="space-y-3">
          <input type="hidden" name="return_to" value={returnTo} />
          <p className="text-sm font-medium text-ink-soft">
            Code sent to …{otpPhone.slice(-4)} on WhatsApp.
          </p>
          <input
            className={`${inputCls} rounded-2xl py-3.5 text-center text-xl font-bold tracking-[0.35em]`}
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
          <button className={`${btnCls} w-full rounded-2xl py-3.5 text-base`} type="submit">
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
            <summary className="cursor-pointer py-1 text-sm font-semibold text-brand underline-offset-4 hover:underline">
              Use a different number
            </summary>
            <form action={customerRequestOtp} className="mt-3 space-y-3">
              <input type="hidden" name="return_to" value={returnTo} />
              <input
                className={`${inputCls} rounded-2xl py-3.5 text-base`}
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
              <p className="text-xs leading-relaxed text-muted">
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
            className={`${inputCls} rounded-2xl py-3.5 text-base`}
            name="phone"
            inputMode="tel"
            autoComplete="tel"
            required
            placeholder="Mobile number"
            aria-label="Mobile number"
          />
          <button className={`${btnCls} w-full rounded-2xl py-3.5 text-base`} type="submit">
            Send WhatsApp OTP
          </button>
        </form>
      )}
      <p className="text-xs leading-relaxed text-muted">
        If WhatsApp sign-in is not live yet, the shop can still add your
        stamps at the counter.
      </p>
      {dev && (
        <form
          action={customerDevLogin}
          className="space-y-3 rounded-2xl border border-dashed border-danger/40 bg-danger-tint p-4"
        >
          <input type="hidden" name="return_to" value={returnTo} />
          <p className="text-xs font-bold text-danger">
            DEV LOGIN (GQR_DEV_CUSTOMER_LOGIN=1) — no OTP. Never in production.
          </p>
          <input
            className={inputCls}
            name="name"
            placeholder="Your name"
            aria-label="Your name"
          />
          <input
            className={`${inputCls} rounded-2xl py-3.5 text-base`}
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
    <p className="inline-flex rounded-full bg-cream px-3 py-1.5 text-[13px] font-medium text-ink-soft">{copy[status]}</p>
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
    <section className={`${cardCls} mt-6 border-stamp/25 p-5 sm:p-6`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold tracking-[0.14em] text-stamp uppercase">Loyalty</p>
          <h2 className="mt-0.5 text-[22px] font-extrabold tracking-tight text-ink">Loyalty stamps</h2>
        </div>
        <Link href="/my-cards" className="rounded-full border border-line bg-card px-3.5 py-1.5 text-sm font-semibold text-brand transition hover:border-brand/40">
          My cards
        </Link>
      </div>
      <div className="mt-4">
        {!data ? (
          <div className="space-y-5">
            <CustomerLoginForm returnTo={returnTo} />
            {rewardsPreview.length > 0 && (
              <div>
                <h3 className="mb-3 text-base font-extrabold tracking-tight text-ink">Rewards you can earn</h3>
                <ul className="space-y-2.5">
                  {rewardsPreview.map((reward) => (
                    <li
                      key={reward.id}
                      className="flex items-center gap-3.5 rounded-2xl border border-line-soft bg-paper/70 p-3.5"
                    >
                      {reward.image_url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={reward.image_url}
                          alt=""
                          loading="lazy"
                          className="size-14 shrink-0 rounded-xl object-cover"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-ink">{reward.name}</p>
                        {reward.description && (
                          <p className="mt-0.5 text-sm leading-relaxed text-muted">{reward.description}</p>
                        )}
                        <p className="mt-1.5 inline-flex rounded-full bg-stamp-tint px-2.5 py-0.5 text-xs font-bold text-stamp">
                          {reward.stamps_cost} stamps
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="mt-2.5 text-xs text-muted">
                  Sign in above to start collecting stamps towards these.
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            {(data.pendingStamp || data.pendingRedemption) && <RefreshPoller />}
            <div className="rounded-2xl bg-cream/60 p-4 sm:p-5">
              <p className="text-sm text-ink-soft">
                {data.customerName ? `${data.customerName} · ` : ""}
                <strong className="text-lg font-extrabold text-ink">{data.balance} stamps</strong>{" "}
                at {businessName}
                {data.totalEarned > data.balance &&
                  ` · ${data.totalEarned} earned all-time`}
              </p>
              <div className="mt-3.5">
                <StampDots balance={data.balance} required={data.stampsRequired} />
              </div>
              <div aria-hidden className="mt-4 h-2 overflow-hidden rounded-full bg-line-soft">
                <div
                  className="h-full rounded-full bg-stamp transition-[width] duration-500"
                  style={{ width: `${Math.min(100, data.stampsRequired > 0 ? (data.balance / data.stampsRequired) * 100 : 0)}%` }}
                />
              </div>
              <p className="mt-2.5 text-[13px] font-medium text-ink-soft">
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
                <button className={`${btnCls} w-full rounded-2xl py-4 text-lg`} type="submit">
                  Get stamp
                </button>
              </form>
            )}
            {statusLine(data.lastStampStatus, "stamp")}

            <div>
              <h3 className="mb-3 text-base font-extrabold tracking-tight text-ink">Rewards</h3>
                {data.rewards.length === 0 && (
                  <p className="text-sm leading-relaxed text-ink-soft">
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
                <ul className="space-y-2.5">
                  {data.rewards.map((reward) => {
                    const affordable = data.balance >= reward.stamps_cost;
                    return (
                      <li
                        key={reward.id}
                        className="flex items-center gap-3.5 rounded-2xl border border-line-soft bg-paper/70 p-3.5"
                      >
                        {reward.image_url && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={reward.image_url}
                            alt=""
                            loading="lazy"
                            className="size-14 shrink-0 rounded-xl object-cover"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-ink">{reward.name}</p>
                          {reward.description && (
                            <p className="mt-0.5 text-sm leading-relaxed text-muted">{reward.description}</p>
                          )}
                          <p className={`mt-1.5 inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${affordable ? "bg-brand-tint text-brand-deep" : "bg-stamp-tint text-stamp"}`}>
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
                            className={`${btnCls} shrink-0 rounded-full px-5 py-2.5`}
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
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-soft bg-paper/70 p-4"
            >
              <input type="hidden" name="return_to" value={returnTo} />
              <input type="hidden" name="business_id" value={businessId} />
              <input
                type="hidden"
                name="opt_in"
                value={data.consentOptIn ? "false" : "true"}
              />
              <p className="max-w-xs text-sm leading-relaxed text-ink-soft">
                {data.consentOptIn
                  ? `${businessName} may WhatsApp you offers.`
                  : `Get offers from ${businessName} on WhatsApp? Optional — stamps work either way.`}
              </p>
              <button className={btnGhostCls} type="submit">
                {data.consentOptIn ? "Opt out" : "Opt in"}
              </button>
            </form>

            <div>
              <h3 className="mb-2 text-base font-extrabold tracking-tight text-ink">History</h3>
                {data.history.length === 0 && (
                  <p className="text-sm text-ink-soft">
                    No stamp history yet — your first approved stamp will
                    show up here.
                  </p>
                )}
                <ul className="divide-y divide-line-soft text-sm">
                  {data.history.map((item) => (
                    <li key={item.id} className="flex justify-between gap-3 py-2.5 text-ink-soft">
                      <span>
                        {item.label}
                        {item.detail && (
                          <span className="text-muted"> · {item.detail}</span>
                        )}
                      </span>
                      <span className="shrink-0 font-medium text-muted">
                        {new Date(item.at).toLocaleDateString("en-IN", {
                          day: "numeric",
                          month: "short",
                        })}
                      </span>
                    </li>
                  ))}
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-line-soft pt-5">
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
                <button className="px-1 py-2 text-sm font-semibold text-muted underline-offset-4 hover:text-danger hover:underline" type="submit">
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
