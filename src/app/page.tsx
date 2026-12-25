import Link from "next/link";
import { Logo, btnCls, btnGhostCls, cardCls } from "@/components/ui";

/* GQR landing. Honest pre-launch: no testimonials, logos, stats or
   live claims. Phone mockup is illustrative, labelled as such. */

const NAV = [
  { href: "#how", label: "How it works" },
  { href: "#features", label: "Features" },
  { href: "#loyalty", label: "Loyalty" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
];

const STEPS = [
  {
    n: "01",
    title: "Apna menu ya services add karo",
    body: "Owner dashboard se items, prices aur photos set karo. Ek QR code banta hai — table par, counter par, ya shop ke bahar lagao.",
  },
  {
    n: "02",
    title: "Customer scan karta hai",
    body: "Phone camera se QR scan, menu browser mein khul jata hai. Koi app download nahi, koi account banane ki jhanjhat nahi.",
  },
  {
    n: "03",
    title: "Visit par stamp, reward par wapas",
    body: "Har eligible visit par counter se stamp approve hota hai. Card full hone par reward redeem — aur customer ko wapas aane ki ek saaf wajah milti hai.",
  },
];

const FOOD_FEATURES = [
  "Digital menu with categories, prices and photos — price badla toh QR wahi, menu update",
  "Table, counter ya takeaway — ek hi QR har jagah kaam karta hai",
  "Visit-based stamps with daily limits, taaki ek hi din mein card farm na ho",
  "Reward aap decide karo — free coffee, dessert, ya jo aapke margin mein fit ho",
];

const SALON_FEATURES = [
  "Services aur prices ki saaf list, bina printed rate card ke",
  "Har visit par ek stamp — haircut ho ya cleanup, regulars track hote hain",
  "Reward aapke hisaab se — free add-on, discount, ya next service par benefit",
  "Counter PIN se stamp approve, owner ka phone har baar nahi chahiye",
];

const PRICING = [
  {
    name: "Trial",
    price: "Free",
    period: "14 days",
    note: "Pehle try karo, phir decide karo.",
    points: ["Digital menu / services + QR", "Loyalty stamps and rewards", "Counter PIN approvals", "Full menu + loyalty setup"],
    featured: false,
    cta: "Start free trial",
  },
  {
    name: "Founding",
    price: "₹1,000",
    period: "/ year",
    note: "Early pricing for our first businesses, while pre-launch onboarding is open.",
    points: ["Everything in Trial, for a full year", "One price — every tool included", "No commission on your sales", "Early pricing, founding window only"],
    featured: true,
    cta: "Register as founding",
  },
  {
    name: "Standard",
    price: "₹2,499",
    period: "/ year",
    note: "Regular yearly pricing after the founding window.",
    points: ["Everything in Trial, for a full year", "One price — every tool included", "No commission on your sales", "Menu, loyalty and WhatsApp tools"],
    featured: false,
    cta: "Register your business",
  },
];

const FAQS = [
  {
    q: "Kya customers ko app download karna padega?",
    a: "Nahi. Customer QR scan karta hai aur menu phone ke browser mein khul jata hai. Stamp card bhi wahi dikhta hai — app, POS machine ya billing software ki zaroorat nahi.",
  },
  {
    q: "GQR abhi live hai kya?",
    a: "Honestly — GQR is in pre-launch. The product is built and being prepared for its first businesses, which is why founding pricing exists. Register karke aap early onboarding mein shamil hote hain; hum live hone ka jhootha claim nahi karenge.",
  },
  {
    q: "Stamps kaise kaam karte hain? Koi misuse toh nahi karega?",
    a: "Stamp customer khud nahi le sakta — counter par PIN se approve hota hai, aur rules server-side enforce hote hain: food & drink ke liye daily limit aur visits ke beech gap, salons ke liye ek stamp per day. Reward redeem bhi ek hi baar hota hai.",
  },
  {
    q: "WhatsApp messages kab bheje jaate hain?",
    a: "Sirf un customers ko jinhone aapki shop ke liye opt-in kiya ho. Consent kabhi stamps ya rewards ko block nahi karta, aur customer STOP bhejkar kabhi bhi opt-out kar sakta hai. Spam wala model nahi hai ye.",
  },
  {
    q: "Kya GQR mere billing / POS se judta hai?",
    a: "Nahi, aur ye jaan-bujhkar hai. GQR menu aur loyalty ke liye hai — ordering, billing aur payments aapke existing system mein hi rehte hain. Isiliye setup halka hai aur commission zero hai.",
  },
  {
    q: "Pricing mein kya-kya included hai?",
    a: "Ek price, har tool: digital menu/services, QR, loyalty stamps, rewards, counter approvals aur WhatsApp tools. Trial 14 din free hai, founding pricing ₹1,000/year hai, aur standard pricing ₹2,499/year. Sales par koi commission nahi.",
  },
];

function Check() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="mt-0.5 size-4 shrink-0 text-brand" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4 10.5 4 4L16 6" />
    </svg>
  );
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-brand">
      {children}
    </p>
  );
}

