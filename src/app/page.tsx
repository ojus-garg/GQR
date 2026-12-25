import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-semibold tracking-widest text-amber-700 uppercase">
        GQR
      </p>
      <h1 className="mt-3 text-4xl font-bold tracking-tight sm:text-5xl">
        One QR for your menu and your regulars.
      </h1>
      <p className="mt-4 text-lg text-neutral-600">
        Digital menu plus visit-based loyalty stamps for cafés, restaurants,
        bakeries and salons. Customers scan, browse, collect stamps and redeem
        rewards — no app, no POS, no billing dependency.
      </p>
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <Link
          href="/signup"
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700"
        >
          Register your business
        </Link>
        <Link
          href="/login"
          className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
        >
          Owner log in
        </Link>
        <span className="rounded-full border border-neutral-300 px-4 py-1.5 text-sm text-neutral-600">
          All stages built — pre-launch, not live yet
        </span>
      </div>
    </main>
  );
}
