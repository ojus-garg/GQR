# GQR testing checklist

Status key: **[A]** automated/runnable script · **[M]** manual ·
**[B]** blocked on external service (Supabase live / MSG91 / device).
Nothing below has passed against a live Supabase project yet — every
item is unchecked until run there. Do not mark a feature done on build
success alone (PRD Part 12/14).

## Automated / scripted

- [ ] **[A]** `npm run build` + `npm run typecheck` clean.
- [ ] **[A][B]** Tenant isolation: run `supabase/tests/isolation.sql`
  on staging (one transaction, rolls back). Covers PRD Part 8: Shop A
  cannot read B's customers/memberships/ledger, cannot modify/insert
  B's menu, rewards, business or storage folder, cannot redeem B's
  reward, cannot self-grant admin; counter-A decide-only for A;
  customer self-only reads with separate per-shop balances; anon sees
  public menu only; deny-all tables (`counter_credentials`,
  `otp_challenges`) invisible to owners.
- [ ] **[A][B]** RLS coverage query on staging — every public table has
  RLS on; list policies per table; confirm only `counter_credentials`
  and `otp_challenges` have zero client policies (intentional deny-all,
  service-role only):
  ```sql
  select c.relname, c.relrowsecurity, count(p.polname) as policies
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  left join pg_policy p on p.polrelid = c.oid
  where n.nspname = 'public' and c.relkind = 'r'
  group by 1, 2 order by 1;
  ```
- [ ] **[A]** No permissive policies: `grep -ri "using (true)" supabase/migrations/` → empty.
- [ ] **[A]** No secrets in repo: search for service-role/JWT/MSG91
  values (names in `.env.example` only); `.env*` gitignored except example.

## Acceptance criteria (PRD Part 12)

### Authentication
- [ ] **[M][B]** Admin login; non-admin cannot open `/admin` (server check, not just redirect).
- [ ] **[M][B]** Owner signup → email confirmation → login → logout; session survives refresh.
- [ ] **[M][B]** Forgot password: `/forgot-password` emails a reset link (same reply whether or not the account exists), link opens `/reset-password`, new password logs in; expired/reused link fails honestly.
- [ ] **[M][B]** Counter PIN login (slug + PIN), wrong PIN generic error, 5 failures → 15-min lockout, PIN change revokes live counter session.
- [ ] **[M][B]** Customer WhatsApp OTP: correct code signs in, wrong/expired/reused code fails, resend cooldown + per-phone/IP limits hit, session persists, revoke-sessions kills it.

### Business operations
- [ ] **[M][B]** Owner onboarding creates pending shop; public page hidden until admin approves; slug unique.
- [ ] **[M][B]** Admin approve/reject/suspend/reactivate/expire; history + audit rows written; owner cannot change own status/slug.
- [ ] **[M][B]** Subscription assign/extend/suspend; when a subscription lapses the shop auto-expires (public page hidden, no manual admin step needed), and extending/reactivating brings it back.
- [ ] **[M][B]** Menu CRUD + reorder + sold-out + veg/bestseller (food only); salon shows services, no veg anywhere (UI or DB).
- [ ] **[M][B]** Photo upload from phone: compressed WebP, lands in own storage folder, other shop cannot overwrite.
- [ ] **[M][B]** Offers date-window (incl. same-day end) + featured item with optional start/end dates show/hide correctly on public page; expired offer disappears; offer end date shown to customers and owner.
- [ ] **[M][B]** QR PNG/SVG/print standee opens correct `/shop/<slug>` on a real phone.

### Loyalty
- [ ] **[M][B]** Get Stamp → counter sees it live (<2s) with sound; approve adds exactly 1; reject adds 0.
- [ ] **[M][B]** Food limits: 3rd stamp same day refused; 2nd within 1h refused with clear retry time. Salon: 2nd same day refused.
- [ ] **[M][B]** Request expires after 5 min; expired request cannot be approved; double-tap approve = one stamp (idempotency).
- [ ] **[M][B]** Reward redemption: insufficient balance refused; approve deducts once; double redeem impossible; ledger rows immutable (update/delete raise).
- [ ] **[M][B]** Same customer at two shops: balances, history, consent fully separate.
- [ ] **[M]** Reward `validity_days` semantics decided by Ojus before enforcing (currently stored, not enforced).

### Customer
- [ ] **[M][B]** Public page without login: menu, hours, offers, featured, review button (no incentive), call/directions.
- [ ] **[M][B]** Stamp card progress, rewards, history, My Cards across shops.
- [ ] **[M][B]** Consent opt-in/out per shop; opt-out stops marketing immediately.

### Messaging **[B] MSG91**
- [ ] OTP template delivered; utility stamp/reward messages exactly once (dedupe).
- [ ] Marketing only with per-shop consent, re-checked at send. STOP is implemented: a STOP reply via the webhook records opt-out and later marketing to that customer is refused/cancelled — verify end-to-end with a real number.
- [ ] **[B]** Offer announcement: owner announces a live offer from `/owner/menu`; only opted-in customers of that shop are queued, once per announcement.
- [ ] Queue retry/backoff, failed-message visibility in `/admin/messages`, webhook delivered/failed updates, usage/cost estimate sane.
- [ ] Cron `/api/whatsapp/process` every minute (GET or POST + secret); wrong secret = 401.

### Reliability / performance
- [ ] **[M][B]** Counter offline → red banner; reconnect reloads pending queue, no duplicates, no lost requests.
- [ ] **[M][B]** Wake lock + sound on a real Android phone; large buttons usable at counter distance.
- [ ] **[M][B]** Load sanity before 100+ shops: 150 counter realtime connections, simultaneous stamp requests, large menu page weight. Not yet measured — do not claim scale until run.
- [ ] **[M][B]** Backup restore drill on staging (see DEPLOYMENT.md) with timed result.
- [ ] **[M]** `/api/health` expectation: 200 when Supabase is configured and the DB ping succeeds (or is not checked because no service-role key is set); 503 when Supabase is unconfigured or the DB ping errors. `whatsapp_configured: false` alone does **not** make it 503. Leaks no secrets.
- [ ] **[M]** Security headers present (CSP, frame deny, nosniff, HSTS) via response check.

## Rate-limit review (Stage 8 audit)

| Surface | Limit | Where |
|---|---|---|
| Customer OTP send | 30s cooldown, 5/phone/hr, 20/IP/hr | `src/lib/whatsapp/otp.ts` |
| OTP verify | 5 attempts, 5-min expiry, hashed | `otp_challenges` |
| Counter PIN | 5 failures → 15-min lockout, DB-enforced | `verify_counter_pin` |
| Stamp requests | 2/day food (1h gap), 1/day salon, 1 pending | Stage-4 RPCs |
| Business creation | 3 per owner (anti-spam) | `create_business_with_owner` |
| Cron/webhook | shared secret, timing-safe compare | API routes |
| **Gaps** | No app-level limit on owner login attempts (Supabase Auth defaults apply), public page scraping, or marketing enqueue volume per shop. Add Vercel/Cloudflare rate rules + per-shop daily marketing cap before scale. | — |
