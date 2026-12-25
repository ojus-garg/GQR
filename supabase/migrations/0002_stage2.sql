-- GQR Stage 2: onboarding + admin approval + manual subscriptions.
-- Deny-by-default RLS from 0001 is preserved. All privileged writes go
-- through security-definer RPCs that re-validate auth.uid() / admin role
-- server-side; no permissive policies are added.

-- ---------------------------------------------------------- profile on signup
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, new.raw_user_meta_data ->> 'full_name')
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users may read their own role rows (needed for server-side admin check
-- UX; writes remain admin/server only — no self-escalation).
create policy user_roles_own_read on public.user_roles
  for select to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------- guard trigger
-- RLS lets members UPDATE their business row; this trigger stops them
-- changing admin-only fields. Service-role calls have auth.uid() = null
-- and are trusted server code; platform admins pass via role check.
create or replace function public.guard_business_admin_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and public.is_platform_admin() is not true then
    if new.status is distinct from old.status
       or new.slug is distinct from old.slug
       or new.category is distinct from old.category
       or new.deleted_at is distinct from old.deleted_at
       or new.last_active_at is distinct from old.last_active_at
       or new.created_at is distinct from old.created_at then
      raise exception 'Only platform admin can change status, slug or category'
        using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists businesses_guard_admin_fields on public.businesses;
create trigger businesses_guard_admin_fields
  before update on public.businesses
  for each row execute function public.guard_business_admin_fields();

-- ---------------------------------------------------------- slug helper
create or replace function public.slugify(p_text text)
returns text language sql immutable as $$
  select trim(both '-' from regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9]+', '-', 'g'));
$$;
revoke all on function public.slugify(text) from public, anon;
grant execute on function public.slugify(text) to authenticated, service_role;

