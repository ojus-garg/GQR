-- GQR combined setup: migrations 0001-0007 in order. Paste whole file in Supabase SQL Editor and Run once.
-- Generated 2026-12-26. If it errors, note which section header was last printed in the error context.

-- ============================================================
-- BEGIN supabase/migrations/0001_foundation.sql
-- ============================================================
-- GQR Stage 1 foundation schema.
-- Multi-tenant: every tenant-owned row carries business_id.
-- RLS is enabled on EVERY table and is deny-by-default: a table with no
-- policy for your role returns nothing. Policies below cover platform
-- admin, business members (owner/manager) and safe public reads.
--
-- TODO (pending design, intentionally NO permissive policies yet):
--  * Counter PIN auth: PIN users are not Supabase Auth users. Counter reads/
--    writes must go through audited server actions (service role) or a
--    scoped custom JWT with business_id claim + matching policies. Decide in
--    Stage 5; do not open stamp_requests/redemptions to anon/authenticated.
--  * Customer WhatsApp-OTP auth: custom verification + session/JWT design
--    pending (Stage 6/7). Until then customers/loyalty rows are readable by
--    the owning business and admin only; customer access via server actions.
--  * Storage buckets/policies (logo, cover, item photos) scoped by
--    business_id path prefix: Stage 3.
--  * Loyalty write functions (approve stamp / redeem reward) as transactional
--    RPCs with idempotency: Stage 4. Direct balance writes stay denied.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- enums
create type public.app_role as enum ('platform_admin');
create type public.business_category as enum ('food_drink', 'salon_beauty');
create type public.business_status as enum
  ('pending', 'active', 'suspended', 'rejected', 'expired');
create type public.membership_role as enum ('owner', 'manager');
create type public.stamp_request_status as enum
  ('pending', 'approved', 'rejected', 'expired');
create type public.loyalty_tx_type as enum
  ('stamp_earned', 'stamp_redeemed', 'stamp_adjusted', 'stamp_expired');
create type public.redemption_status as enum
  ('pending', 'approved', 'rejected', 'expired', 'cancelled');
create type public.subscription_status as enum
  ('active', 'suspended', 'expired', 'cancelled');
create type public.message_category as enum ('authentication', 'utility', 'marketing');
create type public.message_status as enum
  ('queued', 'sending', 'sent', 'delivered', 'failed', 'cancelled');

-- ---------------------------------------------------------------- helpers
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- NOTE: is_platform_admin/is_business_member/is_active_business are defined
-- AFTER business_memberships below: SQL-language function bodies are
-- validated at creation time, so the tables they query must already exist.

-- ---------------------------------------------------------------- identity
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (char_length(name) between 1 and 120),
  category public.business_category not null,
  status public.business_status not null default 'pending',
  description text check (char_length(description) <= 2000),
  logo_url text check (logo_url ~ '^https://[^[:space:]]+$'
                       and char_length(logo_url) <= 2048),
  cover_url text check (cover_url ~ '^https://[^[:space:]]+$'
                        and char_length(cover_url) <= 2048),
  address text check (char_length(address) <= 500),
  city text check (char_length(city) <= 100),
  state text check (char_length(state) <= 100),
  phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  google_maps_url text check (google_maps_url ~ '^https://[^[:space:]]+$'
                              and char_length(google_maps_url) <= 2048),
  google_review_url text check (google_review_url ~ '^https://[^[:space:]]+$'
                                and char_length(google_review_url) <= 2048),
  social_links jsonb not null default '{}'::jsonb,
  last_active_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index businesses_status_idx on public.businesses (status);
create index businesses_category_city_idx on public.businesses (category, city);

create table public.business_memberships (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.membership_role not null default 'owner',
  created_at timestamptz not null default now(),
  unique (business_id, user_id)
);
create index business_memberships_user_idx on public.business_memberships (user_id);

-- ---------------------------------------------------------- RLS helpers
-- Defined here, after user_roles/businesses/business_memberships exist
-- (SQL-language bodies are validated at creation). Security definer so RLS
-- policies can check roles/memberships without recursive policy evaluation.
-- exists(...) is never null, so these always return true/false.
create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = 'platform_admin'
  );
$$;

