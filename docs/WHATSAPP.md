# WhatsApp setup (Stage 7)

One central platform WhatsApp number sends for every shop. Shops never
connect their own accounts. Provider is abstracted in
`src/lib/whatsapp/` — MSG91 first, Meta Cloud API can replace it by
implementing `WhatsAppProvider`.

**Until this setup is done, nothing sends and nothing pretends to:**
OTP login refuses with an honest message, queued utility/marketing
messages stay `queued`, and `/admin/messages` shows the config problem.

## Onboarding checklist (owner-only, start early — approvals take days)

1. **Meta Business verification** for the platform business (legal name,
   address, documents). Needed for a production WhatsApp number and
   higher messaging limits.
2. **MSG91 account** with WhatsApp enabled; complete their KYC/onboarding
   and connect the Meta WABA (WhatsApp Business Account).
3. **Central number**: register one dedicated number as the integrated
   WhatsApp number in MSG91. It cannot simultaneously be a normal
   WhatsApp app number. Set `MSG91_WHATSAPP_NUMBER` (with country code).
4. **Auth key**: MSG91 dashboard → Authkey → `MSG91_AUTH_KEY` (server-only).
5. **Templates**: create and get Meta approval for the six templates
   below, in the right categories. Name them exactly after the canonical
   keys, or set `WHATSAPP_TEMPLATE_<KEY>` env vars to the approved names.
   If MSG91 shows a template namespace, set `MSG91_TEMPLATE_NAMESPACE`.
6. **Webhook**: point MSG91 delivery webhooks at
   `https://<domain>/api/whatsapp/webhook` with header
   `x-gqr-webhook-secret: <MSG91_WEBHOOK_SECRET>` (or `?secret=` if the
   dashboard only allows a URL). Verify the payload shape against a real
   test send — the handler extracts ids/status defensively and stores the
   raw payload in `whatsapp_webhooks`.
7. **Queue cron**: `vercel.json` in the repo already schedules
   `/api/whatsapp/process` every minute on Vercel (Pro plan — Hobby cron
   is daily-only; set `CRON_SECRET` = `GQR_CRON_SECRET`). Alternatively
   schedule `POST https://<domain>/api/whatsapp/process`
   every minute with header `x-gqr-cron-secret: <GQR_CRON_SECRET>`
   (Vercel Cron, Supabase pg_cron + pg_net, or any scheduler). OTPs bypass
   the queue; the cron drains utility/marketing with retry/backoff.
8. **Verify MSG91 request shape** against the account's API docs with one
   test template send to your own number before launch. The sender in
   `src/lib/whatsapp/msg91.ts` follows MSG91's published bulk template
   format; field names can differ by account/API version.
9. **Rates**: put real per-message prices (paise) in
   `WHATSAPP_RATE_*_PAISE` so `/admin/messages` estimates are meaningful.
   Messages cost money per message — OTP + utility + marketing are a
   running cost in unit economics.

## Templates to get approved

Body variables are positional ({{1}}, {{2}}, ...). Every message must
identify the shop. Marketing templates must include opt-out wording
("Reply STOP to opt out") per Meta policy.

| Key | Category | Variables | Suggested body |
|---|---|---|---|
| `otp_login` | Authentication | {{1}} code | `{{1}} is your GQR verification code. It expires in 5 minutes. Do not share it.` (+ copy-code button) |
| `stamp_confirmation` | Utility | {{1}} shop, {{2}} balance | `Stamp added at {{1}}! You now have {{2}} stamps. Show your card at the counter to redeem rewards.` |
| `reward_unlocked` | Utility | {{1}} shop, {{2}} reward, {{3}} balance | `Good news from {{1}}: you unlocked {{2}} ({{3}} stamps). Redeem it on your next visit.` |
| `reward_redeemed` | Utility | {{1}} shop, {{2}} reward, {{3}} balance | `{{2}} redeemed at {{1}}. Your balance is now {{3}} stamps. See you again!` |
| `offer_announcement` | Marketing | {{1}} shop, {{2}} title, {{3}} detail | `{{1}}: {{2}} — {{3}}. Reply STOP to opt out.` |
| `win_back` | Marketing | {{1}} shop, {{2}} name, {{3}} balance | `Hi {{2}}, we miss you at {{1}}! You have {{3}} stamps waiting. Come by and collect your next one. Reply STOP to opt out.` |

Category discipline matters: utility templates used for promotion get
reclassified or the number gets restricted. Offers/win-back are
marketing and only ever go to customers who opted in **to that shop**
(checked at enqueue and again at send time).

## How it works in code

- OTP: `src/lib/whatsapp/otp.ts` — 6-digit code, HMAC-hashed in
  `otp_challenges` (service-role only, RLS deny-all), 5-min expiry,
  5 verify attempts, 30s resend cooldown, 5 sends/phone/hour,
  20 sends/IP/hour. Verified OTP mints the Stage-6 customer session.
- Utility notifications are enqueued by a database trigger on the
  loyalty ledger (migration 0007), so owner/counter/admin approvals all
  notify exactly once (`dedupe_key`).
- Queue: `src/lib/whatsapp/queue.ts` — priority auth > utility >
  marketing, atomic claim (`claim_due_messages`, SKIP LOCKED), retry
  with exponential backoff up to 5 attempts, `message_logs` audit.
- Consent: `customer_consents` per shop; marketing without consent is
  refused at enqueue and cancelled at send time if withdrawn meanwhile.
- STOP/opt-out is implemented: an inbound STOP reply handled by
  `/api/whatsapp/webhook` records the opt-out, and marketing to that
  customer is then refused at enqueue / cancelled at send. (Verify with a
  real number once MSG91 is live — see docs/TESTING.md.)
- Offer announcements exist: from `/owner/menu` an owner can announce a
  live offer (`offer_announcement` template) to customers who opted in to
  that shop. Same consent rules and per-message cost as win-back; there
  is no broadcast to non-consented customers.
