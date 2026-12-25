-- GQR Stage 4: loyalty engine. Apply after 0001-0003.
--
-- Authorization design (Stage 5/6 plug in here, no schema change needed):
--   * Owner/manager (business_memberships) and platform admin can decide
--     (approve/reject) requests today — the owner dashboard is the counter
--     fallback until Stage 5.
--   * Stage 5 counter: PIN verified server-side, then a short-lived scoped
--     JWT is minted with claim  gqr_counter_business_id = <business uuid>.
--     can_decide_loyalty() already honours that claim and ONLY that
--     business. No table policies are opened for counter; RPCs are the door.
--   * Stage 6 customer: WhatsApp-OTP verified server-side, then a session
--     JWT with claim gqr_customer_id = <customer uuid>. request_* RPCs
--     already honour it, scoped to that customer only.
--   * Trusted server code (service_role) may call request_*/get_or_create
--     after its own OTP/PIN verification. auth.role() identifies it.
-- Balances: customer_business_memberships.stamps_balance is a derived
-- cache maintained ONLY inside these transactional RPCs, always paired
-- with an immutable loyalty_transactions ledger row. Direct client writes
-- remain denied by RLS (no write policies from 0001).

-- ------------------------------------------------------------ auth helpers
create or replace function public.jwt_claim(p_key text)
returns text language sql stable set search_path = public as $$
  select nullif(auth.jwt() ->> p_key, '');
$$;

create or replace function public.is_service_role()
returns boolean language sql stable set search_path = public as $$
  select coalesce(auth.role(), '') = 'service_role';
$$;

-- Who may approve/reject for a business: admin, member, or Stage-5 counter
-- session scoped to exactly this business.
create or replace function public.can_decide_loyalty(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.is_platform_admin(), false)
      or coalesce(public.is_business_member(p_business_id), false)
      or coalesce(public.jwt_claim('gqr_counter_business_id')
                  = p_business_id::text, false);
$$;

-- Who may create a request for a customer: admin, member (manual/counter
-- fallback), the customer themselves (Stage-6 claim), or trusted server.
create or replace function public.can_request_for_customer(
  p_business_id uuid, p_customer_id uuid
) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.is_service_role(), false)
      or coalesce(public.can_decide_loyalty(p_business_id), false)
      or coalesce(public.jwt_claim('gqr_customer_id')
                  = p_customer_id::text, false);
$$;

-- ------------------------------------------------- integrity: reward/program
create or replace function public.guard_reward_refs()
returns trigger language plpgsql set search_path = public as $$
begin
  if not exists (
    select 1 from public.loyalty_programs
    where id = new.program_id and business_id = new.business_id
  ) then
    raise exception 'reward program does not belong to this business';
  end if;
  return new;
end $$;
drop trigger if exists loyalty_rewards_guard_refs on public.loyalty_rewards;
create trigger loyalty_rewards_guard_refs
  before insert or update on public.loyalty_rewards
  for each row execute function public.guard_reward_refs();

-- Ledger is append-only for everyone, service role included. Corrections
-- are new 'stamp_adjusted' rows. (Hard-deleting a business/customer with
-- ledger history will fail on purpose; use soft delete / anonymise.)
create or replace function public.guard_ledger_immutable()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'loyalty_transactions is immutable; add an adjustment row';
end $$;
drop trigger if exists loyalty_tx_immutable on public.loyalty_transactions;
create trigger loyalty_tx_immutable
  before update or delete on public.loyalty_transactions
  for each row execute function public.guard_ledger_immutable();

-- At most one pending request per customer per business (stale ones are
-- expired inside the request RPCs before insert).
create unique index if not exists stamp_requests_one_pending_idx
  on public.stamp_requests (business_id, customer_id) where status = 'pending';
create unique index if not exists reward_redemptions_one_pending_idx
  on public.reward_redemptions (business_id, customer_id) where status = 'pending';

