import {
  Notice, SetupNotice, Shell, StatCard, cardCls, tableWrapCls, tdCls,
  thCls,
} from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { isWhatsAppConfigured, whatsappProvider } from "@/lib/whatsapp";

/**
 * Platform messaging usage: queue counts by category/status and per shop.
 * Costs are ESTIMATES from env-configured per-message rates (paise) —
 * actuals come from the MSG91/Meta invoice. OTP sends bypass the queue
 * and are counted from message_logs.
 */
export const dynamic = "force-dynamic";

const RATE_PAISE: Record<string, number> = {
  authentication: Number(process.env.WHATSAPP_RATE_AUTH_PAISE ?? 35),
  utility: Number(process.env.WHATSAPP_RATE_UTILITY_PAISE ?? 35),
  marketing: Number(process.env.WHATSAPP_RATE_MARKETING_PAISE ?? 80),
};

export default async function AdminMessagesPage() {
  if (!isSupabaseConfigured())
    return <Shell title="Messaging" nav={[
          { href: "/admin", label: "Businesses" },
          { href: "/admin/messages", label: "Messages", active: true },
        ]}><SetupNotice /></Shell>;
  const user = await requireAdmin();
  const supabase = await createClient();

  const [{ data: queue }, { count: otpSent }, { data: businesses }] =
    await Promise.all([
      supabase.from("message_queue")
        .select("business_id, category, status, created_at")
        .order("created_at", { ascending: false }).limit(5000),
      supabase.from("message_logs")
        .select("id", { count: "exact", head: true })
        .eq("status", "sent")
        .contains("provider_payload", { category: "authentication" }),
      supabase.from("businesses").select("id, name"),
    ]);
  const nameById = new Map((businesses ?? []).map((b) => [b.id, b.name]));
  const rows = queue ?? [];

  const byCatStatus = new Map<string, number>();
  const byShop = new Map<string, { total: number; sent: number; failed: number; queued: number; estPaise: number }>();
  let estPaise = (otpSent ?? 0) * RATE_PAISE.authentication;
  for (const r of rows) {
    const key = `${r.category} · ${r.status}`;
    byCatStatus.set(key, (byCatStatus.get(key) ?? 0) + 1);
    if (["sent", "delivered"].includes(r.status))
      estPaise += RATE_PAISE[r.category] ?? 0;
    const shopKey = r.business_id ?? "platform";
    const s = byShop.get(shopKey) ?? { total: 0, sent: 0, failed: 0, queued: 0, estPaise: 0 };
    s.total += 1;
    if (["sent", "delivered"].includes(r.status)) {
      s.sent += 1;
      s.estPaise += RATE_PAISE[r.category] ?? 0;
    }
    if (r.status === "failed") s.failed += 1;
    if (["queued", "sending"].includes(r.status)) s.queued += 1;
    byShop.set(shopKey, s);
  }
  const configured = isWhatsAppConfigured();

  return (
    <Shell title="Messaging" email={user.email} nav={[
          { href: "/admin", label: "Businesses" },
          { href: "/admin/messages", label: "Messages", active: true },
        ]}>
      <div className="space-y-5 sm:space-y-6">
        {!configured && (
          <Notice tone="error">
            WhatsApp provider is not configured ({whatsappProvider().configProblem()}).
            Queued messages are held, not sent — see docs/WHATSAPP.md.
          </Notice>
        )}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(
            [
              ["Queued / sending", rows.filter((r) => ["queued", "sending"].includes(r.status)).length],
              ["Sent / delivered", rows.filter((r) => ["sent", "delivered"].includes(r.status)).length],
              ["Failed", rows.filter((r) => r.status === "failed").length],
              ["OTP codes sent", otpSent ?? 0],
            ] as const
          ).map(([label, value]) => (
            <StatCard key={label} label={label} value={value} />
          ))}
        </section>
        <p className={`${cardCls} px-5 py-4 text-sm leading-relaxed text-ink-soft`}>
          Estimated messaging cost:{" "}
          <strong className="text-base font-extrabold text-ink">₹{(estPaise / 100).toFixed(2)}</strong> (estimate only —
          authentication ₹{(RATE_PAISE.authentication / 100).toFixed(2)}/msg,
          utility ₹{(RATE_PAISE.utility / 100).toFixed(2)}/msg, marketing
          ₹{(RATE_PAISE.marketing / 100).toFixed(2)}/msg from env rates;
          actuals come from the provider invoice). Queue figures below cover
          only the latest 5,000 queued messages
          {rows.length >= 5000
            ? " — that cap is hit, so older messages are not counted here"
            : ""}
          ; the OTP count is all-time, and per-shop costs exclude OTPs.
        </p>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-3 text-lg font-bold tracking-tight text-ink">By category and status</h2>
          {byCatStatus.size === 0 ? (
            <p className="rounded-xl border border-dashed border-line bg-cream/50 px-4 py-6 text-center text-sm text-muted">No queued messages yet.</p>
          ) : (
            <ul className="divide-y divide-line-soft text-sm">
              {[...byCatStatus.entries()].sort().map(([k, v]) => (
                <li key={k} className="flex justify-between py-2.5">
                  <span className="capitalize text-ink-soft">{k}</span><strong className="text-ink">{v}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={`${cardCls} p-5 sm:p-6`}>
          <h2 className="mb-3 text-lg font-bold tracking-tight text-ink">By shop</h2>
          {byShop.size === 0 ? (
            <p className="rounded-xl border border-dashed border-line bg-cream/50 px-4 py-6 text-center text-sm text-muted">No shop messaging yet.</p>
          ) : (
            <div className={tableWrapCls}>
              <table className="w-full min-w-[560px] text-left">
                <thead className="border-b border-line-soft bg-cream/60">
                  <tr>
                    <th className={thCls}>Shop</th>
                    <th className={thCls}>Total</th>
                    <th className={thCls}>Sent</th>
                    <th className={thCls}>Queued</th>
                    <th className={thCls}>Failed</th>
                    <th className={thCls}>Est. cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {[...byShop.entries()].map(([id, s]) => (
                    <tr key={id} className="transition hover:bg-cream/50">
                      <td className={`${tdCls} font-bold text-ink`}>
                        {id === "platform" ? "Platform" : nameById.get(id) ?? id}
                      </td>
                      <td className={tdCls}>{s.total}</td>
                      <td className={tdCls}>{s.sent}</td>
                      <td className={tdCls}>{s.queued}</td>
                      <td className={tdCls}>{s.failed}</td>
                      <td className={`${tdCls} font-semibold text-ink`}>₹{(s.estPaise / 100).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </Shell>
  );
}
