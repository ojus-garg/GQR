# QR Loyalty SaaS — PRD Summary
Source: full PRD dropped by Ojus in main chat, 26 Dec 2026 (ChatGPT + Claude design). Original branding only; do not copy QRBhai.

## Product
Multi-tenant digital menu + visit-based loyalty stamps for food/drink and salons only. 100–150 businesses, zero cross-tenant leakage. View-only menu; no POS/billing/orders/payments/bookings/staff tracking/branches/gamification.

## Four interfaces
1. Platform admin: businesses, approval/suspend, subscriptions (manual, no payments), monitoring, messaging usage.
2. Owner: self-onboarding (pending until admin approval), menu/services, customers, loyalty/rewards, offers, today's special/featured, Google review link (no incentive for reviews), win-back (30d food / 60d salon, consent-only WhatsApp), settings + counter PIN + QR.
3. Counter: PIN-only restricted login, realtime stamp/redemption queue, sound, wake lock, offline banner + reconnect + reload missed, 5-min request expiry, no owner data access.
4. Customer: public page /shop/[slug], no login to browse; WhatsApp OTP only for loyalty; stamp card, Get Stamp, rewards, history, My Cards across shops with separate balances.

## Loyalty engine
Server-side eligibility only. Food: max 2/day, 1h gap. Salon: 1/day. Immutable ledger (earned/redeemed/adjusted/expired), transactional balance, idempotency, no double approve/redeem, no replay.

## WhatsApp
One central platform number, MSG91 first, provider abstracted. OTP (6-digit, 5-min, rate-limited), utility vs marketing templates correctly classified, per-shop marketing consent with timestamp/withdrawal, queue with retry/webhooks/priority for auth.

## Stack
Next.js + TypeScript + Tailwind + shadcn/ui, Supabase (Postgres, Auth, RLS, Realtime, Storage, Mumbai region), Vercel, Zod, React Hook Form, QR library. No Firebase/Mongo.

## Data / security
~30 tables (profiles, roles, businesses, memberships, counter_credentials, settings/hours, menu categories/items/images, featured, offers, customers, customer_business_memberships, loyalty_programs/rewards, stamp_requests, loyalty_transactions, reward_redemptions, consents, whatsapp templates/queue/logs/webhooks/usage, subscription plans/subscriptions, status history, audit logs). UUID PKs, shop_id on all tenant rows, FKs/uniques/indexes/checks, soft delete where apt. RLS on every protected table + storage policies scoped by shop; service-role key never exposed; mandatory Shop A vs Shop B isolation tests.

## Stages
1 Foundation (arch, Supabase, migrations, auth, roles, RLS, storage, design system) → 2 Onboarding/admin → 3 Menu/services → 4 Loyalty → 5 Counter realtime → 6 Customer/QR → 7 WhatsApp → 8 Hardening (RLS audit, perf 150 counters, backups, monitoring, deploy).

## Constraints from Ojus
- Free tokens only; do not spend the 4B bonus pool. Build module by module, check usage, pause before free limit ends.
- Push working modules to GitHub (ojus-garg) as they pass tests; each write needs his approval tap.
- Explain architecture simply; no black box he can't maintain.