-- ------------------------------------------------------- derived balance
create or replace function public.loyalty_balance(
  p_business_id uuid, p_customer_id uuid
) returns int language plpgsql stable security definer set search_path = public as $$
begin
  if public.can_request_for_customer(p_business_id, p_customer_id) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return (select coalesce(sum(quantity), 0)::int
          from public.loyalty_transactions
          where business_id = p_business_id and customer_id = p_customer_id);
end $$;

-- security_invoker: underlying RLS (member/admin read) applies to caller.
create or replace view public.customer_loyalty_balances
with (security_invoker = true) as
select
  cbm.business_id,
  cbm.customer_id,
  c.name as customer_name,
  c.phone_e164,
  cbm.stamps_balance,
  cbm.total_stamps_earned,
  cbm.last_visit_at,
  coalesce(tx.ledger_balance, 0) as ledger_balance
from public.customer_business_memberships cbm
join public.customers c on c.id = cbm.customer_id
left join (
  select business_id, customer_id, sum(quantity) as ledger_balance
  from public.loyalty_transactions group by business_id, customer_id
) tx on tx.business_id = cbm.business_id and tx.customer_id = cbm.customer_id;
revoke all on public.customer_loyalty_balances from public, anon;
grant select on public.customer_loyalty_balances
  to authenticated, service_role;