create or replace function public.is_business_member(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.business_memberships
    where business_id = p_business_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_active_business(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.businesses
    where id = p_business_id and status = 'active' and deleted_at is null
  );
$$;

-- PIN is stored only as a server-side hash; never readable by clients
-- (no client policies below — server actions only).
create table public.counter_credentials (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  pin_hash text not null,
  is_active boolean not null default true,
  failed_attempts int not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.business_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  menu_visible boolean not null default true,
  loyalty_enabled boolean not null default true,
  -- Defaults set by category at onboarding (food 2/day + 60min gap, salon 1/day).
  max_stamps_per_day int not null default 2 check (max_stamps_per_day between 1 and 10),
  min_stamp_gap_minutes int not null default 60 check (min_stamp_gap_minutes between 0 and 1440),
  inactivity_threshold_days int not null default 30 check (inactivity_threshold_days between 1 and 365),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.business_hours (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  day_of_week int not null check (day_of_week between 0 and 6),
  opens_at time,
  closes_at time,
  is_closed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, day_of_week),
  check (is_closed or (opens_at is not null and closes_at is not null))
);

-- ---------------------------------------------------------------- menu
create table public.menu_categories (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index menu_categories_business_idx
  on public.menu_categories (business_id, sort_order);

create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  category_id uuid references public.menu_categories (id) on delete set null,
  name text not null check (char_length(name) between 1 and 120),
  description text check (char_length(description) <= 1000),
  price_paise int not null check (price_paise >= 0),
  image_url text check (image_url ~ '^https://[^[:space:]]+$'
                        and char_length(image_url) <= 2048),
  -- Food only; null for salon services (enforced in app validation).
  is_veg boolean,
  is_bestseller boolean not null default false,
  is_sold_out boolean not null default false,
  tags text[] not null default '{}',
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index menu_items_business_idx on public.menu_items (business_id, sort_order);
create index menu_items_category_idx on public.menu_items (category_id);

-- Today's special (food) / featured service (salon): at most one live row.
create table public.featured_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  menu_item_id uuid not null references public.menu_items (id) on delete cascade,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create unique index featured_items_one_live_idx
  on public.featured_items (business_id) where ends_at is null;
create index featured_items_business_idx on public.featured_items (business_id);
create index featured_items_menu_item_idx on public.featured_items (menu_item_id);

create table public.business_offers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  description text check (char_length(description) <= 1000),
  image_url text check (image_url ~ '^https://[^[:space:]]+$'
                        and char_length(image_url) <= 2048),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create index business_offers_business_idx
  on public.business_offers (business_id, is_active, ends_at);

-- ---------------------------------------------------------------- customers & loyalty
-- One platform identity per mobile number; balances live per business.
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  phone_e164 text not null unique check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  name text check (char_length(name) <= 80),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.customer_business_memberships (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  -- Derived balance, maintained ONLY by transactional loyalty functions
  -- (Stage 4) alongside loyalty_transactions. No client write policies.
  stamps_balance int not null default 0 check (stamps_balance >= 0),
  total_stamps_earned int not null default 0 check (total_stamps_earned >= 0),
  last_visit_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, customer_id)
);
create index cbm_business_last_visit_idx
  on public.customer_business_memberships (business_id, last_visit_at);
create index cbm_customer_idx on public.customer_business_memberships (customer_id);

create table public.loyalty_programs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null unique references public.businesses (id) on delete cascade,
  stamps_required int not null check (stamps_required between 1 and 100),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.loyalty_rewards (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  program_id uuid not null references public.loyalty_programs (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  description text check (char_length(description) <= 1000),
  image_url text check (image_url ~ '^https://[^[:space:]]+$'
                        and char_length(image_url) <= 2048),
  stamps_cost int not null check (stamps_cost >= 1),
  validity_days int check (validity_days is null or validity_days >= 1),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index loyalty_rewards_business_idx on public.loyalty_rewards (business_id);
create index loyalty_rewards_program_idx on public.loyalty_rewards (program_id);

create table public.stamp_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  status public.stamp_request_status not null default 'pending',
  idempotency_key text not null unique,
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > requested_at)
);
create index stamp_requests_pending_idx
  on public.stamp_requests (business_id, requested_at) where status = 'pending';
create index stamp_requests_customer_idx
  on public.stamp_requests (customer_id, business_id, requested_at desc);

create table public.reward_redemptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  reward_id uuid not null references public.loyalty_rewards (id) on delete restrict,
  status public.redemption_status not null default 'pending',
  -- Cost locked in at request time: later price changes / deactivation of
  -- the reward must not change what a pending redemption costs.
  stamps_cost_snapshot int check (stamps_cost_snapshot is null
                                  or stamps_cost_snapshot >= 1),
  stamps_spent int check (stamps_spent is null or stamps_spent >= 1),
  idempotency_key text not null unique,
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > requested_at)
);
create index reward_redemptions_pending_idx
  on public.reward_redemptions (business_id, requested_at) where status = 'pending';
create index reward_redemptions_customer_idx
  on public.reward_redemptions (customer_id);
create index reward_redemptions_reward_idx
  on public.reward_redemptions (reward_id);

