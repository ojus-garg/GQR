# GQR demo data — seed, test script, removal

Two fictional, fully-loaded businesses so you can demo and test GQR
end-to-end without onboarding a real shop first. Everything is clearly
labelled demo; no real business, person, or phone number is used
(phones are `+91 99999 00xxx`).

## Run the seed

Prerequisite: migrations `0001`–`0007` applied (see
[`DEPLOYMENT.md`](DEPLOYMENT.md)).

1. Supabase dashboard → **SQL Editor** → **New query**.
2. Paste the whole of [`supabase/seed-demo.sql`](../supabase/seed-demo.sql)
   and **Run**.
3. The verification query at the end should show 2 rows, both `active`.

Re-running is safe: if the demo slugs already exist, the seed skips
itself with a notice instead of duplicating or resetting data. To start
over, run the cleanup block at the bottom of the seed file first, then
re-run the seed.

## What you get

| | Café | Salon |
|---|---|---|
| Name | Demo Brew Café | Demo Glow Salon |
| Public page | `/shop/demo-brew-cafe` | `/shop/demo-glow-salon` |
| Counter login | `/counter?shop=demo-brew-cafe` | `/counter?shop=demo-glow-salon` |
| Counter PIN | `1234` | `5678` |
| Catalogue | 11 items, 3 categories, veg/non-veg, bestsellers, 1 sold out | 9 services, 3 categories, no veg flags |
| Featured | Masala Cold Coffee (today's special) | HydraGlow Facial (featured service) |
| Offers | Happy Hours, B1G1 Muffins | First Visit, Festive Glow Week |
| Loyalty | 8 stamps = free cold coffee; 5 = free muffin | 6 stamps = free haircut; 4 = free head massage |
| Stamp rule | Max 2/day, 1-hour gap | Max 1/day |
| Hours | 8 AM–10 PM daily | 10 AM–8 PM, closed Mondays |

Both shops have an active founding subscription (so auto-expire never
touches them), 12 demo customers each (the same 12 fictional people at
both shops, with **separate balances** per shop), stamp history spread
over past weeks, a few already-redeemed rewards, and mixed marketing
consents (~2/3 opted in). Top café customer Aarav Mehta
(`+919999900001`) sits at 7/8 stamps — one stamp from a free coffee,
which makes him perfect for the redeem test below. Kavita Verma
(`+919999900012`) is at 4/8 café and 9 earned / 3 balance at the salon.

Note: the seed creates **no owner login** for the demo shops (that needs
a real auth user). Platform admin can see and manage them in `/admin`.
To also see them in the owner dashboard, attach your own account after
signing up in the app — run in SQL Editor, replacing the email:

```sql
insert into public.business_memberships (business_id, user_id, role)
select b.id, u.id, 'owner'
from public.businesses b, auth.users u
where b.slug in ('demo-brew-cafe','demo-glow-salon')
  and u.email = 'you@example.com'
on conflict (business_id, user_id) do nothing;
```

## Test script (scan → stamp → approve → redeem)

You need two screens: your phone (customer) and any browser (counter).
Customer login needs WhatsApp OTP, so until MSG91 is live use the
local dev login (`GQR_DEV_CUSTOMER_LOGIN=1`, local only — never on the
deployed site) or test the customer side after MSG91 onboarding.

1. **Menu**: open `/shop/demo-brew-cafe` — check cover/info, offers,
   today's special, categories, veg marks, sold-out fries, hours with
   today highlighted. Repeat for the salon (services, no veg marks,
   closed Monday).
2. **Counter**: open `/counter?shop=demo-brew-cafe` on the second
   screen, log in with PIN `1234`, tap the sound/wake-lock priming
   button. Leave it open.
3. **Stamp**: on the phone, log in as Aarav (`+919999900001`), open the
   café page, tap **Get Stamp**. The request should appear on the
   counter screen within seconds, with sound.
4. **Approve**: tap **Approve** on the counter. Aarav's card goes
   7 → 8 stamps and the free-coffee reward unlocks.
5. **Rules**: tap **Get Stamp** again immediately — it must be refused
   (1-hour gap) with a clear message. At the salon, a second stamp the
   same day must be refused (1/day).
6. **Redeem**: as Aarav, request the free cold coffee reward; approve
   it on the counter; balance drops 8 → 0 and history shows both the
   earned and redeemed ledger rows.
7. **My Cards**: open `/my-cards` as Aarav — café and salon cards with
   different balances; toggle marketing consent off for one shop and
   confirm the other is unchanged.
8. **Expiry**: request a stamp and ignore it on the counter for
   5 minutes — it expires and can no longer be approved.
9. **Isolation spot-check**: counter logged into the café must never
   see salon requests (and vice versa). Full suite:
   `supabase/tests/isolation.sql`.

## Remove the demo data

Uncomment and run the cleanup block at the bottom of
`supabase/seed-demo.sql` in the SQL Editor. It deletes both demo
businesses (cascading catalogue, customers' memberships, ledger,
consents, PINs, subscriptions) and the 12 fictional customers, in an
order that respects the immutable-ledger trigger and reward
foreign keys. Real shops/customers are untouched — everything is
matched by demo slug / `+9199999000%` phone prefix.

Do this before onboarding real shops on the same project, so demo data
never mixes with production numbers.