/** Illustrative phone preview — example shop, not a real customer. */
function PhoneMockup() {
  const menu = [
    { name: "Cold Brew", price: "₹180" },
    { name: "Masala Maggi", price: "₹140" },
    { name: "Grilled Sandwich", price: "₹160" },
  ];
  const stamps = [true, true, true, true, true, true, false, false];
  return (
    <figure className="relative mx-auto w-full max-w-[320px]">
      <div className="rounded-[2.2rem] border border-ink/10 bg-ink p-2.5 shadow-lift">
        <div className="overflow-hidden rounded-[1.8rem] bg-paper">
          <div className="flex items-center justify-between px-5 pt-4 text-[11px] font-semibold text-muted">
            <span>9:41</span>
            <span aria-hidden className="h-4 w-16 rounded-full bg-ink/90" />
            <span aria-hidden>▂▄▆</span>
          </div>
          <div className="px-5 pb-6 pt-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-brand">Example café</p>
            <p className="mt-1 text-xl font-extrabold tracking-tight text-ink">Menu</p>
            <ul className="mt-4 divide-y divide-line-soft">
              {menu.map((item) => (
                <li key={item.name} className="flex items-baseline justify-between py-2.5 text-sm">
                  <span className="font-medium text-ink-soft">{item.name}</span>
                  <span className="font-bold text-ink">{item.price}</span>
                </li>
              ))}
            </ul>
            <div className="mt-5 rounded-2xl border border-stamp/25 bg-stamp-tint/60 p-4">
              <div className="flex items-baseline justify-between">
                <p className="text-sm font-extrabold text-ink">Loyalty card</p>
                <p className="text-xs font-bold text-stamp">6 of 8 stamps</p>
              </div>
              <div className="mt-3 grid grid-cols-8 gap-1.5" role="img" aria-label="Example loyalty card with 6 of 8 stamps filled">
                {stamps.map((filled, i) => (
                  <span
                    key={i}
                    aria-hidden
                    className={`grid aspect-square place-items-center rounded-full text-[10px] font-extrabold ${
                      filled
                        ? "bg-stamp text-white"
                        : "border border-dashed border-stamp/50 text-stamp/60"
                    }`}
                  >
                    {filled ? "✓" : i + 1}
                  </span>
                ))}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-ink-soft">
                2 more visits — phir ek coffee free.
              </p>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-4 text-center text-xs text-muted">
        Illustrative preview with an example shop — not a real customer screen.
      </figcaption>
    </figure>
  );
}

