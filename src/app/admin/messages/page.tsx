import Link from "next/link";
import { Notice, SetupNotice, Shell } from "@/components/ui";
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
    return <Shell title="Messaging"><SetupNotice /></Shell>;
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
    <Shell title="Messaging" email={user.email}>
      <div className="space-y-6">
        <p className="text-sm text-neutral-500">
          <Link className="underline" href="/admin">← Platform admin</Link>
        </p>
        {!configured && (
          <Notice tone="error">
            WhatsApp provider is not configured ({whatsappProvider().configProblem()}).
            Queued messages are held, not sent — see docs/WHATSAPP.md.
          </Notice>
        )}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Queued / sending", rows.filter((r) => ["queued", "sending"].includes(r.status)).length],
            ["Sent / delivered", rows.filter((r) => ["sent", "delivered"].includes(r.status)).length],
            ["Failed", rows.filter((r) => r.status === "failed").length],
            ["OTP codes sent", otpSent ?? 0],
          ].map(([label, value]) => (
            <div key={label} className="rounded-2xl border border-neutral-200 bg-white p-4">
              <p className="text-2xl font-bold">{value}</p>
              <p className="text-xs text-neutral-500">{label}</p>
            </div>
          ))}
        </section>
        <p className="text-sm text-neutral-600">
          Estimated messaging cost:{" "}
          <strong>₹{(estPaise / 100).toFixed(2)}</strong> (estimate only —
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

        <section className="rounded-2xl border border-neutral-200 bg-white p-5">
          <h2 className="mb-3 font-bold">By category and status</h2>
          {byCatStatus.size === 0 ? (
            <p className="text-sm text-neutral-500">No queued messages yet.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {[...byCatStatus.entries()].sort().map(([k, v]) => (
                <li key={k} className="flex justify-between border-b border-neutral-100 py-1">
                  <span className="capitalize">{k}</span><strong>{v}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-neutral-200 bg-white p-5">
          <h2 className="mb-3 font-bold">By shop</h2>
          {byShop.size === 0 ? (
            <p className="text-sm text-neutral-500">No shop messaging yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="border-b border-neutral-200 text-neutral-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Shop</th>
                    <th className="px-3 py-2 font-medium">Total</th>
                    <th className="px-3 py-2 font-medium">Sent</th>
                    <th className="px-3 py-2 font-medium">Queued</th>
                    <th className="px-3 py-2 font-medium">Failed</th>
                    <th className="px-3 py-2 font-medium">Est. cost</th>
                  </tr>
                </thead>
                <tbody>
                  {[...byShop.entries()].map(([id, s]) => (
                    <tr key={id} className="border-b border-neutral-100">
                      <td className="px-3 py-2 font-medium">
                        {id === "platform" ? "Platform" : nameById.get(id) ?? id}
                      </td>
                      <td className="px-3 py-2">{s.total}</td>
                      <td className="px-3 py-2">{s.sent}</td>
                      <td className="px-3 py-2">{s.queued}</td>
                      <td className="px-3 py-2">{s.failed}</td>
                      <td className="px-3 py-2">₹{(s.estPaise / 100).toFixed(2)}</td>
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