-- Immutable ledger. No update/delete policies for anyone (admin included
-- at client level); corrections are new 'stamp_adjusted' rows.
create table public.loyalty_transactions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  type public.loyalty_tx_type not null,
  quantity int not null check (quantity <> 0),
  stamp_request_id uuid references public.stamp_requests (id) on delete set null,
  redemption_id uuid references public.reward_redemptions (id) on delete set null,
  reward_id uuid references public.loyalty_rewards (id) on delete set null,
  idempotency_key text not null unique,
  note text,
  created_at timestamptz not null default now()
);
create index loyalty_tx_business_customer_idx
  on public.loyalty_transactions (business_id, customer_id, created_at desc);
create index loyalty_tx_stamp_request_idx
  on public.loyalty_transactions (stamp_request_id);
create index loyalty_tx_redemption_idx
  on public.loyalty_transactions (redemption_id);
create index loyalty_tx_reward_idx
  on public.loyalty_transactions (reward_id);

create table public.customer_consents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  marketing_opt_in boolean not null default false,
  consented_at timestamptz,
  withdrawn_at timestamptz,
  source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, customer_id),
  check (not marketing_opt_in or consented_at is not null)
);

-- ---------------------------------------------------------------- subscriptions & admin
create table public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  price_paise int not null check (price_paise >= 0),
  duration_days int not null check (duration_days >= 1),
  limits jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.business_subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  plan_id uuid not null references public.subscription_plans (id) on delete restrict,
  status public.subscription_status not null default 'active',
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create unique index business_subscriptions_one_active_idx
  on public.business_subscriptions (business_id) where status = 'active';
create index business_subscriptions_ends_idx
  on public.business_subscriptions (status, ends_at);

create table public.business_status_history (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  from_status public.business_status,
  to_status public.business_status not null,
  changed_by uuid references auth.users (id) on delete set null,
  reason text,
  created_at timestamptz not null default now()
);
create index business_status_history_business_idx
  on public.business_status_history (business_id, created_at desc);

