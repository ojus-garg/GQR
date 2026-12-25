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
