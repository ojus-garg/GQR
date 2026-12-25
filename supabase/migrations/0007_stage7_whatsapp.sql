-- Stage 7: WhatsApp OTP + message queue processing.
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
alter table public.otp_challenges enable row level security;
-- No client policies at all: deny-all for anon/authenticated. Only the
-- service role (which bypasses RLS) reads/writes challenges.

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
       date_trunc('day', created_at) as day
from public.message_queue
group by business_id, category, status, date_trunc('day', created_at);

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
