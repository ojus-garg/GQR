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
