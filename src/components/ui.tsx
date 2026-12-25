import Link from "next/link";
import { logout } from "@/app/actions/auth";

/* GQR design system primitives. Palette/type live in globals.css @theme.
   Deep green = brand/action; stamp amber = loyalty moments only. */

export const inputCls =
  "w-full rounded-xl border border-line bg-card px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/70 shadow-[inset_0_1px_2px_rgb(21_33_27/0.04)] outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10 disabled:opacity-50";
export const labelCls = "block text-[13px] font-semibold tracking-wide text-ink-soft";
export const btnCls =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-card transition hover:bg-brand-deep active:scale-[0.99] disabled:pointer-events-none disabled:opacity-50";
export const btnGhostCls =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-card px-4 py-2 text-sm font-semibold text-ink-soft transition hover:border-brand/40 hover:text-brand disabled:pointer-events-none disabled:opacity-50";
export const cardCls =
  "rounded-2xl border border-line-soft bg-card shadow-card";
export const tableWrapCls =
  "overflow-x-auto rounded-2xl border border-line-soft bg-card shadow-card";
export const thCls =
  "px-4 py-3 text-left text-[11px] font-bold uppercase tracking-[0.08em] text-muted";
export const tdCls = "px-4 py-3.5 text-sm text-ink-soft align-middle";

export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className={`grid size-8 place-items-center rounded-[9px] ${dark ? "bg-white/10" : "bg-brand"}`}>
        <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="#fff" strokeWidth="2.4">
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
          <path d="M14 14h3v3h-3zM20.5 14v.01M14 20.5v.01M20.5 20.5v.01" strokeLinecap="round" />
        </svg>
      </span>
      <span className={`text-lg font-extrabold tracking-tight ${dark ? "text-white" : "text-ink"}`}>GQR</span>
    </span>
  );
}

export type NavItem = { href: string; label: string; active?: boolean };

/** Dashboard shell: top bar + section nav. Visual only. */
export function Shell({
  title,
  email,
  nav,
  children,
}: {
  title: string;
  email?: string | null;
  nav?: NavItem[];
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-line-soft bg-paper/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <Link href="/" aria-label="GQR home"><Logo /></Link>
          {nav && nav.length > 0 && (
            <nav aria-label="Sections" className="order-3 -mb-px flex w-full gap-1 overflow-x-auto sm:order-none sm:w-auto">
              {nav.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={n.active ? "page" : undefined}
                  className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
                    n.active ? "bg-brand text-white" : "text-ink-soft hover:bg-cream hover:text-ink"
                  }`}
                >
                  {n.label}
                </Link>
              ))}
            </nav>
          )}
          <div className="ml-auto flex items-center gap-3">
            {email && <span className="hidden max-w-48 truncate text-sm text-muted md:inline">{email}</span>}
            {email && (
              <form action={logout}>
                <button className={btnGhostCls} type="submit">Log out</button>
              </form>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <h1 className="mb-7 text-[28px] font-extrabold tracking-tight text-ink sm:text-3xl">{title}</h1>
        {children}
      </main>
    </div>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className={labelCls}>{label}</span>
      <span className="mt-1.5 block">{children}</span>
      {hint && <span className="mt-1.5 block text-xs leading-relaxed text-muted">{hint}</span>}
    </label>
  );
}

export function Notice({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "error" | "success" }) {
  const styles = {
    info: "border-line bg-cream/70 text-ink-soft",
    error: "border-danger/25 bg-danger-tint text-danger",
    success: "border-brand/25 bg-brand-tint text-brand-deep",
  }[tone];
  return <div role={tone === "error" ? "alert" : undefined} className={`rounded-2xl border px-4 py-3.5 text-sm leading-relaxed ${styles}`}>{children}</div>;
}

export function SetupNotice() {
  return (
    <Notice>
      Supabase is not configured yet. Create the project, apply migrations
      0001–0007, and fill <code>.env.local</code> (see README) — this page
      will then work with real data. Nothing is faked in the meantime.
    </Notice>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`${cardCls} p-5 sm:p-6 ${className}`}>{children}</section>;
}

export function StatCard({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className={`${cardCls} p-5`}>
      <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-muted">{label}</p>
      <p className="mt-1.5 text-[28px] font-extrabold leading-none tracking-tight text-ink">{value}</p>
      {hint && <p className="mt-2 text-xs text-muted">{hint}</p>}
    </div>
  );
}

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-stamp-tint text-stamp ring-stamp/25",
  active: "bg-brand-tint text-brand-deep ring-brand/25",
  suspended: "bg-danger-tint text-danger ring-danger/25",
  rejected: "bg-cream text-muted ring-line",
  expired: "bg-stamp-tint text-stamp ring-stamp/25",
  cancelled: "bg-cream text-muted ring-line",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold capitalize ring-1 ring-inset ${STATUS_STYLES[status] ?? "bg-cream text-muted ring-line"}`}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {status}
    </span>
  );
}

export function categoryLabel(category: string) {
  return category === "food_drink" ? "Food & drink" : "Salon & beauty";
}

export function formatDate(value?: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