export default function Home() {
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="sticky top-0 z-40 border-b border-line-soft bg-paper/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-3 sm:px-6">
          <Link href="/" aria-label="GQR home">
            <Logo />
          </Link>
          <nav aria-label="Page sections" className="hidden items-center gap-1 md:flex">
            {NAV.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="rounded-full px-3.5 py-1.5 text-sm font-semibold text-ink-soft transition hover:bg-cream hover:text-ink"
              >
                {item.label}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <Link href="/login" className={btnGhostCls}>
              Log in
            </Link>
            <Link href="/signup" className={btnCls}>
              Register
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-20 pt-14 sm:px-6 sm:pt-20 lg:grid-cols-[1.1fr_0.9fr] lg:pb-28">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-line bg-card px-3.5 py-1.5 text-xs font-bold text-ink-soft shadow-card">
              <span aria-hidden className="size-1.5 rounded-full bg-stamp" />
              Pre-launch — founding businesses onboarding soon
            </p>
            <h1 className="mt-6 text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">
              Ek QR. Menu bhi,
              <br />
              <span className="text-brand">regulars bhi.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-soft">
              GQR gives cafés, restaurants, bakeries and salons a digital menu
              and visit-based loyalty stamps behind one QR code. Customer
              scans, browses, collects stamps, redeems rewards — no app, no
              POS, no commission.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href="/signup" className={`${btnCls} min-h-12`}>
                Register your business
              </Link>
              <a href="#how" className={`${btnGhostCls} min-h-12`}>
                See how it works
              </a>
            </div>
            <p className="mt-4 text-sm text-muted">
              14-day free trial · Founding pricing ₹1,000/year · No commission
            </p>
          </div>
          <PhoneMockup />
        </section>

        {/* How it works */}
        <section id="how" className="scroll-mt-20 border-y border-line-soft bg-cream/60">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <Eyebrow>How it works</Eyebrow>
            <h2 className="mt-3 max-w-2xl text-3xl font-extrabold tracking-tight sm:text-4xl">
              Teen steps. Setup ek baar, fayda har visit par.
            </h2>
            <ol className="mt-10 grid gap-5 md:grid-cols-3">
              {STEPS.map((step) => (
                <li key={step.n} className={`${cardCls} p-6 sm:p-7`}>
                  <p aria-hidden className="text-sm font-extrabold tracking-widest text-brand">
                    {step.n}
                  </p>
                  <h3 className="mt-3 text-lg font-bold tracking-tight">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-soft">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Features split */}
        <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6 sm:py-24">
          <Eyebrow>Built for two kinds of regulars</Eyebrow>
          <h2 className="mt-3 max-w-2xl text-3xl font-extrabold tracking-tight sm:text-4xl">
            Khana-peena ho ya salon — repeat visit hi asli business hai.
          </h2>
          <div className="mt-10 grid gap-5 lg:grid-cols-2">
            {[
              { title: "Food & drink", sub: "Cafés, restaurants, bakeries, juice & snack counters", items: FOOD_FEATURES },
              { title: "Salons & beauty", sub: "Salons, barbers, spas and beauty studios", items: SALON_FEATURES },
            ].map((group) => (
              <article key={group.title} className={`${cardCls} p-6 sm:p-8`}>
                <h3 className="text-xl font-extrabold tracking-tight">{group.title}</h3>
                <p className="mt-1 text-sm text-muted">{group.sub}</p>
                <ul className="mt-5 space-y-3.5">
                  {group.items.map((item) => (
                    <li key={item} className="flex gap-2.5 text-sm leading-relaxed text-ink-soft">
                      <Check />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
          <p className="mt-6 text-sm leading-relaxed text-muted">
            Deliberately not included: ordering, billing, payments or bookings.
            GQR does menu + loyalty properly instead of everything halfway.
          </p>
        </section>

        {/* Loyalty + WhatsApp */}
        <section id="loyalty" className="scroll-mt-20 bg-brand-deep text-white">
          <div className="mx-auto grid max-w-6xl gap-12 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/60">
                Loyalty, bina kagaz wale card ke
              </p>
              <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">
                Paper stamp card kho jata hai. Phone wala nahi.
              </h2>
              <p className="mt-4 leading-relaxed text-white/80">
                Har eligible visit par stamp, card full hone par reward.
                Counter PIN se approval hota hai, rules server par enforce
                hote hain — na customer khud stamp le sakta hai, na reward
                do baar redeem hota hai.
              </p>
              <div className="mt-8 flex items-center gap-2" role="img" aria-label="Example stamp row with five filled stamps and three empty">
                {[true, true, true, true, true, false, false, false].map((filled, i) => (
                  <span
                    key={i}
                    aria-hidden
                    className={`grid size-10 place-items-center rounded-full text-sm font-extrabold sm:size-11 ${
                      filled
                        ? "bg-stamp text-white"
                        : "border border-dashed border-white/40 text-white/50"
                    }`}
                  >
                    {filled ? "✓" : i + 1}
                  </span>
                ))}
              </div>
              <p className="mt-3 text-sm text-white/60">Example card — reward aap decide karte ho.</p>
            </div>
            <div className="space-y-5">
              {[
                {
                  title: "WhatsApp, sirf permission ke saath",
                  body: "Messages go only to customers who opted in for your shop — checked when a message is queued and again when it is sent. STOP bheja, toh band. Consent kabhi stamps ya rewards ko nahi rokta.",
                },
                {
                  title: "Regulars ko yaad dilao, spam nahi",
                  body: "Reward ready hai ya card almost full — sahi waqt par ek saaf message. Bina opt-in ke koi marketing message nahi jata, ye design ka hissa hai, setting nahi.",
                },
                {
                  title: "Counter par kaam asaan",
                  body: "Staff PIN se stamp requests approve karta hai — owner ka login ya phone counter par nahi chahiye. Requests kuch minutes mein expire ho jati hain, queue saaf rehti hai.",
                },
              ].map((item) => (
                <article key={item.title} className="rounded-2xl border border-white/10 bg-white/5 p-6">
                  <h3 className="font-bold tracking-tight">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/75">{item.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6 sm:py-24">
          <Eyebrow>Pricing</Eyebrow>
          <h2 className="mt-3 max-w-2xl text-3xl font-extrabold tracking-tight sm:text-4xl">
            Ek price, har tool. Commission zero.
          </h2>
          <p className="mt-4 max-w-2xl leading-relaxed text-ink-soft">
            No per-order cut and no feature locked behind a higher tier.
            Jo price dikhta hai, wahi hai.
          </p>
          <div className="mt-10 grid items-stretch gap-5 lg:grid-cols-3">
            {PRICING.map((plan) => (
              <article
                key={plan.name}
                className={
                  plan.featured
                    ? "relative flex flex-col rounded-2xl border-2 border-brand bg-card p-6 shadow-lift sm:p-8"
                    : `${cardCls} flex flex-col p-6 sm:p-8`
                }
              >
                {plan.featured && (
                  <p className="absolute -top-3 left-6 rounded-full bg-brand px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-white">
                    Early pricing
                  </p>
                )}
                <h3 className="text-sm font-bold uppercase tracking-[0.1em] text-muted">{plan.name}</h3>
                <p className="mt-3 flex items-baseline gap-1.5">
                  <span className="text-4xl font-extrabold tracking-tight">{plan.price}</span>
                  <span className="text-sm font-semibold text-muted">{plan.period}</span>
                </p>
                <p className="mt-2 text-sm leading-relaxed text-ink-soft">{plan.note}</p>
                <ul className="mt-6 flex-1 space-y-3">
                  {plan.points.map((point) => (
                    <li key={point} className="flex gap-2.5 text-sm leading-relaxed text-ink-soft">
                      <Check />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
                <Link
                  href="/signup"
                  className={`${plan.featured ? btnCls : btnGhostCls} mt-8 min-h-11 w-full`}
                  aria-label={`${plan.cta} — ${plan.name} plan`}
                >
                  {plan.cta}
                </Link>
              </article>
            ))}
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-20 border-t border-line-soft bg-cream/60">
          <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 sm:py-24">
            <Eyebrow>FAQ</Eyebrow>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">
              Seedhe sawaal, seedhe jawab.
            </h2>
            <div className="mt-10 space-y-3">
              {FAQS.map((faq) => (
                <details key={faq.q} className={`${cardCls} group px-5 py-4 sm:px-6`}>
                  <summary className="cursor-pointer list-none font-bold tracking-tight marker:hidden [&::-webkit-details-marker]:hidden">
                    <span className="flex items-center justify-between gap-4">
                      {faq.q}
                      <span aria-hidden className="shrink-0 text-lg font-extrabold text-brand transition-transform group-open:rotate-45">
                        +
                      </span>
                    </span>
                  </summary>
                  <p className="mt-3 text-sm leading-relaxed text-ink-soft">{faq.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <div className="rounded-3xl bg-brand px-6 py-12 text-center text-white shadow-lift sm:px-12">
            <h2 className="mx-auto max-w-2xl text-3xl font-extrabold tracking-tight sm:text-4xl">
              Apne regulars ko wapas aane ki wajah do.
            </h2>
            <p className="mx-auto mt-4 max-w-xl leading-relaxed text-white/80">
              Register during pre-launch for founding pricing — ₹1,000/year,
              every tool included, no commission. 14-day free trial se shuru karo.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link
                href="/signup"
                className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-6 py-2.5 text-sm font-bold text-brand-deep shadow-card transition hover:bg-cream"
              >
                Register your business
              </Link>
              <Link
                href="/login"
                className="inline-flex min-h-12 items-center justify-center rounded-xl border border-white/40 px-6 py-2.5 text-sm font-bold text-white transition hover:bg-white/10"
              >
                Owner log in
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line-soft">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-start md:justify-between">
          <div>
            <Logo />
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-muted">
              One QR for your menu and your regulars — digital menu plus
              loyalty stamps for food &amp; drink businesses and salons in India.
            </p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-semibold text-ink-soft">
            {NAV.map((item) => (
              <a key={item.href} href={item.href} className="transition hover:text-brand">
                {item.label}
              </a>
            ))}
            <Link href="/login" className="transition hover:text-brand">Log in</Link>
            <Link href="/signup" className="transition hover:text-brand">Register</Link>
            <Link href="/privacy" className="transition hover:text-brand">Privacy</Link>
            <Link href="/terms" className="transition hover:text-brand">Terms</Link>
            <Link href="/refund" className="transition hover:text-brand">Refunds</Link>
          </nav>
        </div>
        <div className="border-t border-line-soft">
          <p className="mx-auto max-w-6xl px-4 py-5 text-xs leading-relaxed text-muted sm:px-6">
            GQR is in pre-launch — the product is built and being prepared for
            its first businesses. No fake testimonials, no borrowed logos, no
            invented numbers on this page. Pricing shown is the planned
            founding and standard pricing.
          </p>
        </div>
      </footer>
    </div>
  );
}
