-- GQR tenant-isolation tests (PRD Part 8). Run against STAGING Supabase
-- (SQL editor or psql) AFTER migrations 0001-0007. Everything runs in one
-- transaction and ROLLBACKs — no test data survives. Any failed assertion
-- raises and aborts; reaching the final NOTICE means all passed.
--
-- Note: active shops' public catalogue (menu/rewards) is intentionally
-- world-readable, so isolation there means "cannot MODIFY", not "cannot
-- see". Customer/loyalty/consent data must be invisible cross-tenant.

begin;

create or replace function pg_temp.assert(cond boolean, msg text)
returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'FAIL: %', msg; end if;
  raise notice 'PASS: %', msg;
end $$;

-- ------------------------------------------------------------ seed (as postgres, bypasses RLS)
insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('11111111-1111-1111-1111-111111111111', 'owner-a@gqr.test', 'authenticated', 'authenticated', now(), now()),
  ('22222222-2222-2222-2222-222222222222', 'owner-b@gqr.test', 'authenticated', 'authenticated', now(), now())
on conflict (id) do nothing;

insert into public.businesses (id, slug, name, category, status) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'gqr-test-a', 'Shop A', 'food_drink', 'active'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'gqr-test-b', 'Shop B', 'salon_beauty', 'active');
insert into public.business_memberships (business_id, user_id, role) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'owner'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222', 'owner');
insert into public.business_settings (business_id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
insert into public.menu_items (id, business_id, name, price_paise) values
  ('a1111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'A item', 10000),
  ('b1111111-1111-1111-1111-111111111111', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'B service', 20000);
insert into public.loyalty_programs (id, business_id, stamps_required) values
  ('a2222222-2222-2222-2222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 5),
  ('b2222222-2222-2222-2222-222222222222', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 5);
insert into public.loyalty_rewards (id, business_id, program_id, name, stamps_cost) values
  ('a3333333-3333-3333-3333-333333333333', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a2222222-2222-2222-2222-222222222222', 'A reward', 5),
  ('b3333333-3333-3333-3333-333333333333', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b2222222-2222-2222-2222-222222222222', 'B reward', 5);
-- Shared customer (both shops) + B-only customer.
insert into public.customers (id, phone_e164, name) values
  ('c1111111-1111-1111-1111-111111111111', '+919999900001', 'Shared'),
  ('c2222222-2222-2222-2222-222222222222', '+919999900002', 'B only');
-- B balance (9) deliberately >= B reward cost (5): if cross-tenant auth
-- ever bypassed (e.g. NULL-comparison bug), request_redemption would
-- SUCCEED and the denial tests below would fail — insufficient-balance
-- errors must not be able to mask an authorization hole.
insert into public.customer_business_memberships (business_id, customer_id, stamps_balance, total_stamps_earned) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'c1111111-1111-1111-1111-111111111111', 2, 2),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'c1111111-1111-1111-1111-111111111111', 9, 9),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'c2222222-2222-2222-2222-222222222222', 9, 9);
insert into public.loyalty_transactions (business_id, customer_id, type, quantity, idempotency_key) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'c1111111-1111-1111-1111-111111111111', 'stamp_earned', 2, 'gqr-test-a-1'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'c1111111-1111-1111-1111-111111111111', 'stamp_earned', 9, 'gqr-test-b-1');
insert into public.counter_credentials (business_id, pin_hash) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'x'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'x');

-- ------------------------------------------------------------ act as Owner A
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

select pg_temp.assert(
  (select count(*) from public.customers where id = 'c2222222-2222-2222-2222-222222222222') = 0,
  'A cannot read B-only customer record');