create table public.platform_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users (id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  business_id uuid references public.businesses (id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index platform_audit_logs_created_idx on public.platform_audit_logs (created_at desc);

-- ---------------------------------------------------------------- messaging
-- Central WhatsApp queue (Stage 7). Server/worker only: no client policies
-- beyond admin read. Auth messages get priority 0, marketing lower.
create table public.message_queue (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses (id) on delete set null,
  customer_id uuid references public.customers (id) on delete set null,
  to_phone_e164 text not null check (to_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  category public.message_category not null,
  template_name text not null,
  payload jsonb not null default '{}'::jsonb,
  status public.message_status not null default 'queued',
  priority int not null default 10 check (priority >= 0),
  attempts int not null default 0 check (attempts >= 0),
  scheduled_at timestamptz not null default now(),
  provider_message_id text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index message_queue_due_idx
  on public.message_queue (status, priority, scheduled_at) where status = 'queued';
create index message_queue_business_idx on public.message_queue (business_id, created_at desc);
create index message_queue_customer_idx on public.message_queue (customer_id);

create table public.message_logs (
  id uuid primary key default gen_random_uuid(),
  queue_id uuid references public.message_queue (id) on delete set null,
  business_id uuid references public.businesses (id) on delete set null,
  status public.message_status not null,
  provider_message_id text,
  provider_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index message_logs_queue_idx on public.message_logs (queue_id, created_at);

-- ---------------------------------------------------------------- updated_at triggers
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','businesses','counter_credentials','business_settings',
    'business_hours','menu_categories','menu_items','business_offers',
    'customers','customer_business_memberships','loyalty_programs',
    'loyalty_rewards','customer_consents','subscription_plans',
    'business_subscriptions','message_queue'
  ] loop
    execute format(
      'create trigger %I_set_updated_at before update on public.%I
       for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------- RLS: enable everywhere
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','user_roles','businesses','business_memberships',
    'counter_credentials','business_settings','business_hours',
    'menu_categories','menu_items','featured_items','business_offers',
    'customers','customer_business_memberships','loyalty_programs',
    'loyalty_rewards','stamp_requests','loyalty_transactions',
    'reward_redemptions','customer_consents','subscription_plans',
    'business_subscriptions','business_status_history','platform_audit_logs',
    'message_queue','message_logs'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Platform admin: full client access EXCEPT append-only/derived/server-owned
-- tables, which are read-only (or queue-retry only) even for admin UI:
-- audit/history/logs/consents/customer memberships (balances are RPC-only)
-- and message_queue (no insert/delete; update = retry/requeue). The
-- immutable ledger and credential hashes stay server-only too.
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','user_roles','businesses','business_memberships',
    'business_settings','business_hours','menu_categories','menu_items',
    'featured_items','business_offers','customers',
    'loyalty_programs','loyalty_rewards',
    'stamp_requests','reward_redemptions',
    'subscription_plans','business_subscriptions'
  ] loop
    execute format(
      'create policy %I on public.%I for all to authenticated
       using (public.is_platform_admin())
       with check (public.is_platform_admin())',
      t || '_admin_all', t);
  end loop;
end $$;
create policy loyalty_transactions_admin_read on public.loyalty_transactions
  for select to authenticated using (public.is_platform_admin());

-- Admin read-only on append-only / derived / consent records.
do $$
declare t text;
begin
  foreach t in array array[
    'platform_audit_logs','business_status_history','message_logs',
    'customer_consents','customer_business_memberships'
  ] loop
    execute format(
      'create policy %I on public.%I for select to authenticated
       using (public.is_platform_admin())',
      t || '_admin_read', t);
  end loop;
end $$;
-- Message queue: admin may read and update (retry/requeue a stuck message)
-- but never insert (enqueue is server/trigger only) or delete (audit trail).
create policy message_queue_admin_read on public.message_queue
  for select to authenticated using (public.is_platform_admin());
create policy message_queue_admin_update on public.message_queue
  for update to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

-- Profiles: own row only. Role escalation impossible: user_roles has no
-- self-write policy (admin/server only).
create policy profiles_own_read on public.profiles
  for select to authenticated using (id = auth.uid());
create policy profiles_own_insert on public.profiles
  for insert to authenticated with check (id = auth.uid());
create policy profiles_own_update on public.profiles
  for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Businesses: public sees active shops; members see/manage their own.
-- Status changes are admin-only in practice: member update policy excludes
-- status/slug changes via trigger-free check below is not possible in RLS,
-- so Stage 2 must route status changes through admin server actions and
-- add a guard trigger. TODO(stage2): prevent member status/slug mutation.
create policy businesses_public_read on public.businesses
  for select to anon, authenticated
  using (status = 'active' and deleted_at is null);
create policy businesses_member_read on public.businesses
  for select to authenticated using (public.is_business_member(id));
create policy businesses_member_update on public.businesses
  for update to authenticated
  using (public.is_business_member(id))
  with check (public.is_business_member(id));
-- Business creation + first membership: Stage 2 server action (transactional,
-- service role) so a business can never exist ownerless or be claimed.
-- No client insert policy on businesses/business_memberships yet.
create policy business_memberships_member_read on public.business_memberships
  for select to authenticated using (public.is_business_member(business_id));

-- Owner-managed catalogue/config: full CRUD for members of that business.
do $$
declare t text;
begin
  foreach t in array array[
    'business_settings','business_hours','menu_categories','menu_items',
    'featured_items','business_offers','loyalty_programs','loyalty_rewards'
  ] loop
    execute format(
      'create policy %I on public.%I for all to authenticated
       using (public.is_business_member(business_id))
       with check (public.is_business_member(business_id))',
      t || '_member_all', t);
  end loop;
end $$;

-- Public read of an active shop's customer-facing catalogue.
create policy business_hours_public_read on public.business_hours
  for select to anon, authenticated using (public.is_active_business(business_id));
create policy menu_categories_public_read on public.menu_categories
  for select to anon, authenticated
  using (is_active and deleted_at is null and public.is_active_business(business_id));
create policy menu_items_public_read on public.menu_items
  for select to anon, authenticated
  using (deleted_at is null and public.is_active_business(business_id)
         and (category_id is null or exists (
           select 1 from public.menu_categories mc
           where mc.id = menu_items.category_id
             and mc.business_id = menu_items.business_id
             and mc.is_active and mc.deleted_at is null
         )));
create policy featured_items_public_read on public.featured_items
  for select to anon, authenticated
  using (starts_at <= now() and (ends_at is null or ends_at > now())
         and public.is_active_business(business_id));
create policy business_offers_public_read on public.business_offers
  for select to anon, authenticated
  using (is_active and starts_at <= now()
         and (ends_at is null or ends_at > now())
         and public.is_active_business(business_id));
create policy loyalty_programs_public_read on public.loyalty_programs
  for select to anon, authenticated
  using (is_active and public.is_active_business(business_id));
create policy loyalty_rewards_public_read on public.loyalty_rewards
  for select to anon, authenticated
  using (is_active and deleted_at is null and public.is_active_business(business_id)
         and exists (
           select 1 from public.loyalty_programs lp
           where lp.id = loyalty_rewards.program_id
             and lp.business_id = loyalty_rewards.business_id
             and lp.is_active
         ));
create policy subscription_plans_public_read on public.subscription_plans
  for select to anon, authenticated using (is_active);

-- Owner read-only views of their customers/loyalty (writes are server-side
-- transactional functions in Stage 4; balances are never client-writable).
do $$
declare t text;
begin
  foreach t in array array[
    'customer_business_memberships','stamp_requests','loyalty_transactions',
    'reward_redemptions','customer_consents','business_subscriptions',
    'business_status_history'
  ] loop
    execute format(
      'create policy %I on public.%I for select to authenticated
       using (public.is_business_member(business_id))',
      t || '_member_read', t);
  end loop;
end $$;

-- Customers table: owner may read only customers joined to their business.
create policy customers_member_read on public.customers
  for select to authenticated using (
    exists (
      select 1 from public.customer_business_memberships cbm
      where cbm.customer_id = customers.id
        and public.is_business_member(cbm.business_id)
    )
  );

-- Intentionally NO client policies (deny-by-default) on:
-- counter_credentials, message_queue/message_logs writes, user_roles writes,
-- loyalty_transactions writes, customer writes. Server actions / workers
-- using the service role handle these after their own authorization checks.

-- ---------------------------------------------------------- helper grants
-- RLS policy expressions evaluate with the QUERYING role's privileges, so
-- helpers used in policies must stay executable by those roles:
--   is_active_business  -> anon + authenticated (public-read policies)
--   is_platform_admin / is_business_member -> authenticated only (no anon
--     policy uses them). They only answer about the caller's own uid.
-- PUBLIC execute (the Postgres default for functions) is revoked so no
-- other role inherits access implicitly.
revoke all on function public.is_active_business(uuid) from public;
grant execute on function public.is_active_business(uuid)
  to anon, authenticated, service_role;
revoke all on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin()
  to authenticated, service_role;
revoke all on function public.is_business_member(uuid) from public, anon;
grant execute on function public.is_business_member(uuid)
  to authenticated, service_role;

-- END supabase/migrations/0001_foundation.sql

-- ============================================================
-- BEGIN supabase/migrations/0002_stage2.sql
-- ============================================================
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

-- END supabase/migrations/0002_stage2.sql

-- ============================================================
-- BEGIN supabase/migrations/0003_stage3.sql
-- ============================================================
-- GQR Stage 3: menu/services, offers, featured item, image storage.
-- Apply after 0001 + 0002.
--
-- Already in 0001 (not duplicated here): member full-CRUD policies on
-- menu_categories/menu_items/featured_items/business_offers, public reads
-- limited to active businesses (offers/featured also date-windowed), offer
-- and featured ends_at > starts_at checks, one-live-featured unique index.
-- This migration adds: storage bucket + path-scoped policies, same-business
-- integrity triggers, a public read for business_settings (menu_visible),
-- and transactional featured-item RPCs.

-- ---------------------------------------------------------- storage bucket
-- Public-read bucket for logo/cover/menu/offer photos. Object path MUST be
-- {business_id}/{kind}/{file}. Writes are limited to members of that
-- business by the policies below; the folder prefix is the tenant boundary.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'business-assets', 'business-assets', true,
  2097152, -- 2 MB hard cap; client compresses to ~100 KB WebP before upload
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- First path segment as uuid, or null when malformed (never raises, so a
-- junk path simply matches no policy instead of erroring the request).
create or replace function public.storage_business_id(p_name text)
returns uuid language plpgsql stable set search_path = public as $$
begin
  return (storage.foldername(p_name))[1]::uuid;
exception when others then
  return null;
end $$;
-- Used only inside authenticated storage policies (RLS evaluates as the
-- querying role, hence the authenticated grant); never anon/public.
revoke all on function public.storage_business_id(text) from public, anon;
grant execute on function public.storage_business_id(text)
  to authenticated, service_role;

-- NO select policy on storage.objects: the bucket is public, so files are
-- served via the public URL without RLS; a select policy would additionally
-- let anon LIST/enumerate every shop's objects through the API.
drop policy if exists business_assets_public_read on storage.objects;

-- Platform admin: full access to the bucket (support/cleanup).
drop policy if exists business_assets_admin_all on storage.objects;
create policy business_assets_admin_all on storage.objects
  for all to authenticated
  using (bucket_id = 'business-assets' and public.is_platform_admin())
  with check (bucket_id = 'business-assets' and public.is_platform_admin());

drop policy if exists business_assets_member_insert on storage.objects;
create policy business_assets_member_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'business-assets'
    and public.is_business_member(public.storage_business_id(name))
  );

drop policy if exists business_assets_member_update on storage.objects;
create policy business_assets_member_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'business-assets'
    and public.is_business_member(public.storage_business_id(name))
  )
  with check (
    bucket_id = 'business-assets'
    and public.is_business_member(public.storage_business_id(name))
  );

drop policy if exists business_assets_member_delete on storage.objects;
create policy business_assets_member_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'business-assets'
    and public.is_business_member(public.storage_business_id(name))
  );

-- ------------------------------------------- public read of menu visibility
-- business_settings had member/admin policies only; the public shop page
-- needs menu_visible for active businesses. Settings hold no secrets
-- (stamp limits/thresholds are shown to customers implicitly anyway).
drop policy if exists business_settings_public_read on public.business_settings;
create policy business_settings_public_read on public.business_settings
  for select to anon, authenticated
  using (public.is_active_business(business_id));

-- ---------------------------------------------- same-business integrity
-- FKs alone allow pointing at another tenant's rows. These triggers make
-- cross-business references impossible at the DB level, not just in app code.
create or replace function public.guard_menu_item_refs()
returns trigger language plpgsql set search_path = public as $$
declare v_category public.business_category;
begin
  if new.category_id is not null and not exists (
    select 1 from public.menu_categories
    where id = new.category_id and business_id = new.business_id
  ) then
    raise exception 'category does not belong to this business';
  end if;
  select category into v_category from public.businesses where id = new.business_id;
  if v_category = 'salon_beauty' then
    new.is_veg := null; -- veg/non-veg is food-only, enforced not just hidden
  end if;
  return new;
end $$;

drop trigger if exists menu_items_guard_refs on public.menu_items;
create trigger menu_items_guard_refs
  before insert or update on public.menu_items
  for each row execute function public.guard_menu_item_refs();

create or replace function public.guard_featured_item_refs()
returns trigger language plpgsql set search_path = public as $$
begin
  -- Only validate when the reference is set/changed. Validating on every
  -- update made a featured row un-clearable once its item was soft-deleted
  -- (clear_featured_item only sets ends_at and must always succeed).
  if tg_op = 'UPDATE'
     and new.menu_item_id is not distinct from old.menu_item_id
     and new.business_id is not distinct from old.business_id then
    return new;
  end if;
  if not exists (
    select 1 from public.menu_items
    where id = new.menu_item_id and business_id = new.business_id
      and deleted_at is null
  ) then
    raise exception 'featured item does not belong to this business';
  end if;
  return new;
end $$;

drop trigger if exists featured_items_guard_refs on public.featured_items;
create trigger featured_items_guard_refs
  before insert or update on public.featured_items
  for each row execute function public.guard_featured_item_refs();

-- ------------------------------------------------------- featured item RPCs
-- Setting a featured item ends the previous live row and inserts the new
-- one atomically (the partial unique index allows only one ends_at null).
create or replace function public.set_featured_item(
  p_business_id uuid, p_menu_item_id uuid
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_business_id is null or p_menu_item_id is null then
    raise exception 'business id and menu item id are required';
  end if;
  if public.is_business_member(p_business_id) is not true
     and public.is_platform_admin() is not true then
    raise exception 'not a member of this business';
  end if;
  if not exists (
    select 1 from public.menu_items
    where id = p_menu_item_id and business_id = p_business_id
      and deleted_at is null
  ) then
    raise exception 'item does not belong to this business';
  end if;
  update public.featured_items set ends_at = now()
   where business_id = p_business_id and ends_at is null;
  insert into public.featured_items (business_id, menu_item_id)
  values (p_business_id, p_menu_item_id) returning id into v_id;
  return v_id;
end $$;

create or replace function public.clear_featured_item(p_business_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_business_id is null then raise exception 'business id is required'; end if;
  if public.is_business_member(p_business_id) is not true
     and public.is_platform_admin() is not true then
    raise exception 'not a member of this business';
  end if;
  update public.featured_items set ends_at = now()
   where business_id = p_business_id and ends_at is null;
end $$;

revoke execute on function public.set_featured_item(uuid, uuid) from public, anon;
revoke execute on function public.clear_featured_item(uuid) from public, anon;
grant execute on function public.set_featured_item(uuid, uuid) to authenticated;
grant execute on function public.clear_featured_item(uuid) to authenticated;

-- --------------------------------------------------------------- indexes
create index if not exists menu_items_live_idx
  on public.menu_items (business_id, category_id, sort_order)
  where deleted_at is null;
create index if not exists menu_categories_live_idx
  on public.menu_categories (business_id, sort_order)
  where deleted_at is null and is_active;

-- END supabase/migrations/0003_stage3.sql

-- ============================================================
-- BEGIN supabase/migrations/0004_stage4_loyalty.sql
-- ============================================================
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

-- END supabase/migrations/0004_stage4_loyalty.sql

-- ============================================================
-- BEGIN supabase/migrations/0005_stage5_counter.sql
-- ============================================================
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

-- END supabase/migrations/0005_stage5_counter.sql

-- ============================================================
-- BEGIN supabase/migrations/0006_stage6_customer.sql
-- ============================================================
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

-- END supabase/migrations/0006_stage6_customer.sql

-- ============================================================
-- BEGIN supabase/migrations/0007_stage7_whatsapp.sql
-- ============================================================
-- Stage 7: WhatsApp OTP + message queue processing.
--
-- APP-BATCH CONTRACT (service-role only, use these instead of direct
-- otp_challenges reads/writes so limits/attempts are atomic):
--   otp_claim_attempt(p_challenge_id uuid, p_max int) -> boolean
--     Atomically increments attempts iff attempts < p_max and the challenge
--     is unconsumed/unexpired; true = this attempt may proceed to compare.
--   otp_create_challenge(p_phone text, p_ip text, p_code_hash text) -> uuid
--     Enforces 30s cooldown, 5/phone/hour, 20/IP/hour under advisory locks;
--     raises 'otp_cooldown: ...' / 'otp_rate_limited: ...' when blocked.
--     p_ip may be null (IP limit then skipped). Returns challenge id.
-- OTP challenges and queue writes are trusted-server only (service role).
-- Utility notifications are enqueued by a ledger trigger so approvals from
-- owner, counter, or admin all notify exactly once (dedupe_key).

create table public.otp_challenges (
  id uuid primary key default gen_random_uuid(),
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  code_hash text not null,
  ip_address text,
  attempts int not null default 0 check (attempts >= 0),
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at)
);
create index otp_challenges_phone_idx
  on public.otp_challenges (phone_e164, created_at desc);
create index otp_challenges_ip_idx
  on public.otp_challenges (ip_address, created_at desc)
  where ip_address is not null;
create index otp_challenges_expiry_idx
  on public.otp_challenges (expires_at) where consumed_at is null;
alter table public.otp_challenges enable row level security;
-- No client policies at all: deny-all for anon/authenticated. Only the
-- service role (which bypasses RLS) reads/writes challenges.

-- Atomic attempt claim: one UPDATE, so concurrent verify calls can never
-- both pass the attempt cap (check-then-increment in app code could).
create or replace function public.otp_claim_attempt(
  p_challenge_id uuid, p_max int
) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_challenge_id is null then raise exception 'challenge id is required'; end if;
  if p_max is null or p_max < 1 then raise exception 'max attempts must be >= 1'; end if;
  update public.otp_challenges
  set attempts = attempts + 1
  where id = p_challenge_id
    and attempts < p_max
    and consumed_at is null
    and expires_at > now()
  returning id into v_id;
  return v_id is not null;
end $$;
revoke all on function public.otp_claim_attempt(uuid, int)
  from public, anon, authenticated;
grant execute on function public.otp_claim_attempt(uuid, int) to service_role;

-- Atomic challenge creation with rate limits. Advisory xact locks keyed by
-- phone (then IP, consistent order) serialise concurrent sends so the
-- count checks below cannot be raced.
create or replace function public.otp_create_challenge(
  p_phone text, p_ip text, p_code_hash text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_phone text := trim(coalesce(p_phone, ''));
  v_ip text := nullif(trim(coalesce(p_ip, '')), '');
  v_id uuid; v_last timestamptz; v_count int;
begin
  if v_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'phone must be E.164';
  end if;
  if coalesce(trim(p_code_hash), '') = '' then
    raise exception 'code hash is required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('otp:phone:' || v_phone, 0));
  if v_ip is not null then
    perform pg_advisory_xact_lock(hashtextextended('otp:ip:' || v_ip, 0));
  end if;
  select max(created_at) into v_last from public.otp_challenges
  where phone_e164 = v_phone;
  if v_last is not null and v_last + interval '30 seconds' > now() then
    raise exception 'otp_cooldown: wait 30 seconds before requesting another code';
  end if;
  select count(*) into v_count from public.otp_challenges
  where phone_e164 = v_phone and created_at > now() - interval '1 hour';
  if v_count >= 5 then
    raise exception 'otp_rate_limited: too many codes for this phone; try again in an hour';
  end if;
  if v_ip is not null then
    select count(*) into v_count from public.otp_challenges
    where ip_address = v_ip and created_at > now() - interval '1 hour';
    if v_count >= 20 then
      raise exception 'otp_rate_limited: too many codes from this network; try again in an hour';
    end if;
  end if;
  insert into public.otp_challenges (phone_e164, code_hash, ip_address)
  values (v_phone, p_code_hash, v_ip)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.otp_create_challenge(text, text, text)
  from public, anon, authenticated;
grant execute on function public.otp_create_challenge(text, text, text)
  to service_role;

alter table public.message_queue
  add column if not exists dedupe_key text,
  add column if not exists claimed_at timestamptz;
create unique index if not exists message_queue_dedupe_idx
  on public.message_queue (dedupe_key) where dedupe_key is not null;

create table public.whatsapp_webhooks (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'msg91',
  provider_message_id text,
  event_status text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index whatsapp_webhooks_msg_idx
  on public.whatsapp_webhooks (provider_message_id, created_at);
alter table public.whatsapp_webhooks enable row level security;
create policy whatsapp_webhooks_admin_read on public.whatsapp_webhooks
  for select to authenticated using (public.is_platform_admin());

-- Per-shop usage for the admin view (security invoker: admin RLS applies).
create or replace view public.messaging_usage
with (security_invoker = true) as
select business_id, category, status, count(*)::bigint as messages,
       -- Day boundary is the shops' day (Asia/Kolkata), not UTC/server tz.
       date_trunc('day', created_at at time zone 'Asia/Kolkata') as day
from public.message_queue
group by business_id, category, status,
         date_trunc('day', created_at at time zone 'Asia/Kolkata');
revoke all on public.messaging_usage from public, anon;
grant select on public.messaging_usage to authenticated, service_role;

-- Claim due messages atomically (auth > utility > marketing via priority).
-- Service-role only; SKIP LOCKED makes concurrent processors safe. Rows
-- stuck in 'sending' >10 min are reclaimable (crashed processor).
create or replace function public.claim_due_messages(p_limit int default 50)
returns setof public.message_queue
language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.message_queue q
  set status = 'sending', claimed_at = now(), attempts = q.attempts + 1,
      updated_at = now()
  where q.id in (
    select id from public.message_queue
    where scheduled_at <= now()
      and (status = 'queued'
           or (status = 'sending' and claimed_at < now() - interval '10 minutes'))
    order by priority asc, scheduled_at asc
    limit greatest(1, least(p_limit, 200))
    for update skip locked
  )
  returning q.*;
end $$;
revoke all on function public.claim_due_messages(int) from public, anon, authenticated;
grant execute on function public.claim_due_messages(int) to service_role;

-- Utility notifications from the immutable ledger. Template keys here are
-- canonical GQR keys; the app maps them to provider template names via env.
create or replace function public.enqueue_loyalty_notification()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_phone text; v_business text; v_balance int; v_reward text; v_cost int;
begin
  if new.type not in ('stamp_earned', 'stamp_redeemed') then
    return new;
  end if;
  select c.phone_e164, b.name into v_phone, v_business
  from public.customers c, public.businesses b
  where c.id = new.customer_id and b.id = new.business_id;
  if v_phone is null then return new; end if;
  -- Stage-4 RPCs insert the ledger row BEFORE updating the derived
  -- balance, so the post-transaction balance is stored + quantity.
  select stamps_balance + new.quantity into v_balance
  from public.customer_business_memberships
  where business_id = new.business_id and customer_id = new.customer_id;

  if new.type = 'stamp_earned' then
    insert into public.message_queue
      (business_id, customer_id, to_phone_e164, category, template_name,
       payload, priority, dedupe_key)
    values (new.business_id, new.customer_id, v_phone, 'utility',
      'stamp_confirmation',
      jsonb_build_object('business_name', v_business,
                         'balance', coalesce(v_balance, 0)),
      5, 'stamp:' || new.id::text)
    on conflict (dedupe_key) where dedupe_key is not null do nothing;
    -- Reward unlocked: cheapest active reward the balance now covers but
    -- did not cover before this stamp.
    select name, stamps_cost into v_reward, v_cost
    from public.loyalty_rewards
    where business_id = new.business_id and is_active and deleted_at is null
      and stamps_cost <= coalesce(v_balance, 0)
      and stamps_cost > coalesce(v_balance, 0) - new.quantity
    order by stamps_cost asc limit 1;
    if v_reward is not null then
      insert into public.message_queue
        (business_id, customer_id, to_phone_e164, category, template_name,
         payload, priority, dedupe_key)
      values (new.business_id, new.customer_id, v_phone, 'utility',
        'reward_unlocked',
        jsonb_build_object('business_name', v_business,
                           'reward_name', v_reward,
                           'balance', coalesce(v_balance, 0)),
        5, 'unlocked:' || new.id::text)
      on conflict (dedupe_key) where dedupe_key is not null do nothing;
    end if;
  else
    select name into v_reward from public.loyalty_rewards where id = new.reward_id;
    insert into public.message_queue
      (business_id, customer_id, to_phone_e164, category, template_name,
       payload, priority, dedupe_key)
    values (new.business_id, new.customer_id, v_phone, 'utility',
      'reward_redeemed',
      jsonb_build_object('business_name', v_business,
                         'reward_name', coalesce(v_reward, 'Reward'),
                         'balance', coalesce(v_balance, 0)),
      5, 'redeemed:' || new.id::text)
    on conflict (dedupe_key) where dedupe_key is not null do nothing;
  end if;
  return new;
end $$;
drop trigger if exists loyalty_tx_notify on public.loyalty_transactions;
create trigger loyalty_tx_notify
  after insert on public.loyalty_transactions
  for each row execute function public.enqueue_loyalty_notification();

-- END supabase/migrations/0007_stage7_whatsapp.sql
