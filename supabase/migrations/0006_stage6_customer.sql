-- GQR Stage 6: customer sessions, self-read policies, consent. After 0001-0005.
--
-- Customer session design: WhatsApp OTP is verified server-side (Stage 7,
-- MSG91), then the app server mints a 90-day HS256 JWT signed with the
-- project's JWT secret (SUPABASE_JWT_SECRET, server-only) carrying:
--   role/aud = 'authenticated', sub = <customer uuid> (not an auth user;
--   matches no membership/role row), gqr_customer_id = <customer uuid>,
--   gqr_customer_session_version = customers.session_version at login.
-- Revocation: bumping session_version (revoke_my_customer_sessions RPC, or
-- admin/service-role update) kills every live customer session at once,
-- because current_customer_id() below checks the version on every use.
-- No OTP is verified in SQL and none is faked in the app: until Stage 7
-- wires MSG91, the login UI says so honestly (dev-only bypass is env-gated
-- in the app and refuses in production).

-- ------------------------------------------------------- session version
alter table public.customers
  add column if not exists session_version int not null default 1
    check (session_version >= 1);

-- The customer behind the JWT claim, or null. Version-checked so revoked
-- sessions stop working immediately, not at JWT expiry.
create or replace function public.current_customer_id()
returns uuid language sql stable security definer set search_path = public as $$
  select c.id from public.customers c
  where c.id::text = public.jwt_claim('gqr_customer_id')
    and public.jwt_claim('gqr_customer_session_version') = c.session_version::text;
$$;

create or replace function public.is_customer_self(p_customer_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  -- coalesce: current_customer_id() is null for non-customer JWTs, and
  -- null = x is null, which `if not ...` callers would treat as pass.
  select coalesce(public.current_customer_id() = p_customer_id, false);
$$;

-- Tighten Stage 4: bare claim -> version-checked identity, so a revoked
-- customer session cannot create stamp/redemption requests either.
create or replace function public.can_request_for_customer(
  p_business_id uuid, p_customer_id uuid
) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.is_service_role(), false)
      or coalesce(public.is_platform_admin(), false)
      or coalesce(public.is_business_member(p_business_id), false)
      or coalesce(public.is_customer_self(p_customer_id), false);
$$;

-- ------------------------------------------------------------ self reads
-- A customer reads ONLY their own rows. Writes stay RPC-only (below and
-- Stage 4); balances/history are never client-writable.
drop policy if exists customers_self_read on public.customers;
create policy customers_self_read on public.customers
  for select to authenticated using (public.is_customer_self(id));

drop policy if exists cbm_self_read on public.customer_business_memberships;
create policy cbm_self_read on public.customer_business_memberships
  for select to authenticated using (public.is_customer_self(customer_id));

drop policy if exists stamp_requests_self_read on public.stamp_requests;
create policy stamp_requests_self_read on public.stamp_requests
  for select to authenticated using (public.is_customer_self(customer_id));

drop policy if exists reward_redemptions_self_read on public.reward_redemptions;
create policy reward_redemptions_self_read on public.reward_redemptions
  for select to authenticated using (public.is_customer_self(customer_id));

drop policy if exists loyalty_tx_self_read on public.loyalty_transactions;
create policy loyalty_tx_self_read on public.loyalty_transactions
  for select to authenticated using (public.is_customer_self(customer_id));

drop policy if exists customer_consents_self_read on public.customer_consents;
create policy customer_consents_self_read on public.customer_consents
  for select to authenticated using (public.is_customer_self(customer_id));

-- My Cards must still show a card if the shop is later suspended/expired
-- (public read covers active shops only). Membership is the gate.
drop policy if exists businesses_customer_member_read on public.businesses;
create policy businesses_customer_member_read on public.businesses
  for select to authenticated using (
    deleted_at is null and exists (
      select 1 from public.customer_business_memberships cbm
      where cbm.business_id = businesses.id
        and public.is_customer_self(cbm.customer_id)
    )
  );

drop policy if exists loyalty_programs_customer_member_read on public.loyalty_programs;
create policy loyalty_programs_customer_member_read on public.loyalty_programs
  for select to authenticated using (
    exists (
      select 1 from public.customer_business_memberships cbm
      where cbm.business_id = loyalty_programs.business_id
        and public.is_customer_self(cbm.customer_id)
    )
  );