-- ---------------------------------------------------------- create business
-- Atomic: business (pending) + owner membership + settings + loyalty
-- program + hours + status history + audit log. Caller becomes owner;
-- a business can never exist ownerless or be claimed by someone else.
create or replace function public.create_business_with_owner(
  p_name text,
  p_category public.business_category,
  p_description text default null,
  p_address text default null,
  p_city text default null,
  p_state text default null,
  p_phone_e164 text default null,
  p_google_maps_url text default null,
  p_google_review_url text default null,
  p_social_links jsonb default '{}'::jsonb,
  p_hours jsonb default '[]'::jsonb  -- [{day_of_week, opens_at, closes_at, is_closed}]
)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_business_id uuid;
  v_base_slug text;
  v_slug text;
  v_suffix int := 1;
  v_existing int;
  h jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then
    raise exception 'Business name is required';
  end if;
  if p_category is null then
    raise exception 'Business category is required';
  end if;
  if nullif(trim(coalesce(p_google_maps_url, '')), '') is not null
     and trim(p_google_maps_url) !~ '^https://[^[:space:]]+$' then
    raise exception 'Google Maps URL must be an https URL';
  end if;
  if nullif(trim(coalesce(p_google_review_url, '')), '') is not null
     and trim(p_google_review_url) !~ '^https://[^[:space:]]+$' then
    raise exception 'Google review URL must be an https URL';
  end if;
  -- Anti-spam cap counts ALL non-deleted businesses (incl. rejected/expired,
  -- so rejection cannot be farmed for fresh slots). Raise deliberately if
  -- multi-shop owners become real.
  select count(*) into v_existing
  from public.business_memberships bm
  join public.businesses b on b.id = bm.business_id
  where bm.user_id = v_uid and bm.role = 'owner' and b.deleted_at is null;
  if v_existing >= 3 then
    raise exception 'Business limit reached for this account';
  end if;

  v_base_slug := nullif(public.slugify(p_name), '');
  if v_base_slug is null then v_base_slug := 'shop'; end if;
  v_slug := v_base_slug;
  while exists (select 1 from public.businesses where slug = v_slug) loop
    v_suffix := v_suffix + 1;
    v_slug := v_base_slug || '-' || v_suffix;
  end loop;

  -- Slug race: two concurrent registrations can both pass the exists()
  -- check above; retry with the next suffix instead of failing the user.
  loop
    begin
      insert into public.businesses (
        slug, name, category, status, description, address, city, state,
        phone_e164, google_maps_url, google_review_url, social_links
      ) values (
        v_slug, trim(p_name), p_category, 'pending',
        nullif(trim(coalesce(p_description, '')), ''),
        nullif(trim(coalesce(p_address, '')), ''),
        nullif(trim(coalesce(p_city, '')), ''),
        nullif(trim(coalesce(p_state, '')), ''),
        nullif(trim(coalesce(p_phone_e164, '')), ''),
        nullif(trim(coalesce(p_google_maps_url, '')), ''),
        nullif(trim(coalesce(p_google_review_url, '')), ''),
        coalesce(p_social_links, '{}'::jsonb)
      ) returning id into v_business_id;
      exit;
    exception when unique_violation then
      v_suffix := v_suffix + 1;
      if v_suffix > 100 then
        raise exception 'Could not allocate a unique shop URL; try a different name';
      end if;
      v_slug := v_base_slug || '-' || v_suffix;
    end;
  end loop;

  insert into public.business_memberships (business_id, user_id, role)
  values (v_business_id, v_uid, 'owner');

  -- Category defaults from PRD: food 2/day + 60min gap + 30d win-back;
  -- salon 1/day + 60d win-back.
  insert into public.business_settings (
    business_id, max_stamps_per_day, min_stamp_gap_minutes, inactivity_threshold_days
  ) values (
    v_business_id,
    case when p_category = 'food_drink' then 2 else 1 end,
    case when p_category = 'food_drink' then 60 else 0 end,
    case when p_category = 'food_drink' then 30 else 60 end
  );

  insert into public.loyalty_programs (business_id, stamps_required)
  values (v_business_id, 10);

  if jsonb_typeof(coalesce(p_hours, '[]'::jsonb)) = 'array' then
    for h in select * from jsonb_array_elements(p_hours) loop
      insert into public.business_hours (business_id, day_of_week, opens_at, closes_at, is_closed)
      values (
        v_business_id,
        (h ->> 'day_of_week')::int,
        nullif(h ->> 'opens_at', '')::time,
        nullif(h ->> 'closes_at', '')::time,
        coalesce((h ->> 'is_closed')::boolean, false)
      )
      on conflict (business_id, day_of_week) do nothing;
    end loop;
  end if;

  insert into public.business_status_history (business_id, from_status, to_status, changed_by, reason)
  values (v_business_id, null, 'pending', v_uid, 'Business registered, awaiting approval');
  insert into public.platform_audit_logs (actor_user_id, action, entity_type, entity_id, business_id)
  values (v_uid, 'business.created', 'business', v_business_id, v_business_id);

  return v_business_id;
end $$;

-- ---------------------------------------------------------- admin: status
create or replace function public.admin_set_business_status(
  p_business_id uuid,
  p_status public.business_status,
  p_reason text default null
)
returns void
language plpgsql security definer set search_path = public as $$
declare v_from public.business_status;
begin
  if auth.uid() is null or public.is_platform_admin() is not true then
    raise exception 'Platform admin only' using errcode = '42501';
  end if;
  if p_business_id is null then raise exception 'business id is required'; end if;
  if p_status is null then raise exception 'status is required'; end if;
  select status into v_from from public.businesses
  where id = p_business_id and deleted_at is null for update;
  if v_from is null then raise exception 'Business not found'; end if;
  if v_from = p_status then return; end if;
  -- Allowed transitions; rejected/expired can be revived by admin only.
  if not (
    (v_from = 'pending'   and p_status in ('active', 'rejected', 'suspended')) or
    (v_from = 'active'    and p_status in ('suspended', 'expired')) or
    (v_from = 'suspended' and p_status in ('active', 'expired', 'rejected')) or
    (v_from = 'rejected'  and p_status in ('pending', 'active')) or
    (v_from = 'expired'   and p_status in ('active', 'suspended'))
  ) then
    raise exception 'Invalid status transition % -> %', v_from, p_status;
  end if;

  update public.businesses set status = p_status where id = p_business_id;
  insert into public.business_status_history (business_id, from_status, to_status, changed_by, reason)
  values (p_business_id, v_from, p_status, auth.uid(), p_reason);
  insert into public.platform_audit_logs (actor_user_id, action, entity_type, entity_id, business_id, metadata)
  values (auth.uid(), 'business.status_changed', 'business', p_business_id, p_business_id,
          jsonb_build_object('from', v_from, 'to', p_status, 'reason', p_reason));
