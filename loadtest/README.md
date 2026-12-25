# GQR load testing

Measures whether GQR holds up at the PRD target (100–150 shops):
150 counter realtime connections, simultaneous stamp requests, and
public shop-page traffic. **Not yet run against a live project** —
numbers from the first real run go in `docs/TESTING.md`; until then
do not claim scale (PRD Part 9: measure, don't assume).

## ⚠️ Safety first

- **Never run against production or a real shop.** The script creates
  test customers, stamp requests, and — on approve — **immutable
  ledger rows that cannot be deleted** (append-only by design,
  migration 0004). Use a staging Supabase project, or at minimum a
  dedicated test shop you can throw away / reset.
- The script refuses to run unless `LOADTEST_CONFIRM=1` is set, the
  shop slug contains `test`, `demo`, or `load` (override:
  `LOADTEST_ALLOW_REAL_SHOP=1` — think twice), and counts are within
  caps (counters ≤ 200, burst ≤ 500, concurrency ≤ 100,
  shop requests ≤ 1000).
- Secrets come from env only, are never printed, and phone numbers
  are never logged. Keep the service-role/secret key and JWT secret
  out of shell history where practical (use a local `.env` you don't
  commit, or your password manager).

## Prerequisites

1. Staging Supabase project with migrations `0001`–`0007` applied
   (or the combined `supabase/SETUP-ALL.sql`).
2. A dedicated **active** test shop, e.g. slug `loadtest-cafe`:
   sign up as owner → create business → approve in `/admin`
   (assign a trial subscription so auto-expire doesn't kill it).
3. **Counter PIN set** for that shop in `/owner` — approvals and
   realtime run as a counter session (scoped JWT, migration 0005);
   the service role alone is deliberately *not* allowed to approve.
4. For the shop-page scenario: the app deployed (Vercel preview is
   fine) with `NEXT_PUBLIC_SITE_URL` pointing at it.
5. Node 20+ and `npm install` done in the repo root
   (`@supabase/supabase-js` is the only dependency used).

## Environment

| Variable | What |
|---|---|
| `LOADTEST_CONFIRM=1` | Required acknowledgement (non-prod only) |
| `SUPABASE_URL` | Staging project URL (`NEXT_PUBLIC_SUPABASE_URL` also accepted) |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret key (`sb_secret_…` or legacy service_role) |
| `SUPABASE_ANON_KEY` | Publishable/anon key for counter clients |
| `SUPABASE_JWT_SECRET` | Legacy HS256 secret; mints counter JWTs |
| `LOADTEST_SHOP_SLUG` | Test shop slug (or `--slug=`) |
| `LOADTEST_SITE_URL` | Deployment URL for shop-page scenario (or `--site=`) |

## Scenarios

```bash
cd ~/workspace/qr-loyalty-saas   # repo root, deps installed

# Everything: 150 counters + 100-request burst + approvals + shop page
LOADTEST_CONFIRM=1 \
SUPABASE_URL=https://<staging-ref>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=... SUPABASE_ANON_KEY=... SUPABASE_JWT_SECRET=... \
node loadtest/loadtest.mjs --slug=loadtest-cafe \
  --site=https://<preview>.vercel.app --cleanup

# Individual scenarios
node loadtest/loadtest.mjs --slug=loadtest-cafe --scenario=counters --counters=150
node loadtest/loadtest.mjs --slug=loadtest-cafe --scenario=burst --burst=100 --concurrency=25
node loadtest/loadtest.mjs --slug=loadtest-cafe --scenario=burst,approve --burst=100
node loadtest/loadtest.mjs --slug=loadtest-cafe --scenario=shop \
  --site=https://<preview>.vercel.app --shop-requests=200 --concurrency=25
```

What each phase does:

1. **counters** — opens N realtime subscriptions exactly like the
   counter screen (`postgres_changes` INSERT on `stamp_requests`,
   filtered by `business_id`, counter-JWT auth). Reports how many
   subscribed and how long the fleet took.
2. **burst** — creates N distinct test customers
   (`get_or_create_customer`, service role) then fires N
   `request_stamp` RPCs at the chosen concurrency. Distinct
   customers matter: eligibility is per customer (food 2/day + 1 h
   gap, salon 1/day), so one request each measures the system, not
   the rate limit. If counters are listening, also reports realtime
   delivery coverage and approximate delivery latency.
3. **approve** — approves the burst via `approve_stamp` as the
   counter JWT (the real decide path). `approved` vs `expired`
   counts are reported; expiry after 5 minutes is correct behaviour,
   not an error — approve promptly after a burst.
4. **shop** — concurrent GETs of `/shop/<slug>`; latency, status
   mix, average page weight.

`--cleanup` deletes non-approved requests and test customers with no
ledger history. Customers whose stamps were approved are **retained**
(immutable ledger) and reported — reset the staging DB or retire the
test shop to fully clean up.

## Interpreting results

- Latencies are client-observed (your machine → Supabase/Vercel),
  so they include your network. Run from a stable connection;
  compare runs, not absolutes. p50 = typical, p95/p99 = tail that
  counter staff actually feel.
- Healthy signs: 150/150 subscriptions, realtime coverage 100%
  within ~2 s (TESTING.md target: counter sees request < 2 s),
  `request_stamp`/`approve_stamp` p95 in the low hundreds of ms,
  zero errors, shop page 200s only.
- Errors to investigate: `CHANNEL_ERROR`/`TIMED_OUT` (realtime
  connection limits or JWT/auth problem), 42501 "not authorized"
  (counter PIN changed mid-run → pin_version revocation, or JWT
  secret mismatch), eligibility exceptions (reused test customers —
  numbers are per-run, so this suggests clock/day-boundary issues),
  HTTP 429/5xx on shop page (Vercel/Supabase throttling).
- Realtime delivery latency here is approximate (request start →
  first counter event, includes RPC time). Treat coverage % as the
  hard signal and latency as indicative.

## Supabase free-tier caveats

Free-tier numbers are a **floor, not a capacity claim**:

- Realtime concurrent connections, database size, bandwidth, and
  compute are all capped on free; 150 counter sockets may hit plan
  limits that a paid tier wouldn't. Check current limits in the
  Supabase dashboard (Settings → Billing / project usage) before
  concluding the app is at fault.
- Free projects pause after inactivity and have no PITR; a cold
  project makes first-run latencies meaningless. Warm it up with a
  small run first, then measure.
- One script process holding 150 sockets + burst concurrency also
  stresses *your* machine/network. If results look bad, re-run with
  lower counts to separate client limits from server limits.
- WhatsApp/MSG91 is not load-tested here (template/queue throughput
  is provider-bound; see `docs/WHATSAPP.md`).

Record each real run (date, plan tier, counts, p50/p95, errors) in
`docs/TESTING.md` under Reliability/performance.
