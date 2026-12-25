-- GQR Stage 5: counter PIN auth + realtime approval queue. Apply after 0001-0004.
--
-- Counter session design (from 0004): PIN verified server-side, then the
-- app server mints a short-lived HS256 JWT signed with the project's JWT
-- secret (SUPABASE_JWT_SECRET, server-only env) carrying:
--   role = 'authenticated', aud = 'authenticated',
--   sub = <business uuid>  (a uuid so auth.uid() never errors; it is NOT
--                           a user id and matches no membership/role row)
--   gqr_counter_business_id = <business uuid>
--   gqr_counter_pin_version = <counter_credentials.pin_version at login>
-- pin_version is bumped on every PIN set/disable, so changing or disabling
-- the PIN revokes all live counter sessions immediately (checked in
-- is_counter_for_business below, which gates reads AND decide RPCs).
-- The PIN hash itself never leaves Postgres: set/verify happen inside
-- security-definer RPCs; counter_credentials still has no client policies.

-- ------------------------------------------------------------- pin version
alter table public.counter_credentials
  add column if not exists pin_version int not null default 1
    check (pin_version >= 1);

-- ------------------------------------------- counter identity (claim check)
-- True only for a counter JWT scoped to exactly this business whose PIN
-- version is still current and whose credential is active.
create or replace function public.is_counter_for_business(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(exists (
    select 1 from public.counter_credentials cc
    join public.businesses b on b.id = cc.business_id
    where cc.business_id = p_business_id
      and cc.is_active
      -- Suspending/expiring/deleting the shop kills live counter sessions,
      -- not just future logins.
      and b.status = 'active' and b.deleted_at is null
      and public.jwt_claim('gqr_counter_business_id') = p_business_id::text
      and public.jwt_claim('gqr_counter_pin_version') = cc.pin_version::text
  ), false);
$$;

-- Stage 4's can_decide_loyalty honoured the bare business claim; tighten it
-- to the version-checked helper so PIN change/disable revokes sessions.
create or replace function public.can_decide_loyalty(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.is_platform_admin(), false)
      or coalesce(public.is_business_member(p_business_id), false)
      or coalesce(public.is_counter_for_business(p_business_id), false);
$$;

-- Least privilege fix: counter sessions may DECIDE requests, never create
-- them or read balances. (0004 routed can_request through can_decide,
-- which would have let a counter mint stamp requests for any customer.)
create or replace function public.can_request_for_customer(
  p_business_id uuid, p_customer_id uuid
) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.is_service_role(), false)
      or coalesce(public.is_platform_admin(), false)
      or coalesce(public.is_business_member(p_business_id), false)
      or coalesce(public.jwt_claim('gqr_customer_id')
                  = p_customer_id::text, false);
$$;

-- ------------------------------------------------------------- PIN set/status
-- Owner/manager (or admin) sets or changes the counter PIN. Stored only as
-- a bcrypt hash (pgcrypto). Bumps pin_version => live counter sessions die.
create or replace function public.set_counter_pin(
  p_business_id uuid, p_pin text
) returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_business_id is null then raise exception 'business id is required'; end if;
  if public.is_platform_admin() is not true
     and public.is_business_member(p_business_id) is not true then
    raise exception 'owner/admin only' using errcode = '42501';
  end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4,8}$' then
    raise exception 'PIN must be 4 to 8 digits';
  end if;
  if not exists (select 1 from public.businesses
                 where id = p_business_id and deleted_at is null) then
    raise exception 'business not found';
  end if;
  insert into public.counter_credentials
    (business_id, pin_hash, is_active, failed_attempts, locked_until, pin_version)
  values
    (p_business_id, crypt(p_pin, gen_salt('bf', 10)), true, 0, null, 1)
  on conflict (business_id) do update
    set pin_hash = excluded.pin_hash,
        is_active = true,
        failed_attempts = 0,
        locked_until = null,
        pin_version = public.counter_credentials.pin_version + 1;