end $$;

-- ---------------------------------------------------------- admin: subscriptions
-- Manual only, no payments. Assigning replaces any active subscription
-- (old row cancelled, kept for history). Extending adds days to the
-- current active subscription (or reactivates an expired business).
create or replace function public.admin_assign_subscription(
  p_business_id uuid,
  p_plan_id uuid,
  p_duration_days int default null
)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_plan public.subscription_plans%rowtype;
  v_days int;
  v_sub_id uuid;
  v_status public.business_status;
begin
  if auth.uid() is null or public.is_platform_admin() is not true then
    raise exception 'Platform admin only' using errcode = '42501';
  end if;
  if p_business_id is null then raise exception 'business id is required'; end if;
  if p_plan_id is null then raise exception 'plan id is required'; end if;
  select * into v_plan from public.subscription_plans where id = p_plan_id;
  if v_plan.id is null then raise exception 'Plan not found'; end if;
  if not v_plan.is_active then raise exception 'Plan is not active'; end if;
  select status into v_status from public.businesses
  where id = p_business_id and deleted_at is null for update;
  if v_status is null then raise exception 'Business not found'; end if;
  v_days := coalesce(p_duration_days, v_plan.duration_days);
  if v_days < 1 or v_days > 3650 then raise exception 'Invalid duration'; end if;

  update public.business_subscriptions
  set status = 'cancelled'
  where business_id = p_business_id and status = 'active';

  insert into public.business_subscriptions (business_id, plan_id, status, starts_at, ends_at)
  values (p_business_id, p_plan_id, 'active', now(), now() + make_interval(days => v_days))
  returning id into v_sub_id;

  if v_status = 'expired' then
    update public.businesses set status = 'active' where id = p_business_id;
    insert into public.business_status_history (business_id, from_status, to_status, changed_by, reason)
    values (p_business_id, 'expired', 'active', auth.uid(), 'Subscription assigned');
  end if;

  insert into public.platform_audit_logs (actor_user_id, action, entity_type, entity_id, business_id, metadata)
  values (auth.uid(), 'subscription.assigned', 'business_subscription', v_sub_id, p_business_id,
          jsonb_build_object('plan', v_plan.slug, 'days', v_days));
  return v_sub_id;
end $$;

create or replace function public.admin_extend_subscription(
  p_business_id uuid,
  p_days int
)
returns void
language plpgsql security definer set search_path = public as $$
declare v_sub_id uuid; v_status public.business_status;
begin
  if auth.uid() is null or public.is_platform_admin() is not true then
    raise exception 'Platform admin only' using errcode = '42501';
  end if;
  if p_business_id is null then raise exception 'business id is required'; end if;
  if p_days is null or p_days < 1 or p_days > 3650 then
    raise exception 'Invalid extension';
  end if;
  select status into v_status from public.businesses
  where id = p_business_id and deleted_at is null for update;
  if v_status is null then raise exception 'Business not found'; end if;
  -- Prefer the active subscription; fall back to the most recent expired
  -- one so extending a lapsed shop revives it instead of forcing re-assign.
  select id into v_sub_id from public.business_subscriptions
  where business_id = p_business_id and status in ('active', 'expired')
  order by (status = 'active') desc, ends_at desc
  limit 1 for update;
  if v_sub_id is null then raise exception 'No subscription to extend'; end if;
  update public.business_subscriptions
  set ends_at = greatest(ends_at, now()) + make_interval(days => p_days),
      status = 'active'
  where id = v_sub_id;
  if v_status = 'expired' then
    update public.businesses set status = 'active' where id = p_business_id;
    insert into public.business_status_history (business_id, from_status, to_status, changed_by, reason)
    values (p_business_id, 'expired', 'active', auth.uid(), 'Subscription extended');
  end if;
  insert into public.platform_audit_logs (actor_user_id, action, entity_type, entity_id, business_id, metadata)
  values (auth.uid(), 'subscription.extended', 'business_subscription', v_sub_id, p_business_id,
          jsonb_build_object('days', p_days));