-- ------------------------------------------------------- customer identity
-- Get-or-create the platform customer by phone and join them to the
-- business (separate balance per business). Caller: member/admin adding a
-- customer manually, or trusted server after OTP verification (Stage 6).
-- Deliberately NOT can_decide_loyalty(): counter sessions (0005) may decide
-- requests but must never create/claim customer identities.
-- Name is set ONLY when the customer row is newly created; an existing
-- customer's name is never touched here (no name-poisoning by any shop).
create or replace function public.get_or_create_customer(
  p_business_id uuid, p_phone_e164 text, p_name text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_customer_id uuid;
begin
  if p_business_id is null then raise exception 'business id is required'; end if;
  if coalesce(trim(p_phone_e164), '') = '' then
    raise exception 'phone is required';
  end if;
  if public.is_service_role() is not true
     and public.is_platform_admin() is not true
     and public.is_business_member(p_business_id) is not true then
    raise exception 'not authorized for this business' using errcode = '42501';
  end if;
  if trim(p_phone_e164) !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'phone must be E.164';
  end if;
  if char_length(trim(coalesce(p_name, ''))) > 80 then
    raise exception 'name must be at most 80 characters';
  end if;
  if not exists (select 1 from public.businesses
                 where id = p_business_id and deleted_at is null) then
    raise exception 'business not found';
  end if;
  insert into public.customers (phone_e164, name)
  values (trim(p_phone_e164), nullif(trim(coalesce(p_name, '')), ''))
  on conflict (phone_e164) do nothing
  returning id into v_customer_id;
  if v_customer_id is null then
    select id into v_customer_id from public.customers
    where phone_e164 = trim(p_phone_e164);
  end if;
  insert into public.customer_business_memberships (business_id, customer_id)
  values (p_business_id, v_customer_id)
  on conflict (business_id, customer_id) do nothing;
  return v_customer_id;
end $$;

-- ------------------------------------------------------------ eligibility
-- Shared by request + approve (re-checked at approval so a queue of
-- requests can never beat the daily cap / gap). Day boundary: Asia/Kolkata.
create or replace function public.assert_stamp_eligible(
  p_business_id uuid, p_customer_id uuid
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_max int; v_gap int; v_today int; v_last timestamptz;
  v_category public.business_category;
begin
  select max_stamps_per_day, min_stamp_gap_minutes into v_max, v_gap
  from public.business_settings where business_id = p_business_id;
  if v_max is null or v_gap is null then
    -- Settings row missing: fall back to the category defaults used at
    -- onboarding (food 2/day + 60min gap; salon 1/day + no gap), not a
    -- blanket food default that would over-allow salon stamps.
    select category into v_category from public.businesses
    where id = p_business_id;
    v_max := coalesce(v_max, case when v_category = 'salon_beauty' then 1 else 2 end);
    v_gap := coalesce(v_gap, case when v_category = 'salon_beauty' then 0 else 60 end);
  end if;
  select count(*), max(created_at) into v_today, v_last
  from public.loyalty_transactions
  where business_id = p_business_id and customer_id = p_customer_id
    and type = 'stamp_earned'
    and (created_at at time zone 'Asia/Kolkata')::date
        = (now() at time zone 'Asia/Kolkata')::date;
  if v_today >= v_max then
    raise exception 'daily stamp limit reached (% per day); try tomorrow', v_max;
  end if;
  select max(created_at) into v_last
  from public.loyalty_transactions
  where business_id = p_business_id and customer_id = p_customer_id
    and type = 'stamp_earned';
  if v_gap > 0 and v_last is not null
     and v_last + make_interval(mins => v_gap) > now() then
    raise exception 'too soon for another stamp; next eligible at %',
      to_char(v_last + make_interval(mins => v_gap) at time zone 'Asia/Kolkata',
              'HH24:MI');
  end if;
end $$;

create or replace function public.assert_loyalty_open(p_business_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.is_active_business(p_business_id) is not true then
    raise exception 'business is not active';
  end if;
  if not coalesce((select loyalty_enabled from public.business_settings
                   where business_id = p_business_id), true) then
    raise exception 'loyalty is disabled for this business';
  end if;
  if not exists (select 1 from public.loyalty_programs
                 where business_id = p_business_id and is_active) then
    raise exception 'loyalty program is not active';
  end if;
end $$;

-- ---------------------------------------------------------- stamp requests
create or replace function public.request_stamp(
  p_business_id uuid, p_customer_id uuid, p_idempotency_key text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_existing public.stamp_requests%rowtype;
  v_last_rejected timestamptz;
begin
  if p_business_id is null or p_customer_id is null then
    raise exception 'business id and customer id are required';
  end if;
  if public.can_request_for_customer(p_business_id, p_customer_id) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if coalesce(trim(p_idempotency_key), '') = '' then
    raise exception 'idempotency key required';
  end if;
  -- Replay of the same request returns the original, never a second one.
  select * into v_existing from public.stamp_requests
  where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.business_id <> p_business_id
       or v_existing.customer_id <> p_customer_id then
      raise exception 'idempotency key already used for another request';
    end if;
    return v_existing.id;
  end if;
  perform public.assert_loyalty_open(p_business_id);
  -- Join on first use (balance stays per-business).
  insert into public.customer_business_memberships (business_id, customer_id)
  values (p_business_id, p_customer_id)
  on conflict (business_id, customer_id) do nothing;
  -- Expire stale pending, then reuse a live pending instead of stacking.
  update public.stamp_requests set status = 'expired', decided_at = now()
  where business_id = p_business_id and customer_id = p_customer_id
    and status = 'pending' and expires_at <= now();
  select id into v_id from public.stamp_requests
  where business_id = p_business_id and customer_id = p_customer_id
    and status = 'pending';
  if v_id is not null then return v_id; end if;
  -- Reject cooldown: a just-rejected customer cannot immediately re-request
  -- (counter said no; spamming the queue must not wear them down).
  select max(decided_at) into v_last_rejected from public.stamp_requests
  where business_id = p_business_id and customer_id = p_customer_id
    and status = 'rejected';
  if v_last_rejected is not null
     and v_last_rejected + interval '10 minutes' > now() then
    raise exception 'stamp request was just rejected; try again after %',
      to_char((v_last_rejected + interval '10 minutes')
              at time zone 'Asia/Kolkata', 'HH24:MI');
  end if;
  perform public.assert_stamp_eligible(p_business_id, p_customer_id);
  begin
    insert into public.stamp_requests
      (business_id, customer_id, idempotency_key, expires_at)
    values (p_business_id, p_customer_id, p_idempotency_key,
            now() + interval '5 minutes')
    returning id into v_id;
  exception when unique_violation then
    -- Concurrent duplicate (same idempotency key, or the one-pending index):
    -- return the winner's row instead of erroring the customer.
    select * into v_existing from public.stamp_requests
    where idempotency_key = p_idempotency_key;
    if v_existing.id is not null then
      if v_existing.business_id <> p_business_id
         or v_existing.customer_id <> p_customer_id then
        raise exception 'idempotency key already used for another request';
      end if;
      return v_existing.id;
    end if;
    select id into v_id from public.stamp_requests
    where business_id = p_business_id and customer_id = p_customer_id
      and status = 'pending';
    if v_id is null then raise; end if;
  end;
  return v_id;
end $$;

-- Returns the resulting status ('approved' | 'expired'). Expiry must NOT
-- raise after the UPDATE: the exception would roll the expiry back and the
-- request would stay pending forever. Callers must check the return value.
create or replace function public.approve_stamp(p_request_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_req public.stamp_requests%rowtype;
begin
  if p_request_id is null then raise exception 'request id is required'; end if;
  select * into v_req from public.stamp_requests
  where id = p_request_id for update;
  if v_req.id is null then raise exception 'stamp request not found'; end if;
  if public.can_decide_loyalty(v_req.business_id) is not true then
    raise exception 'not authorized to decide for this business'
      using errcode = '42501';
  end if;
  if v_req.status = 'approved' then return 'approved'; end if; -- replay
  if v_req.status <> 'pending' then
    raise exception 'request already %', v_req.status;
  end if;
  if v_req.expires_at <= now() then
    update public.stamp_requests
    set status = 'expired', decided_at = now() where id = p_request_id;
    return 'expired';
  end if;
  perform public.assert_loyalty_open(v_req.business_id);
  perform public.assert_stamp_eligible(v_req.business_id, v_req.customer_id);
  update public.stamp_requests
  set status = 'approved', decided_at = now() where id = p_request_id;
  insert into public.loyalty_transactions
    (business_id, customer_id, type, quantity, stamp_request_id, idempotency_key)
  values (v_req.business_id, v_req.customer_id, 'stamp_earned', 1,
          p_request_id, 'stamp:' || p_request_id::text)
  on conflict (idempotency_key) do nothing;
  update public.customer_business_memberships
  set stamps_balance = stamps_balance + 1,
      total_stamps_earned = total_stamps_earned + 1,
      last_visit_at = now()
  where business_id = v_req.business_id and customer_id = v_req.customer_id;
  return 'approved';
end $$;

create or replace function public.reject_stamp(p_request_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_req public.stamp_requests%rowtype;
begin
  if p_request_id is null then raise exception 'request id is required'; end if;
  select * into v_req from public.stamp_requests
  where id = p_request_id for update;
  if v_req.id is null then raise exception 'stamp request not found'; end if;
  if public.can_decide_loyalty(v_req.business_id) is not true then
    raise exception 'not authorized to decide for this business'
      using errcode = '42501';
  end if;
  if v_req.status in ('rejected', 'expired') then return; end if;
  if v_req.status = 'approved' then
    raise exception 'request already approved';
  end if;
  update public.stamp_requests
  set status = case when expires_at <= now() then 'expired'::public.stamp_request_status
                    else 'rejected'::public.stamp_request_status end,
      decided_at = now()
  where id = p_request_id;
end $$;

-- ------------------------------------------------------------- redemptions
-- NOTE: loyalty_rewards.validity_days is stored/displayed but not enforced
-- yet — its meaning (days after unlocking vs after earning) needs a product
-- decision before it can gate redemption honestly. Flagged in README.
create or replace function public.request_redemption(
  p_business_id uuid, p_customer_id uuid, p_reward_id uuid,
  p_idempotency_key text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_existing public.reward_redemptions%rowtype;
  v_pending public.reward_redemptions%rowtype;
  v_reward public.loyalty_rewards%rowtype; v_balance int;
begin
  if p_business_id is null or p_customer_id is null or p_reward_id is null then
    raise exception 'business id, customer id and reward id are required';
  end if;
  if public.can_request_for_customer(p_business_id, p_customer_id) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if coalesce(trim(p_idempotency_key), '') = '' then
    raise exception 'idempotency key required';
  end if;
  select * into v_existing from public.reward_redemptions
  where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.business_id <> p_business_id
       or v_existing.customer_id <> p_customer_id
       or v_existing.reward_id <> p_reward_id then
      raise exception 'idempotency key already used for another request';
    end if;
    return v_existing.id;
  end if;
  perform public.assert_loyalty_open(p_business_id);
  insert into public.customer_business_memberships (business_id, customer_id)
  values (p_business_id, p_customer_id)
  on conflict (business_id, customer_id) do nothing;
  -- Expire stale pending first, then: a live pending for the SAME reward is
  -- returned (idempotent); for a DIFFERENT reward it is a clear error, not
  -- a silent return of the other reward's redemption.
  update public.reward_redemptions set status = 'expired', decided_at = now()
  where business_id = p_business_id and customer_id = p_customer_id
    and status = 'pending' and expires_at <= now();
  select * into v_pending from public.reward_redemptions
  where business_id = p_business_id and customer_id = p_customer_id
    and status = 'pending';
  if v_pending.id is not null then
    if v_pending.reward_id <> p_reward_id then
      raise exception 'another reward redemption is already pending; '
        'wait for it to be decided or expire before requesting a different reward';
    end if;
    return v_pending.id;
  end if;
  select * into v_reward from public.loyalty_rewards
  where id = p_reward_id and business_id = p_business_id
    and is_active and deleted_at is null;
  if v_reward.id is null then raise exception 'reward not available'; end if;
  select stamps_balance into v_balance
  from public.customer_business_memberships
  where business_id = p_business_id and customer_id = p_customer_id
  for update;
  if coalesce(v_balance, 0) < v_reward.stamps_cost then
    raise exception 'not enough stamps: % of %', coalesce(v_balance, 0),
      v_reward.stamps_cost;
  end if;
  begin
    insert into public.reward_redemptions
      (business_id, customer_id, reward_id, stamps_cost_snapshot,
       idempotency_key, expires_at)
    values (p_business_id, p_customer_id, p_reward_id, v_reward.stamps_cost,
            p_idempotency_key, now() + interval '5 minutes')
    returning id into v_id;
  exception when unique_violation then
    -- Concurrent duplicate: return the winner if it is the same request;
    -- a different pending reward is the same clear error as above.
    select * into v_existing from public.reward_redemptions
    where idempotency_key = p_idempotency_key;
    if v_existing.id is not null then
      if v_existing.business_id <> p_business_id
         or v_existing.customer_id <> p_customer_id
         or v_existing.reward_id <> p_reward_id then
        raise exception 'idempotency key already used for another request';
      end if;
      return v_existing.id;
    end if;
    select * into v_pending from public.reward_redemptions
    where business_id = p_business_id and customer_id = p_customer_id
      and status = 'pending';
    if v_pending.id is null then raise; end if;
    if v_pending.reward_id <> p_reward_id then
      raise exception 'another reward redemption is already pending; '
        'wait for it to be decided or expire before requesting a different reward';
    end if;
    return v_pending.id;
  end;
  return v_id;
end $$;

-- Returns the resulting status ('approved' | 'expired'); expiry commits
-- instead of raising (which would roll the expiry update back). The cost
-- charged is the snapshot from request time, and a reward deactivated
-- after the request is still honoured for that pending redemption.
create or replace function public.approve_redemption(p_redemption_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_red public.reward_redemptions%rowtype;
  v_cost int; v_balance int;
begin
  if p_redemption_id is null then raise exception 'redemption id is required'; end if;
  select * into v_red from public.reward_redemptions
  where id = p_redemption_id for update;
  if v_red.id is null then raise exception 'redemption not found'; end if;
  if public.can_decide_loyalty(v_red.business_id) is not true then
    raise exception 'not authorized to decide for this business'
      using errcode = '42501';
  end if;
  if v_red.status = 'approved' then return 'approved'; end if; -- no double redeem
  if v_red.status <> 'pending' then
    raise exception 'redemption already %', v_red.status;
  end if;
  if v_red.expires_at <= now() then
    update public.reward_redemptions
    set status = 'expired', decided_at = now() where id = p_redemption_id;
    return 'expired';
  end if;
  perform public.assert_loyalty_open(v_red.business_id);
  select coalesce(v_red.stamps_cost_snapshot, stamps_cost) into v_cost
  from public.loyalty_rewards
  where id = v_red.reward_id and business_id = v_red.business_id;
  if v_cost is null then raise exception 'reward no longer available'; end if;
  select stamps_balance into v_balance
  from public.customer_business_memberships
  where business_id = v_red.business_id and customer_id = v_red.customer_id
  for update;
  if coalesce(v_balance, 0) < v_cost then
    raise exception 'not enough stamps: % of %', coalesce(v_balance, 0), v_cost;
  end if;
  update public.reward_redemptions
  set status = 'approved', decided_at = now(), stamps_spent = v_cost
  where id = p_redemption_id;
  insert into public.loyalty_transactions
    (business_id, customer_id, type, quantity, redemption_id, reward_id,
     idempotency_key)
  values (v_red.business_id, v_red.customer_id, 'stamp_redeemed', -v_cost,
          p_redemption_id, v_red.reward_id,
          'redeem:' || p_redemption_id::text)
  on conflict (idempotency_key) do nothing;
  update public.customer_business_memberships
  set stamps_balance = stamps_balance - v_cost, last_visit_at = now()
  where business_id = v_red.business_id and customer_id = v_red.customer_id;
  return 'approved';
end $$;

create or replace function public.reject_redemption(p_redemption_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_red public.reward_redemptions%rowtype;
begin
  if p_redemption_id is null then raise exception 'redemption id is required'; end if;
  select * into v_red from public.reward_redemptions
  where id = p_redemption_id for update;
  if v_red.id is null then raise exception 'redemption not found'; end if;
  if public.can_decide_loyalty(v_red.business_id) is not true then
    raise exception 'not authorized to decide for this business'
      using errcode = '42501';
  end if;
  if v_red.status in ('rejected', 'expired', 'cancelled') then return; end if;
  if v_red.status = 'approved' then
    raise exception 'redemption already approved';
  end if;
  update public.reward_redemptions
  set status = case when expires_at <= now() then 'expired'::public.redemption_status
                    else 'rejected'::public.redemption_status end,
      decided_at = now()
  where id = p_redemption_id;
end $$;

-- ------------------------------------------------------- manual adjustment
-- Owner/admin correction path (e.g. stamp given at counter while offline).
-- Always a ledger row with a note; balance can never go negative.
create or replace function public.adjust_stamps(
  p_business_id uuid, p_customer_id uuid, p_quantity int,
  p_note text, p_idempotency_key text
) returns void language plpgsql security definer set search_path = public as $$
declare v_balance int; v_existing public.loyalty_transactions%rowtype;
begin
  if p_business_id is null or p_customer_id is null then
    raise exception 'business id and customer id are required';
  end if;
  if public.is_platform_admin() is not true
     and public.is_business_member(p_business_id) is not true then
    raise exception 'owner/admin only' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity = 0 or abs(p_quantity) > 100 then
    raise exception 'invalid adjustment quantity';
  end if;
  if coalesce(trim(p_note), '') = '' then
    raise exception 'adjustment note required';
  end if;
  if coalesce(trim(p_idempotency_key), '') = '' then
    raise exception 'idempotency key required';
  end if;
  -- Replay is only a replay if it is the SAME adjustment; a reused key for
  -- a different business/customer/quantity is an error, never a silent no-op.
  select * into v_existing from public.loyalty_transactions
  where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.business_id <> p_business_id
       or v_existing.customer_id <> p_customer_id
       or v_existing.quantity <> p_quantity
       or v_existing.type <> 'stamp_adjusted' then
      raise exception 'idempotency key already used for a different adjustment';
    end if;
    return;
  end if;
  insert into public.customer_business_memberships (business_id, customer_id)
  values (p_business_id, p_customer_id)
  on conflict (business_id, customer_id) do nothing;
  select stamps_balance into v_balance
  from public.customer_business_memberships
  where business_id = p_business_id and customer_id = p_customer_id
  for update;
  if coalesce(v_balance, 0) + p_quantity < 0 then
    raise exception 'adjustment would make balance negative';
  end if;
  begin
    insert into public.loyalty_transactions
      (business_id, customer_id, type, quantity, idempotency_key, note)
    values (p_business_id, p_customer_id, 'stamp_adjusted', p_quantity,
            p_idempotency_key, trim(p_note));
  exception when unique_violation then
    select * into v_existing from public.loyalty_transactions
    where idempotency_key = p_idempotency_key;
    if v_existing.id is not null
       and v_existing.business_id = p_business_id
       and v_existing.customer_id = p_customer_id
       and v_existing.quantity = p_quantity
       and v_existing.type = 'stamp_adjusted' then
      return; -- concurrent identical replay; winner already applied it
    end if;
    raise exception 'idempotency key already used for a different adjustment';
  end;
  update public.customer_business_memberships
  set stamps_balance = stamps_balance + p_quantity,
      total_stamps_earned = total_stamps_earned + greatest(p_quantity, 0)
  where business_id = p_business_id and customer_id = p_customer_id;
end $$;

-- ------------------------------------------------------------- housekeeping
-- For a future cron/worker; inline expiry in RPCs covers correctness.
create or replace function public.expire_stale_loyalty_requests()
returns int language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  with a as (
    update public.stamp_requests set status = 'expired', decided_at = now()
    where status = 'pending' and expires_at <= now() returning 1
  ), b as (
    update public.reward_redemptions set status = 'expired', decided_at = now()
    where status = 'pending' and expires_at <= now() returning 1
  )
  select (select count(*) from a) + (select count(*) from b) into v_count;
  return v_count;
end $$;

-- ------------------------------------------------------------------- grants
-- RPCs: authenticated (checks inside) + service_role. Never anon/public.
do $$
declare fn text;
begin
  foreach fn in array array[
    'public.get_or_create_customer(uuid, text, text)',
    'public.request_stamp(uuid, uuid, text)',
    'public.approve_stamp(uuid)',
    'public.reject_stamp(uuid)',
    'public.request_redemption(uuid, uuid, uuid, text)',
    'public.approve_redemption(uuid)',
    'public.reject_redemption(uuid)',
    'public.adjust_stamps(uuid, uuid, int, text, text)',
    'public.loyalty_balance(uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end $$;
revoke all on function public.expire_stale_loyalty_requests() from public, anon, authenticated;
grant execute on function public.expire_stale_loyalty_requests() to service_role;
-- Internal helpers: no direct client execute (RLS/RPC internals still work
-- because security-definer callers run as the function owner).
revoke all on function public.assert_stamp_eligible(uuid, uuid) from public, anon, authenticated;
revoke all on function public.assert_loyalty_open(uuid) from public, anon, authenticated;
-- can_decide/can_request: authenticated may execute (they only answer about
-- the caller's own membership/claims, and isolation tests call them
-- directly); anon/public may not. No RLS policy calls them directly.
revoke all on function public.can_decide_loyalty(uuid) from public, anon;
grant execute on function public.can_decide_loyalty(uuid)
  to authenticated, service_role;
revoke all on function public.can_request_for_customer(uuid, uuid) from public, anon;
grant execute on function public.can_request_for_customer(uuid, uuid)
  to authenticated, service_role;
-- jwt_claim/is_service_role: only ever called from inside security-definer
-- functions (which run as owner), so no client role needs execute.
revoke all on function public.jwt_claim(text) from public, anon, authenticated;
grant execute on function public.jwt_claim(text) to service_role;
revoke all on function public.is_service_role() from public, anon, authenticated;
grant execute on function public.is_service_role() to service_role;