select pg_temp.assert(
  (select count(*) from public.customer_business_memberships
   where business_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') = 0,
  'A cannot read B customer memberships/balances');
select pg_temp.assert(
  (select count(*) from public.loyalty_transactions
   where business_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') = 0,
  'A cannot read B stamp history');
select pg_temp.assert(
  (select stamps_balance from public.customer_business_memberships
   where business_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
     and customer_id = 'c1111111-1111-1111-1111-111111111111') = 2,
  'shared customer keeps separate A balance (2, not B''s 9)');
select pg_temp.assert(
  (select count(*) from public.counter_credentials) = 0,
  'counter PIN hashes invisible to owners (deny-all table)');
select pg_temp.assert(
  (select count(*) from public.otp_challenges) = 0,
  'OTP challenges invisible to owners (deny-all table)');

-- A cannot modify B's menu/reward/business (RLS: 0 rows affected).
with u as (update public.menu_items set name = 'hacked'
           where id = 'b1111111-1111-1111-1111-111111111111' returning 1)
select pg_temp.assert((select count(*) from u) = 0, 'A cannot modify B menu item');
with u as (update public.loyalty_rewards set stamps_cost = 1
           where id = 'b3333333-3333-3333-3333-333333333333' returning 1)
select pg_temp.assert((select count(*) from u) = 0, 'A cannot modify B reward');
with u as (update public.businesses set status = 'suspended'
           where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' returning 1)
select pg_temp.assert((select count(*) from u) = 0, 'A cannot modify B business');

-- A cannot insert into B (RLS with-check must raise).
do $$ begin
  insert into public.menu_items (business_id, name, price_paise)
  values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'injected', 1);
  raise exception 'FAIL: A inserted into B menu';
exception when insufficient_privilege or check_violation then
  raise notice 'PASS: A cannot insert into B menu';
end $$;

-- A cannot redeem B's reward. Balance at B (9) covers the cost (5), so the
-- ONLY acceptable failure is the authorization check itself (42501) — any
-- other error (or success) means the auth gate is broken/masked.
do $$ begin
  perform public.request_redemption(
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    'c1111111-1111-1111-1111-111111111111',
    'b3333333-3333-3333-3333-333333333333', gen_random_uuid()::text);
  raise exception 'FAIL: A redeemed B reward (auth bypass, balance covered cost)';
exception when insufficient_privilege then
  raise notice 'PASS: A cannot redeem B reward (42501 not authorized)';
end $$;

-- A cannot request stamps at B (for shared or B-only customer).
do $$ begin
  perform public.request_stamp(
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    'c2222222-2222-2222-2222-222222222222', gen_random_uuid()::text);
  raise exception 'FAIL: A requested stamp at B';
exception when insufficient_privilege then
  raise notice 'PASS: A cannot request stamp at B (42501)';
end $$;

-- A cannot read B loyalty balance via RPC.
do $$ begin
  perform public.loyalty_balance(
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    'c1111111-1111-1111-1111-111111111111');
  raise exception 'FAIL: A read B loyalty balance';
exception when insufficient_privilege then
  raise notice 'PASS: A cannot read B loyalty balance (42501)';
end $$;

-- Owner cannot change own business status (guard trigger, admin-only field).
do $$ begin
  update public.businesses set status = 'suspended'
  where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  raise exception 'FAIL: owner changed own business status';
exception when insufficient_privilege then
  raise notice 'PASS: owner cannot change own business status (guard trigger)';
end $$;

-- A cannot write into B's storage folder.
do $$ begin
  insert into storage.objects (bucket_id, name)
  values ('business-assets', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/menu/x.webp');
  raise exception 'FAIL: A wrote into B storage folder';
exception when insufficient_privilege or check_violation then
  raise notice 'PASS: A cannot overwrite B images';
end $$;

-- A cannot escalate own role or approve own shop status.
do $$ begin
  insert into public.user_roles (user_id, role)
  values ('11111111-1111-1111-1111-111111111111', 'platform_admin');
  raise exception 'FAIL: A self-granted platform_admin';
exception when insufficient_privilege or check_violation then
  raise notice 'PASS: A cannot self-grant platform_admin';
end $$;

-- ------------------------------------------------------------ act as Counter A (scoped JWT claims)
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated","gqr_counter_business_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","gqr_counter_pin_version":"1"}';
select pg_temp.assert(
  public.can_decide_loyalty('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
  and not public.can_decide_loyalty('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  'counter A can decide for A only, not B');
select pg_temp.assert(
  (select count(*) from public.customers) = 0,
  'counter A sees no customer list without pending requests');
-- Counter may decide, never create/claim customer identities or requests.
do $$ begin
  perform public.get_or_create_customer(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '+919999900099', 'Counter-made');
  raise exception 'FAIL: counter created a customer';
exception when insufficient_privilege then
  raise notice 'PASS: counter cannot get_or_create_customer (42501)';
end $$;
do $$ begin
  perform public.request_stamp(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'c1111111-1111-1111-1111-111111111111', gen_random_uuid()::text);
  raise exception 'FAIL: counter requested a stamp';
exception when insufficient_privilege then
  raise notice 'PASS: counter cannot request_stamp (42501)';
end $$;

-- ------------------------------------------------------------ act as shared Customer
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"c1111111-1111-1111-1111-111111111111","role":"authenticated","gqr_customer_id":"c1111111-1111-1111-1111-111111111111","gqr_customer_session_version":"1"}';
select pg_temp.assert(
  (select count(*) from public.customers) = 1,
  'customer sees only own customer row');
select pg_temp.assert(
  (select count(distinct business_id) from public.customer_business_memberships) = 2,
  'customer sees own cards at both shops, balances separate');
select pg_temp.assert(
  (select count(*) from public.loyalty_transactions
   where customer_id = 'c2222222-2222-2222-2222-222222222222') = 0,
  'customer cannot read another customer''s ledger');
-- Customer cannot act for another customer (request/balance), even at a
-- shop where that other customer has enough stamps.
do $$ begin
  perform public.request_stamp(
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    'c2222222-2222-2222-2222-222222222222', gen_random_uuid()::text);
  raise exception 'FAIL: customer requested stamp for another customer';
exception when insufficient_privilege then
  raise notice 'PASS: customer cannot request stamp for another (42501)';
end $$;
do $$ begin
  perform public.request_redemption(
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    'c2222222-2222-2222-2222-222222222222',
    'b3333333-3333-3333-3333-333333333333', gen_random_uuid()::text);
  raise exception 'FAIL: customer redeemed for another customer';
exception when insufficient_privilege then
  raise notice 'PASS: customer cannot redeem for another (42501)';
end $$;
do $$ begin
  perform public.loyalty_balance(
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    'c2222222-2222-2222-2222-222222222222');
  raise exception 'FAIL: customer read another customer''s balance';
exception when insufficient_privilege then
  raise notice 'PASS: customer cannot read another''s balance (42501)';
end $$;

-- ------------------------------------------------------------ anon
reset role;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select pg_temp.assert(
  (select count(*) from public.customers) = 0
  and (select count(*) from public.loyalty_transactions) = 0
  and (select count(*) from public.message_queue) = 0,
  'anon sees no customer/loyalty/message data');
select pg_temp.assert(
  (select count(*) from public.menu_items
   where business_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') = 1,
  'anon can read active shop public menu (intended)');
-- Anon cannot execute loyalty RPCs at all (execute revoked from anon).
do $$ begin
  perform public.request_stamp(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'c1111111-1111-1111-1111-111111111111', gen_random_uuid()::text);
  raise exception 'FAIL: anon executed request_stamp';
exception when insufficient_privilege then
  raise notice 'PASS: anon cannot execute request_stamp (42501)';
end $$;
do $$ begin
  perform public.get_or_create_customer(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '+919999900098', 'Anon-made');
  raise exception 'FAIL: anon executed get_or_create_customer';
exception when insufficient_privilege then
  raise notice 'PASS: anon cannot execute get_or_create_customer (42501)';
end $$;
do $$ begin
  perform public.approve_stamp('c1111111-1111-1111-1111-111111111111');
  raise exception 'FAIL: anon executed approve_stamp';
exception when insufficient_privilege then
  raise notice 'PASS: anon cannot execute approve_stamp (42501)';
end $$;

reset role;
-- None of the denied attempts above created requests/redemptions/customers.
select pg_temp.assert(
  (select count(*) from public.stamp_requests
   where business_id in ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                         'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')) = 0
  and (select count(*) from public.reward_redemptions
   where business_id in ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                         'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')) = 0
  and (select count(*) from public.customers
       where phone_e164 in ('+919999900098', '+919999900099')) = 0,
  'denied cross-tenant/counter/anon attempts created no rows');
rollback;
-- Reaching here with only PASS notices = isolation holds. No data kept.
