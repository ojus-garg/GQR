"use client";

/** Route-level error boundary: honest message, no internal detail leaked. */
export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-3xl border border-line-soft bg-card p-8 text-center shadow-lift sm:p-10">
        <span aria-hidden className="mx-auto grid size-12 place-items-center rounded-2xl bg-danger-tint text-xl font-extrabold text-danger">!</span>
        <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-ink">Something went wrong</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
        The page could not load. Your data is safe — try again. If it keeps
        happening, tell the shop; there is no separate support desk yet.
        </p>
        <button
          onClick={reset}
          className="mt-6 inline-flex w-full items-center justify-center rounded-2xl bg-brand px-5 py-3.5 text-base font-semibold text-white shadow-card transition hover:bg-brand-deep active:scale-[0.99]"
        >
          Try again
        </button>
      </div>
    </main>
  );
}