end $$;

-- Enable/disable counter login without changing the PIN. Disabling also
-- bumps pin_version so live sessions are revoked, not just future logins.
create or replace function public.set_counter_pin_active(
  p_business_id uuid, p_active boolean
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_business_id is null then raise exception 'business id is required'; end if;
  if p_active is null then raise exception 'active flag is required'; end if;
  if public.is_platform_admin() is not true
     and public.is_business_member(p_business_id) is not true then
    raise exception 'owner/admin only' using errcode = '42501';
  end if;
  update public.counter_credentials
  set is_active = p_active,
      failed_attempts = case when p_active then 0 else failed_attempts end,
      locked_until = case when p_active then null else locked_until end,
      pin_version = pin_version + 1
  where business_id = p_business_id;
  if not found then
    raise exception 'no counter PIN set for this business';
  end if;
end $$;

-- What the owner UI may know: set or not, active, locked. Never the hash.
create or replace function public.counter_pin_status(p_business_id uuid)
returns table (is_set boolean, is_active boolean, locked_until timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if p_business_id is null then raise exception 'business id is required'; end if;
  if public.is_platform_admin() is not true
     and public.is_business_member(p_business_id) is not true then
    raise exception 'owner/admin only' using errcode = '42501';
  end if;
  return query
    select true, cc.is_active,
           case when cc.locked_until > now() then cc.locked_until end
    from public.counter_credentials cc
    where cc.business_id = p_business_id;
  if not found then
    return query select false, false, null::timestamptz;
  end if;
end $$;

-- ------------------------------------------------------------- PIN verify
-- Called ONLY by trusted server code (service_role) from the counter login
-- action. Returns a status row instead of raising on bad PIN so the
-- failed-attempt increment commits (an exception would roll it back).
-- Lockout: 5 consecutive failures => locked 15 minutes. Unknown slug,
-- inactive business, no PIN and wrong PIN all return the same generic
-- error so the login form cannot probe which shops have PINs.
create or replace function public.verify_counter_pin(
  p_slug text, p_pin text
) returns table (
  ok boolean, business_id uuid, business_name text, slug text,
  pin_version int, error text, locked_until timestamptz
) language plpgsql security definer set search_path = public, extensions as $$
declare
  v_biz public.businesses%rowtype;
  v_cred public.counter_credentials%rowtype;
  v_attempts int;
  v_dummy text;
begin
  select * into v_biz from public.businesses b
  where b.slug = lower(trim(coalesce(p_slug, '')))
    and b.status = 'active' and b.deleted_at is null;
  if v_biz.id is null then
    -- Dummy bcrypt compare so unknown/inactive slug takes the same time as
    -- a wrong PIN (no timing oracle for which shops exist / have PINs).
    v_dummy := crypt(coalesce(p_pin, ''), '$2a$10$......................');
    return query select false, null::uuid, null::text, null::text,
                        null::int, 'Invalid shop or PIN'::text, null::timestamptz;
    return;
  end if;
  select * into v_cred from public.counter_credentials cc
  where cc.business_id = v_biz.id for update;
  if v_cred.business_id is null or not v_cred.is_active then
    v_dummy := crypt(coalesce(p_pin, ''), '$2a$10$......................');
    return query select false, null::uuid, null::text, null::text,
                        null::int, 'Invalid shop or PIN'::text, null::timestamptz;
    return;
  end if;
  if v_cred.locked_until is not null and v_cred.locked_until > now() then
    return query select false, null::uuid, null::text, null::text, null::int,
      'Too many wrong PINs. Counter login is locked for a while.'::text,
      v_cred.locked_until;
    return;
  end if;
  if v_cred.pin_hash = crypt(coalesce(p_pin, ''), v_cred.pin_hash) then
    update public.counter_credentials
    set failed_attempts = 0, locked_until = null
    where business_id = v_biz.id;
    return query select true, v_biz.id, v_biz.name, v_biz.slug,
                        v_cred.pin_version, null::text, null::timestamptz;
    return;
  end if;
  v_attempts := v_cred.failed_attempts + 1;
  update public.counter_credentials
  set failed_attempts = v_attempts,
      locked_until = case when v_attempts >= 5
                          then now() + interval '15 minutes' end
  where business_id = v_biz.id;
  return query select false, null::uuid, null::text, null::text, null::int,
    case when v_attempts >= 5
         then 'Too many wrong PINs. Counter login is locked for a while.'
         else 'Invalid shop or PIN' end,
    case when v_attempts >= 5 then now() + interval '15 minutes' end;
end $$;

-- ------------------------------------------- counter read policies (queue)
-- A counter session reads ONLY its own business's PENDING requests, plus
-- the customer name/phone and reward name needed to display them (only
-- while a pending request references them). No writes: approve/reject go
-- through the Stage-4 RPCs, which re-check can_decide_loyalty.
drop policy if exists stamp_requests_counter_read on public.stamp_requests;
create policy stamp_requests_counter_read on public.stamp_requests
  for select to authenticated
  using (status = 'pending' and public.is_counter_for_business(business_id));

drop policy if exists reward_redemptions_counter_read on public.reward_redemptions;
create policy reward_redemptions_counter_read on public.reward_redemptions
  for select to authenticated
  using (status = 'pending' and public.is_counter_for_business(business_id));

drop policy if exists customers_counter_read on public.customers;
create policy customers_counter_read on public.customers
  for select to authenticated using (
    exists (
      select 1 from public.stamp_requests sr
      where sr.customer_id = customers.id and sr.status = 'pending'
        and public.is_counter_for_business(sr.business_id)
    ) or exists (
      select 1 from public.reward_redemptions rr
      where rr.customer_id = customers.id and rr.status = 'pending'
        and public.is_counter_for_business(rr.business_id)
    )
  );

-- Reward name/cost for a pending redemption even if the owner deactivated
-- the reward after the request (public read in 0001 covers active ones).
drop policy if exists loyalty_rewards_counter_read on public.loyalty_rewards;
create policy loyalty_rewards_counter_read on public.loyalty_rewards
  for select to authenticated using (
    exists (
      select 1 from public.reward_redemptions rr
      where rr.reward_id = loyalty_rewards.id and rr.status = 'pending'
        and public.is_counter_for_business(rr.business_id)
    )
  );

-- ------------------------------------------------------------- realtime
-- Full replica identity so UPDATE events carry business_id/status of the
-- old row (filtering + RLS evaluation on the counter device).
alter table public.stamp_requests replica identity full;
alter table public.reward_redemptions replica identity full;

do $$
declare t text;
begin
  foreach t in array array['stamp_requests', 'reward_redemptions'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------- grants
revoke all on function public.set_counter_pin(uuid, text) from public, anon;
grant execute on function public.set_counter_pin(uuid, text) to authenticated;
revoke all on function public.set_counter_pin_active(uuid, boolean) from public, anon;
grant execute on function public.set_counter_pin_active(uuid, boolean) to authenticated;
revoke all on function public.counter_pin_status(uuid) from public, anon;
grant execute on function public.counter_pin_status(uuid) to authenticated;
-- Verify is server-only: even a signed-in owner cannot brute-force PINs
-- through it (lockout would still apply, but there is no reason to expose).
revoke all on function public.verify_counter_pin(text, text)
  from public, anon, authenticated;
grant execute on function public.verify_counter_pin(text, text) to service_role;
-- is_counter_for_business stays executable by authenticated: RLS policy
-- expressions run with the querying user's privileges. It only answers
-- "is my own JWT a live counter session for this business" — safe to expose.
revoke all on function public.is_counter_for_business(uuid) from public, anon;
grant execute on function public.is_counter_for_business(uuid)
  to authenticated, service_role;