end $$;

create or replace function public.admin_suspend_subscription(p_business_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_sub_id uuid;
begin
  if auth.uid() is null or public.is_platform_admin() is not true then
    raise exception 'Platform admin only' using errcode = '42501';
  end if;
  if p_business_id is null then raise exception 'business id is required'; end if;
  update public.business_subscriptions set status = 'suspended'
  where business_id = p_business_id and status = 'active'
  returning id into v_sub_id;
  if v_sub_id is null then raise exception 'No active subscription'; end if;
  insert into public.platform_audit_logs (actor_user_id, action, entity_type, entity_id, business_id)
  values (auth.uid(), 'subscription.suspended', 'business_subscription', v_sub_id, p_business_id);
end $$;

-- ------------------------------------------------- subscription expiry job
-- Service-role only (cron/worker). Marks lapsed subscriptions expired, then
-- expires every still-'active' business that has no active subscription
-- left (history + audit row per business). Returns # businesses expired.
-- NOTE: this includes active businesses with NO subscription row at all —
-- an approved shop must be assigned a plan (trial counts) to stay live.
create or replace function public.expire_lapsed_subscriptions()
returns int
language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  update public.business_subscriptions
  set status = 'expired'
  where status = 'active' and ends_at <= now();

  with expired_businesses as (
    update public.businesses b
    set status = 'expired'
    where b.status = 'active' and b.deleted_at is null
      and not exists (
        select 1 from public.business_subscriptions s
        where s.business_id = b.id and s.status = 'active'
          and s.ends_at > now()
      )
    returning b.id
  ), hist as (
    insert into public.business_status_history
      (business_id, from_status, to_status, changed_by, reason)
    select id, 'active', 'expired', null, 'Subscription lapsed'
    from expired_businesses
    returning business_id
  ), audit as (
    insert into public.platform_audit_logs
      (actor_user_id, action, entity_type, entity_id, business_id, metadata)
    select null, 'business.subscription_expired', 'business', id, id,
           jsonb_build_object('reason', 'no active subscription')
    from expired_businesses
    returning id
  )
  select count(*) into v_count from expired_businesses;
  return v_count;
end $$;
revoke all on function public.expire_lapsed_subscriptions()
  from public, anon, authenticated;
grant execute on function public.expire_lapsed_subscriptions() to service_role;

-- RPCs: authenticated only, never anon/public.
revoke all on function public.create_business_with_owner(text, public.business_category, text, text, text, text, text, text, text, jsonb, jsonb) from public, anon;
revoke all on function public.admin_set_business_status(uuid, public.business_status, text) from public, anon;
revoke all on function public.admin_assign_subscription(uuid, uuid, int) from public, anon;
revoke all on function public.admin_extend_subscription(uuid, int) from public, anon;
revoke all on function public.admin_suspend_subscription(uuid) from public, anon;
grant execute on function public.create_business_with_owner(text, public.business_category, text, text, text, text, text, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.admin_set_business_status(uuid, public.business_status, text) to authenticated;
grant execute on function public.admin_assign_subscription(uuid, uuid, int) to authenticated;
grant execute on function public.admin_extend_subscription(uuid, int) to authenticated;
grant execute on function public.admin_suspend_subscription(uuid) to authenticated;

-- ---------------------------------------------------------- seed plans
-- Editable defaults only (admin can change price/duration in DB/UI later).
-- Prices in paise: founding ₹1,000/yr, standard ₹2,499/yr.
insert into public.subscription_plans (slug, name, price_paise, duration_days, limits) values
  ('trial',    'Trial',    0,      14,  '{"note":"editable default"}'::jsonb),
  ('founding', 'Founding', 100000, 365, '{"note":"editable default"}'::jsonb),
  ('standard', 'Standard', 249900, 365, '{"note":"editable default"}'::jsonb)
on conflict (slug) do nothing;
