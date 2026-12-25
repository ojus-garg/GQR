import Link from "next/link";
import { logout } from "@/app/actions/auth";

export const inputCls =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-100";
export const labelCls = "block text-sm font-medium text-neutral-700";
export const btnCls =
  "inline-flex items-center justify-center rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50";
export const btnGhostCls =
  "inline-flex items-center justify-center rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50";

export function Shell({
  title,
  email,
  children,
}: {
  title: string;
  email?: string | null;
  children: React.ReactNode;
}) {
  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/" className="text-sm font-semibold tracking-widest text-amber-700 uppercase">
            GQR
          </Link>
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        </div>
        {email && (
          <form action={logout} className="flex items-center gap-3">
            <span className="hidden text-sm text-neutral-500 sm:inline">{email}</span>
            <button className={btnGhostCls} type="submit">
              Log out
            </button>
          </form>
        )}
      </header>
      {children}
    </main>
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
      <span className="mt-1 block">{children}</span>
      {hint && <span className="mt-1 block text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}

export function Notice({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "error" | "success" }) {
  const styles = {
    info: "border-amber-200 bg-amber-50 text-amber-900",
    error: "border-red-200 bg-red-50 text-red-800",
    success: "border-emerald-200 bg-emerald-50 text-emerald-800",
  }[tone];
  return <div className={`rounded-lg border px-4 py-3 text-sm ${styles}`}>{children}</div>;
}

export function SetupNotice() {
  return (
    <Notice>
      Supabase is not configured yet. Create the project, apply migrations
      0001 + 0002, and fill <code>.env.local</code> (see README) — this page
      will then work with real data. Nothing is faked in the meantime.
    </Notice>
  );
}

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800",
  active: "bg-emerald-100 text-emerald-800",
  suspended: "bg-red-100 text-red-800",
  rejected: "bg-neutral-200 text-neutral-700",
  expired: "bg-orange-100 text-orange-800",
  cancelled: "bg-neutral-200 text-neutral-700",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLES[status] ?? "bg-neutral-100 text-neutral-700"}`}>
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
