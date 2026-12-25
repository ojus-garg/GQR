# GQR Cross-Stage Audit — 26 Dec 2026

Four independent read-only passes (A database/SQL, B app code, C security, D product/PRD+docs), each stage checked against the other seven and all eight together. Every finding below was verified in code/SQL before fixing; fixes were applied in three batches (SQL / app logic / UI+docs) plus coordinator follow-ups. Migrations had never been applied live, so SQL fixes are in place in 0001–0007. **Nothing here is live-tested** — no Supabase project exists yet.

## Stage-vs-stage matrix (checks performed)

| Pair | What was checked | Result |
|---|---|---|
| 1↔2 | Helper functions vs tables; guard trigger vs member policies; business creation vs schema | **C1 critical** (helpers before tables), fixed |
| 1↔3 | Storage policies vs bucket; catalogue policies vs public reads; featured triggers | Storage listing leak, featured un-clearable, inactive category/program leaks — fixed |
| 1↔4 | Ledger/balance tables vs RPCs; member policies vs loyalty writes | Admin could edit balances/audit — fixed |
| 1↔5 | counter_credentials vs PIN RPCs; counter read policies | Counter customer-creation (via 4), suspended-shop counter — fixed |
| 1↔6 | customers/consents vs self policies | NULL bypass chain (with 4) — fixed |
| 1↔7 | message tables vs queue/webhook; grants | Missing explicit grants, usage TZ — fixed |
| 1↔8 | RLS coverage, headers, isolation suite vs schema | Suite masked C2 — strengthened |
| 2↔3 | Onboarding fields vs menu/settings; hours write-once | Hours edit + menu_visible toggle added |
| 2↔4 | Settings defaults vs eligibility; subscription vs loyalty open | Auto-expire added; category defaults fixed |
| 2↔5 | Owner PIN management vs counter auth | Manager=owner (decision, below) |
| 2↔6 | Approval status vs public/customer visibility | Clean |
| 2↔7 | Admin messaging view vs queue schema | Truncation note, audit view added |
| 2↔8 | Admin actions vs audit/history integrity | Admin select-only on audit/history |
| 3↔4 | Rewards/offers/featured vs loyalty redemption | Cost snapshot, different-reward pending — fixed |
| 3↔5 | Menu data vs counter queue (no coupling expected) | Clean |
| 3↔6 | Public page vs customer loyalty section | Offer IST dates, rewards preview, copy — fixed |
| 3↔7 | Offers vs offer_announcement template | Dead template — announce action+button added |
| 3↔8 | Image URL validation app vs DB | DB https checks + own-folder prefix hardening |
| 4↔5 | can_decide claims vs counter JWT; approve return contract | NULL flaw in 0004 version, expired-approve rollback — fixed; app now checks 'expired' |
| 4↔6 | can_request claims vs customer JWT; balances | **C2 critical NULL bypass** — fixed |
| 4↔7 | Ledger trigger vs utility templates/consent | Utility spam cap added; trigger balance maths verified |
| 4↔8 | Isolation tests vs loyalty RPCs | Strengthened (balance-sufficient seed, specific errors, more cases) |
| 5↔6 | Counter vs customer claim separation | Clean (disjoint claims, version revocation) |
| 5↔7 | Counter approvals vs notifications | Exactly-once via ledger trigger verified |
| 5↔8 | Realtime RLS, session expiry UX | Load/expiry UX fixed; realtime multi-device = live test |
| 6↔7 | OTP boundary vs session minting; consent vs marketing | OTP race (high) fixed atomically; STOP implemented |
| 6↔8 | Dev-login gating, cookie flags | Secure-in-prod cookies; dev login verified gated |
| 7↔8 | Cron/webhook secrets, queue claim, retention | Header-only webhook secret, purge + auto-expire in cron, vercel.json |
| All 8 | RPC signatures app↔SQL, env vars, routes/links, enums, docs vs code | Clean after fixes; build passes, 19 routes |

## Findings by severity (deduplicated across passes)