drop policy if exists loyalty_rewards_customer_member_read on public.loyalty_rewards;
create policy loyalty_rewards_customer_member_read on public.loyalty_rewards
  for select to authenticated using (
    deleted_at is null and exists (
      select 1 from public.customer_business_memberships cbm
      where cbm.business_id = loyalty_rewards.business_id
        and public.is_customer_self(cbm.customer_id)
    )
  );

-- ------------------------------------------------------------- self RPCs
-- Display name only. Phone is identity (OTP-verified) and never editable here.
create or replace function public.update_my_customer_name(p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare v_customer_id uuid := public.current_customer_id();
begin
  if v_customer_id is null then
    raise exception 'not signed in as a customer' using errcode = '42501';
  end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 80 then
    raise exception 'name must be 1 to 80 characters';
  end if;
  update public.customers set name = trim(p_name) where id = v_customer_id;
end $$;

-- Per-shop marketing consent. Opt-in joins the shop (card appears in
-- My Cards) and stamps consented_at; opt-out stamps withdrawn_at and keeps
-- the card/balance. Consent is never a condition for stamps or rewards.
create or replace function public.set_my_marketing_consent(
  p_business_id uuid, p_opt_in boolean, p_source text default 'shop_page'
) returns void language plpgsql security definer set search_path = public as $$
declare v_customer_id uuid := public.current_customer_id();
begin
  if v_customer_id is null then
    raise exception 'not signed in as a customer' using errcode = '42501';
  end if;
  if p_business_id is null then raise exception 'business id is required'; end if;
  if p_opt_in is null then raise exception 'opt-in flag is required'; end if;
  if char_length(trim(coalesce(p_source, ''))) > 80 then
    raise exception 'source must be at most 80 characters';
  end if;
  if not exists (select 1 from public.businesses
                 where id = p_business_id and deleted_at is null) then
    raise exception 'business not found';
  end if;
  if p_opt_in and public.is_active_business(p_business_id) is not true then
    raise exception 'business is not active';
  end if;
  if p_opt_in then
    insert into public.customer_business_memberships (business_id, customer_id)
    values (p_business_id, v_customer_id)
    on conflict (business_id, customer_id) do nothing;
  end if;
  insert into public.customer_consents
    (business_id, customer_id, marketing_opt_in, consented_at, withdrawn_at, source)
  values (
    p_business_id, v_customer_id, p_opt_in,
    case when p_opt_in then now() end,
    case when p_opt_in then null else now() end,
    nullif(trim(coalesce(p_source, '')), '')
  )
  on conflict (business_id, customer_id) do update
    set marketing_opt_in = excluded.marketing_opt_in,
        consented_at = case when excluded.marketing_opt_in
                            then now() else public.customer_consents.consented_at end,
        withdrawn_at = case when excluded.marketing_opt_in
                            then null else now() end,
        source = excluded.source;
end $$;

-- Log out everywhere: every live customer JWT dies on next use.
create or replace function public.revoke_my_customer_sessions()
returns void language plpgsql security definer set search_path = public as $$
declare v_customer_id uuid := public.current_customer_id();
begin
  if v_customer_id is null then
    raise exception 'not signed in as a customer' using errcode = '42501';
  end if;
  update public.customers
  set session_version = session_version + 1
  where id = v_customer_id;
end $$;

-- ----------------------------------------------------------------- grants
revoke all on function public.update_my_customer_name(text) from public, anon;
grant execute on function public.update_my_customer_name(text) to authenticated;
revoke all on function public.set_my_marketing_consent(uuid, boolean, text) from public, anon;
grant execute on function public.set_my_marketing_consent(uuid, boolean, text) to authenticated;
revoke all on function public.revoke_my_customer_sessions() from public, anon;
grant execute on function public.revoke_my_customer_sessions() to authenticated;
-- Helpers stay executable by authenticated: RLS expressions run with the
-- querying user's privileges. They only answer about the caller's own JWT.
revoke all on function public.current_customer_id() from public, anon;
grant execute on function public.current_customer_id()
  to authenticated, service_role;
revoke all on function public.is_customer_self(uuid) from public, anon;
grant execute on function public.is_customer_self(uuid)
  to authenticated, service_role;
