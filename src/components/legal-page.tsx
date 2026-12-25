import Link from "next/link";
import { Logo } from "@/components/ui";
import { LEGAL } from "@/lib/legal";

/** Shared shell for /privacy, /terms, /refund. Visual only. */
export function LegalPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-line-soft bg-paper/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/" aria-label="GQR home">
            <Logo />
          </Link>
          <nav aria-label="Legal" className="flex gap-4 text-sm font-semibold text-ink-soft">
            <Link href="/privacy" className="transition hover:text-brand">Privacy</Link>
            <Link href="/terms" className="transition hover:text-brand">Terms</Link>
            <Link href="/refund" className="transition hover:text-brand">Refunds</Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <h1 className="text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">{title}</h1>
        <p className="mt-3 text-sm text-muted">Last updated: {LEGAL.lastUpdated}</p>

        {LEGAL.isDraft && (
          <p className="mt-6 rounded-2xl border border-amber-600/30 bg-amber-50 px-5 py-4 text-sm leading-relaxed text-amber-900">
            <strong>Draft — pending legal review.</strong> This page is a
            working draft prepared for GQR&apos;s pre-launch phase. The
            operating entity&apos;s registered details are still to be
            filled in, and the text has not yet been reviewed by a lawyer.
            It will be finalised before GQR onboards paying businesses.
          </p>
        )}

        <p className="mt-6 leading-relaxed text-ink-soft">{intro}</p>

        <div className="legal-body mt-4">{children}</div>

        <footer className="mt-14 border-t border-line-soft pt-6 text-sm text-muted">
          <p>
            {LEGAL.entityName} · {LEGAL.entityAddress}
          </p>
          <p className="mt-1">
            Grievance officer: {LEGAL.grievanceOfficerName} · {LEGAL.grievanceEmail}
          </p>
          <nav aria-label="Legal footer" className="mt-4 flex flex-wrap gap-x-5 gap-y-2 font-semibold text-ink-soft">
            <Link href="/privacy" className="transition hover:text-brand">Privacy Policy</Link>
            <Link href="/terms" className="transition hover:text-brand">Terms of Service</Link>
            <Link href="/refund" className="transition hover:text-brand">Refund &amp; Cancellation</Link>
            <Link href="/" className="transition hover:text-brand">GQR home</Link>
          </nav>
        </footer>
      </main>
    </div>
  );
}

export function H2({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mt-10 text-xl font-extrabold tracking-tight text-ink">{children}</h2>
  );
}

export function P({ children }: { children: React.ReactNode }) {
  return <p className="mt-3 leading-relaxed text-ink-soft">{children}</p>;
}

export function UL({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="mt-3 list-disc space-y-2 pl-6 leading-relaxed text-ink-soft">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}