- **Critical (2, both fixed):** C1 migration 0001 fails on fresh apply (SQL helpers before tables). C2 NULL authorization bypass in `can_request_for_customer` (any authenticated user could request stamps/redemptions for any customer, read any balance); isolation test masked it.
- **High (2, fixed):** OTP verify/send race bypassing attempt + rate limits (now atomic RPCs). STOP opt-out promised in templates/docs but unimplemented (now webhook-handled).
- **Medium (~20, fixed unless noted):** open redirect via backslash; win-back targeting never-visited + unordered cap + suspended shops; queue poison row; offer dates UTC/IST + same-day impossible; hours/menu_visible write-once; counter creating customers + name-poisoning; utility WhatsApp spam uncapped; suspension not enforced on marketing/owner writes; direct-PostgREST validation bypass (DB checks added); expired-approve rollback; redemption cost drift + different-reward pending; featured un-clearable; concurrent duplicate request errors; storage bucket listing; admin mutable audit/consent/balances; lapsed subscription no-op; OTP form trap (no resend/change number); no password reset; featured "today's special" never expires; admin monitoring thin (audit view + contact added; plan CRUD still SQL-only).
- **Low (~25, mostly fixed):** stale stage copy, docs inaccuracies, salon wording leaks, false-success writes, admin messages truncation, health degraded semantics, cookie Secure flag, ownImageUrl `../`/trailing-slash, onboarding one-sided hours, non-ISO week key, login `next` ignored, counter load/expiry UX, grants/revokes, NULL-input errors, slug race, public-read leaks, FK indexes, messaging TZ, PIN timing oracle, customer-list cap note, full-card copy, rewards empty states, CRON_SECRET env line.

## Fixes applied
SQL in place (0001–0007, isolation.sql): helpers moved; coalesce/`is not true` everywhere; counter removed from customer creation; admin select-only audit/history/logs/consents/memberships; `expire_lapsed_subscriptions()` + revive on assign/extend; approve returns `'approved'|'expired'`; reject cooldown; redemption snapshot + different-reward error; featured guard; unique-violation dedupe; storage select policy dropped + admin policy; explicit grants; NULL validation; slug retry; counter requires active business; public policy tightening; category defaults; IST usage day; indexes; dummy bcrypt; https/length checks; atomic OTP RPCs; strengthened isolation suite.
App: atomic OTP claim/create, OTP_HASH_SECRET required, Indian-mobile-only numbers, redirect whitelist, win-back definition/order/status/cap/ISO week, queue poison-row + template validation + marketing status recheck + utility cap 500/day deferred, IST offer/featured dates, STOP webhook + header-only secret, cron auto-expire + retention purge, health 503 semantics, secure cookies, image-url helper, hours/menu-visible/announce-offer actions, password reset actions, false-success checks, approve 'expired' handling in owner + counter UI.
UI/docs: hours edit, menu toggle, register-another, review warning, offer dates/announce button, featured dates, salon wording, rewards preview, OTP resend/change-number, admin audit log + member contact + truncation note, counter load/expiry states, forgot/reset pages, cap notes, README/TESTING/WHATSAPP/DEPLOYMENT corrections, vercel.json cron.

Verification: `npm run build` clean (19 routes incl. /forgot-password, /reset-password), `tsc --noEmit` clean, zero permissive RLS policies, 27 tables.

## Remaining gaps / decisions for Ojus
1. **Reward `validity_days`** — stored, shown to owner, not enforced, not shown to customers. Decide meaning before enforcing.
2. **Manager role = owner powers** everywhere; no manager invite UI. Decide if manager is a real tier.
3. **Stamp/win-back rule bounds** — owners can set 1–10 stamps/day, 0 gap, 1-day win-back (defaults match PRD). Decide platform limits.
4. **Name disclosure via add-by-phone** — owner adding a number can see that customer's name if they're already a GQR customer elsewhere. Feature vs privacy call.
5. **Counter JWT in browser JS** (needed for Realtime) + logout doesn't revoke copied token; PIN change does. Accepted tradeoff or redesign.
6. **Auto-expire**: active businesses with *no* subscription row also expire on cron — assign trial/plan at approval.
7. Not done: legal pages, alerting, plan CRUD UI, manual stamp-adjust UI, shadcn/React Hook Form (custom UI instead), load test (150 counters), backup restore drill, realtime multi-device check.
8. **Blockers unchanged**: Supabase project + apply 0001→0007 + isolation suite live; MSG91/Meta verification + 6 templates; Vercel/domain/env/cron (Pro for per-minute cron or external scheduler).
