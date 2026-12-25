# GQR development workflow

How this project is built, verified, and shipped. Written so any AI or
human picking up the repo works the same way.

## How Ojus works (context that shapes everything)

- **Module by module**: one coherent stage/module at a time — build,
  verify, push, then the next. Not big-bang rewrites.
- **Verify, then push**: code is pushed to the private GitHub repo
  (`ojus-garg/GQR`, branch `main`) only after build + checks pass, and
  each push needs Ojus's approval. Never push broken or unreviewed
  work, never deploy or create external accounts without him.
- **Cross-check against earlier stages** every time: schema references,
  RPC signatures vs call sites, RLS vs the queries the app makes, env
  vars, routes/links, docs vs code. This caught real defects at every
  stage, including two critical ones in the final audit
  (`docs/AUDIT.md`). Independent parallel review passes (database /
  app code / security / product) work better than one pass echoing
  itself.
- **Honest status, no sugar-coating**: report what's built, what's
  tested, what's blocked, separately. "Compiles" is not "works".
- **Cost discipline**: Ojus builds on free-tier AI allowance; keep
  work token-efficient (targeted reads/greps, don't re-derive
  documented facts).
- Explain architecture simply when reporting; deliver the actual code/
  draft, not just instructions.

## Development loop

```bash
npm install
cp .env.example .env.local   # fill what you have; app degrades honestly
npm run dev                  # http://localhost:3000
```

1. Read `AGENTS.md`, then the relevant docs/code for the module.
2. Build the smallest complete slice (migration + server actions + UI
   + docs updates together — docs are part of done, see below).
3. Verify (checklist below). Fix, don't rationalize.
4. Update `README.md` status, `docs/FILE-MAP.md` for new files,
   `docs/DECISIONS.md` for decisions, `docs/TESTING.md` for new
   acceptance items.
5. Commit + push after Ojus's approval.

## Verification checklist (before any push)

- [ ] `npm run build` clean (note route count changes)
- [ ] `npm run typecheck` clean
- [ ] `grep -rin "using (true)" supabase/migrations/` → no results
      (also check `with check (true)`)
- [ ] No secrets in code/client components; `.env.example` complete
      for any new env var, values empty
- [ ] No-env smoke test: app starts, pages show honest setup notices
      instead of crashing (`/`, `/owner`, `/counter`, `/shop/<slug>`,
      `/my-cards`, `/api/health` → 503 degraded is correct unconfigured)
- [ ] Cross-stage check: new code's table/column/RPC references exist;
      RLS policies cover every query the app makes; links resolve
- [ ] Authorization re-validated in Postgres for new RPCs; helpers
      return `false` not `NULL` for unauthorized callers
- [ ] Docs updated (README/FILE-MAP/DECISIONS/TESTING as applicable)

Once Supabase is live, add: apply migrations on staging, run
`supabase/tests/isolation.sql`, work through `docs/TESTING.md`.
Until then, every report must say "untested live".

## Commits and branches

History so far is linear on `main`, one commit per verified stage:
`Stage 1 foundation: …`, `Stage 2: owner auth, onboarding, …`, …,
`Stage 8 hardening: …`, `Exhaustive cross-stage audit: …`. Keep that
style: `Stage N: <what>` for stages, plain descriptive messages
otherwise, describing what changed and why. Snapshot pushes (full
tracked file set, excluding `node_modules`, `.next`, `.env*`) were
used because the build environment had no local git history; with a
normal clone, ordinary git commits are fine. Never commit secrets,
`.env.local`, customer data, or generated build output.

## Migrations in the workflow

- New schema work = next-numbered file in `supabase/migrations/`,
  RLS included, isolation tests updated if tenant boundaries change.
- Pre-live exception: 0001–0007 were edited in place during the audit
  because no project exists yet. **After first live apply, applied
  migrations are immutable** — forward-only fixes.
- Apply order is strict: 0001 → 0007 → …; stop and fix on first error.

## Deployment workflow (summary)

Full runbook: `docs/DEPLOYMENT.md`. WhatsApp: `docs/WHATSAPP.md`.
Short version: Supabase project (Mumbai `ap-south-1`, keep legacy
HS256 JWT secret) → apply migrations → seed platform admin → Vercel
project + env vars + domain (`NEXT_PUBLIC_SITE_URL` before printing
QRs) → per-minute cron for `/api/whatsapp/process` (Vercel Pro or
external scheduler) → MSG91/Meta onboarding + six templates → run
`docs/TESTING.md` including isolation suite, realtime counter on a
real Android phone, backup-restore drill. Staging first, production
second; separate env secrets per environment.

## Definition of done

Implemented + verified per checklist + docs updated + status reported
honestly (built / tested / live-proven / blocked, and on whom).
Anything less is "in progress", however good it looks.
