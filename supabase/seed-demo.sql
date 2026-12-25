-- ============================================================================
-- GQR demo seed — two fictional ACTIVE businesses for demo/testing
-- ============================================================================
-- HOW TO RUN
--   Supabase dashboard -> SQL Editor -> New query -> paste this whole file
--   -> Run. Run it as the default `postgres` role (SQL editor default);
--   RLS does not apply to that role, which is why direct inserts work.
--   Prerequisite: migrations 0001-0007 already applied.
--
-- WHAT IT CREATES
--   * "Demo Brew Café"  (food_drink)  slug: demo-brew-cafe   counter PIN 1234
--   * "Demo Glow Salon" (salon_beauty) slug: demo-glow-salon counter PIN 5678
--   Each with settings, hours, catalogue, live offers, a featured item,
--   loyalty program + rewards, an active founding subscription, 12 demo
--   customers with memberships, stamp-ledger history over past weeks,
--   some approved redemptions, and mixed marketing consents.
--   All names/phones are fictional (+91 99999 00xxx). No owner membership
--   is created (that needs a real auth user) — see docs/DEMO.md to attach
--   your own login as owner if you want the owner dashboard view.
--
-- IDEMPOTENCY
--   Safe to re-run: if either demo slug already exists the whole seed is
--   skipped with a notice (nothing is duplicated or reset). To re-seed
--   from scratch, run the cleanup block at the bottom first.
--
-- NOTES
--   * The WhatsApp notify trigger (loyalty_tx_notify) is disabled during
--     seeding so historical ledger rows do not queue utility messages to
--     fictional numbers; it is re-enabled before commit. Everything runs
--     in one statement/transaction, so a failure rolls back cleanly,
--     trigger state included.
--   * Counter PINs are inserted directly with bcrypt crypt() because
--     set_counter_pin() requires an authenticated owner/admin session,
--     which the SQL editor does not have. Same hash format as the RPC.
--   * Balances in customer_business_memberships equal the ledger sums
--     inserted here (earned - redeemed), matching the Stage-4 invariant.
-- ============================================================================

-- pgcrypto (crypt/gen_salt) lives in the extensions schema on Supabase.
set search_path = public, extensions;

do $$
declare
  v_cafe  uuid := 'd0000000-0000-4000-8000-000000000001';
  v_salon uuid := 'd0000000-0000-4000-8000-000000000002';
  v_prog_cafe  uuid := 'd0000000-0000-4000-8000-000000000011';
  v_prog_salon uuid := 'd0000000-0000-4000-8000-000000000012';
  v_plan uuid;
  v_names text[] := array[
    'Aarav Mehta','Priya Sharma','Rohan Patil','Sneha Kulkarni',
    'Vikram Singh','Ananya Iyer','Karan Malhotra','Divya Nair',
    'Arjun Desai','Meera Joshi','Nikhil Rao','Kavita Verma'];
  -- stamps earned per customer (index-aligned with v_names)
  v_cafe_earned  int[] := array[15,11,9,7,6,5,4,3,2,1,0,12];
  v_salon_earned int[] := array[13,10,8,6,5,4,3,2,2,1,0,9];
  v_cust uuid;
  v_biz uuid;
  v_earned int;
  v_redeemed int;
  v_reward uuid;
  v_cost int;
  v_req uuid;
  v_red uuid;
  v_ts timestamptz;
  i int;
  j int;
begin
  if exists (select 1 from public.businesses
             where slug in ('demo-brew-cafe','demo-glow-salon')) then
    raise notice 'Demo seed skipped: demo businesses already exist. Run cleanup first to re-seed.';
    return;
  end if;

  -- Historical ledger rows must not queue WhatsApp utility messages.
  alter table public.loyalty_transactions disable trigger loyalty_tx_notify;

  -- ---------------------------------------------------------- businesses
  insert into public.businesses
    (id, slug, name, category, status, description, address, city, state,
     phone_e164, google_maps_url, google_review_url, social_links, last_active_at)
  values
    (v_cafe, 'demo-brew-cafe', 'Demo Brew Café', 'food_drink', 'active',
     'Fictional demo café for GQR — filter coffee, bakes and all-day snacks. Not a real business.',
     '12, MG Road (Demo)', 'Pune', 'Maharashtra', '+919999900100',
     'https://maps.google.com/?q=MG+Road+Pune',
     'https://g.page/r/demo-brew-cafe/review',
     '{"instagram":"https://instagram.com/demo.brew.cafe"}'::jsonb, now()),
    (v_salon, 'demo-glow-salon', 'Demo Glow Salon', 'salon_beauty', 'active',
     'Fictional demo salon for GQR — hair, skin and grooming. Not a real business.',
     '4, FC Road (Demo)', 'Pune', 'Maharashtra', '+919999900200',
     'https://maps.google.com/?q=FC+Road+Pune',
     'https://g.page/r/demo-glow-salon/review',
     '{"instagram":"https://instagram.com/demo.glow.salon"}'::jsonb, now());

  insert into public.business_status_history (business_id, from_status, to_status, reason)
  values (v_cafe, null, 'active', 'demo seed'),
         (v_salon, null, 'active', 'demo seed');

  insert into public.business_settings
    (business_id, menu_visible, loyalty_enabled, max_stamps_per_day,
     min_stamp_gap_minutes, inactivity_threshold_days)
  values (v_cafe, true, true, 2, 60, 30),
         (v_salon, true, true, 1, 0, 60);

  -- Hours: day_of_week 0=Sunday .. 6=Saturday (JS getDay convention).
  insert into public.business_hours (business_id, day_of_week, opens_at, closes_at, is_closed)
  select v_cafe, d, '08:00', '22:00', false from generate_series(0,6) d;
  insert into public.business_hours (business_id, day_of_week, opens_at, closes_at, is_closed)
  select v_salon, d, '10:00', '20:00', d = 1 from generate_series(0,6) d; -- closed Mondays

  -- Active founding subscription so auto-expire never touches the demos.
  select id into v_plan from public.subscription_plans where slug = 'founding';
  if v_plan is not null then
    insert into public.business_subscriptions (business_id, plan_id, status, starts_at, ends_at)
    values (v_cafe, v_plan, 'active', now() - interval '30 days', now() + interval '335 days'),
           (v_salon, v_plan, 'active', now() - interval '30 days', now() + interval '335 days');
  end if;

  -- Counter PINs: café 1234, salon 5678 (bcrypt, same as set_counter_pin).
  insert into public.counter_credentials (business_id, pin_hash, is_active, pin_version)
  values (v_cafe,  crypt('1234', gen_salt('bf', 10)), true, 1),
         (v_salon, crypt('5678', gen_salt('bf', 10)), true, 1);

  -- ---------------------------------------------------------- café menu
  insert into public.menu_categories (id, business_id, name, sort_order) values
    ('d0000000-0000-4000-8000-000000000101', v_cafe, 'Coffee & Beverages', 1),
    ('d0000000-0000-4000-8000-000000000102', v_cafe, 'All-Day Snacks', 2),
    ('d0000000-0000-4000-8000-000000000103', v_cafe, 'Bakes & Desserts', 3);

  insert into public.menu_items
    (id, business_id, category_id, name, description, price_paise, is_veg, is_bestseller, is_sold_out, sort_order)
  values
    ('d0000000-0000-4000-8000-000000000201', v_cafe, 'd0000000-0000-4000-8000-000000000101',
     'Masala Cold Coffee', 'Blended cold coffee with a hint of cardamom.', 14900, true, true, false, 1),
    ('d0000000-0000-4000-8000-000000000202', v_cafe, 'd0000000-0000-4000-8000-000000000101',
     'Filter Coffee', 'South Indian filter kaapi, served in a davara.', 9900, true, false, false, 2),
    ('d0000000-0000-4000-8000-000000000203', v_cafe, 'd0000000-0000-4000-8000-000000000101',
     'Cappuccino', 'Double shot with steamed milk foam.', 16900, true, false, false, 3),
    ('d0000000-0000-4000-8000-000000000204', v_cafe, 'd0000000-0000-4000-8000-000000000101',
     'Virgin Mint Mojito', 'Mint, lime and soda — no alcohol.', 12900, true, false, false, 4),
    ('d0000000-0000-4000-8000-000000000205', v_cafe, 'd0000000-0000-4000-8000-000000000102',
     'Grilled Veg Sandwich', 'Triple-layer, mint chutney, beetroot and capsicum.', 12900, true, true, false, 1),
    ('d0000000-0000-4000-8000-000000000206', v_cafe, 'd0000000-0000-4000-8000-000000000102',
     'Chicken Keema Pav', 'Spiced chicken keema with buttered pav.', 19900, false, false, false, 2),
    ('d0000000-0000-4000-8000-000000000207', v_cafe, 'd0000000-0000-4000-8000-000000000102',
     'Peri Peri Fries', 'Crispy fries dusted with peri peri masala.', 11900, true, false, true, 3),
    ('d0000000-0000-4000-8000-000000000208', v_cafe, 'd0000000-0000-4000-8000-000000000102',
     'Egg Bhurji Pav', 'Masala scrambled eggs, two pav.', 13900, false, false, false, 4),
    ('d0000000-0000-4000-8000-000000000209', v_cafe, 'd0000000-0000-4000-8000-000000000103',
     'Choco Chip Muffin', 'Baked fresh every morning.', 7900, true, false, false, 1),
    ('d0000000-0000-4000-8000-000000000210', v_cafe, 'd0000000-0000-4000-8000-000000000103',
     'Basque Cheesecake Slice', 'Caramelised top, creamy centre.', 21900, true, true, false, 2),
    ('d0000000-0000-4000-8000-000000000211', v_cafe, 'd0000000-0000-4000-8000-000000000103',
     'Banana Walnut Loaf', 'Thick slice, toasted on request.', 9900, true, false, false, 3);

  -- ---------------------------------------------------------- salon services
  insert into public.menu_categories (id, business_id, name, sort_order) values
    ('d0000000-0000-4000-8000-000000000111', v_salon, 'Hair', 1),
    ('d0000000-0000-4000-8000-000000000112', v_salon, 'Skin & Grooming', 2),
    ('d0000000-0000-4000-8000-000000000113', v_salon, 'Packages', 3);

  -- is_veg stays NULL for salons (trigger enforces it anyway).
  insert into public.menu_items
    (id, business_id, category_id, name, description, price_paise, is_veg, is_bestseller, is_sold_out, sort_order)
  values
    ('d0000000-0000-4000-8000-000000000221', v_salon, 'd0000000-0000-4000-8000-000000000111',
     'Haircut & Styling', 'Consultation, wash, cut and blow-dry finish.', 49900, null, true, false, 1),
    ('d0000000-0000-4000-8000-000000000222', v_salon, 'd0000000-0000-4000-8000-000000000111',
     'Global Hair Colour', 'Ammonia-free colour, shade consultation included.', 249900, null, false, false, 2),
    ('d0000000-0000-4000-8000-000000000223', v_salon, 'd0000000-0000-4000-8000-000000000111',
     'Keratin Smoothening', 'Frizz control treatment, lasts 3-4 months.', 399900, null, false, false, 3),
    ('d0000000-0000-4000-8000-000000000224', v_salon, 'd0000000-0000-4000-8000-000000000111',
     'Beard Trim & Shape', 'Hot towel finish.', 24900, null, false, false, 4),
    ('d0000000-0000-4000-8000-000000000225', v_salon, 'd0000000-0000-4000-8000-000000000112',
     'HydraGlow Facial', '60-minute hydrating facial for all skin types.', 149900, null, true, false, 1),
    ('d0000000-0000-4000-8000-000000000226', v_salon, 'd0000000-0000-4000-8000-000000000112',
     'Clean-Up', 'Deep cleanse, exfoliation and mask.', 69900, null, false, false, 2),
    ('d0000000-0000-4000-8000-000000000227', v_salon, 'd0000000-0000-4000-8000-000000000112',
     'Full Arms Waxing', 'Rica wax, includes underarms.', 59900, null, false, false, 3),
    ('d0000000-0000-4000-8000-000000000228', v_salon, 'd0000000-0000-4000-8000-000000000113',
     'Glow Package', 'Facial + haircut + clean-up in one visit.', 199900, null, true, false, 1),
    ('d0000000-0000-4000-8000-000000000229', v_salon, 'd0000000-0000-4000-8000-000000000113',
     'Groom Package', 'Haircut + beard + clean-up.', 99900, null, false, false, 2);

  -- ---------------------------------------------------------- featured + offers
  insert into public.featured_items (business_id, menu_item_id, starts_at, ends_at)
  values (v_cafe,  'd0000000-0000-4000-8000-000000000201', now() - interval '1 day', now() + interval '13 days'),
         (v_salon, 'd0000000-0000-4000-8000-000000000225', now() - interval '1 day', now() + interval '13 days');

  -- Date-relative windows: always live whenever the seed is run.
  insert into public.business_offers (business_id, title, description, starts_at, ends_at, is_active)
  values
    (v_cafe, 'Weekday Happy Hours', '20% off all coffees, Mon-Fri 4-7 PM.',
     now() - interval '2 days', now() + interval '28 days', true),
    (v_cafe, 'Buy 1 Get 1 Muffins', 'On all muffins, every weekend.',
     now() - interval '2 days', now() + interval '28 days', true),
    (v_salon, 'First Visit Offer', 'Flat ₹200 off on services above ₹999 for new customers.',
     now() - interval '2 days', now() + interval '28 days', true),
    (v_salon, 'Festive Glow Week', '25% off all packages this week.',
     now() - interval '1 day', now() + interval '6 days', true);

  -- ---------------------------------------------------------- loyalty programs + rewards
  insert into public.loyalty_programs (id, business_id, stamps_required, is_active)
  values (v_prog_cafe, v_cafe, 8, true),
         (v_prog_salon, v_salon, 6, true);

  insert into public.loyalty_rewards
    (id, business_id, program_id, name, description, stamps_cost, validity_days, is_active)
  values
    ('d0000000-0000-4000-8000-000000000301', v_cafe, v_prog_cafe,
     'Free Masala Cold Coffee', 'On the house — show this card at the counter.', 8, null, true),
    ('d0000000-0000-4000-8000-000000000302', v_cafe, v_prog_cafe,
     'Free Choco Chip Muffin', 'Any muffin from the bake counter.', 5, null, true),
    ('d0000000-0000-4000-8000-000000000303', v_salon, v_prog_salon,
     'Free Haircut & Styling', 'Full haircut service on the house.', 6, null, true),
    ('d0000000-0000-4000-8000-000000000304', v_salon, v_prog_salon,
     'Free Head Massage', '15-minute relaxing head massage add-on.', 4, null, true);

  -- ---------------------------------------------------------- customers + history
  -- Same 12 fictional people at both shops (separate balances per shop,
  -- exactly like production). Phones: +919999900001 .. +919999900012.
  for i in 1..12 loop
    v_cust := ('d0000000-0000-4000-8000-0000000004' || lpad(i::text, 2, '0'))::uuid;
    insert into public.customers (id, phone_e164, name, created_at)
    values (v_cust, '+9199999000' || lpad(i::text, 2, '0'), v_names[i],
            now() - interval '70 days' + (i || ' days')::interval)
    on conflict (phone_e164) do nothing;
    -- If the phone pre-existed under another id, use that row.
    select id into v_cust from public.customers
     where phone_e164 = '+9199999000' || lpad(i::text, 2, '0');

    foreach v_biz in array array[v_cafe, v_salon] loop
      v_earned := case when v_biz = v_cafe then v_cafe_earned[i] else v_salon_earned[i] end;
      -- Top customers have already redeemed the headline reward once.
      v_reward := case when v_biz = v_cafe
                       then 'd0000000-0000-4000-8000-000000000301'::uuid
                       else 'd0000000-0000-4000-8000-000000000303'::uuid end;
      v_cost := case when v_biz = v_cafe then 8 else 6 end;
      v_redeemed := case when v_earned >= v_cost + 3 then v_cost else 0 end;

      insert into public.customer_business_memberships
        (business_id, customer_id, stamps_balance, total_stamps_earned, last_visit_at, created_at)
      values (v_biz, v_cust, v_earned - v_redeemed, v_earned,
              case when v_earned > 0
                   then now() - ((12 - i) || ' days')::interval - interval '3 hours'
                   end,
              now() - interval '70 days' + (i || ' days')::interval)
      on conflict (business_id, customer_id) do nothing;

      -- Approved stamp requests + ledger rows spread over past weeks.
      for j in 1..v_earned loop
        v_ts := now() - ((v_earned - j) * 4 + (12 - i)) * interval '1 day'
                      - interval '3 hours';
        v_req := gen_random_uuid();
        insert into public.stamp_requests
          (id, business_id, customer_id, status, idempotency_key,
           requested_at, expires_at, decided_at)
        values (v_req, v_biz, v_cust, 'approved',
                'demo-seed-req-' || v_biz::text || '-' || i || '-' || j,
                v_ts, v_ts + interval '5 minutes', v_ts + interval '2 minutes');
        insert into public.loyalty_transactions
          (business_id, customer_id, type, quantity, stamp_request_id,
           idempotency_key, note, created_at)
        values (v_biz, v_cust, 'stamp_earned', 1, v_req,
                'demo-seed-tx-' || v_biz::text || '-' || i || '-' || j,
                'demo seed', v_ts + interval '2 minutes');
      end loop;

      if v_redeemed > 0 then
        v_ts := now() - interval '5 days' - interval '3 hours';
        v_red := gen_random_uuid();
        insert into public.reward_redemptions
          (id, business_id, customer_id, reward_id, status,
           stamps_cost_snapshot, stamps_spent, idempotency_key,
           requested_at, expires_at, decided_at)
        values (v_red, v_biz, v_cust, v_reward, 'approved',
                v_cost, v_cost,
                'demo-seed-red-' || v_biz::text || '-' || i,
                v_ts, v_ts + interval '5 minutes', v_ts + interval '2 minutes');
        insert into public.loyalty_transactions
          (business_id, customer_id, type, quantity, redemption_id, reward_id,
           idempotency_key, note, created_at)
        values (v_biz, v_cust, 'stamp_redeemed', -v_cost, v_red, v_reward,
                'demo-seed-rtx-' || v_biz::text || '-' || i,
                'demo seed', v_ts + interval '2 minutes');
      end if;

      -- Mixed consents: roughly 2/3 opted in, rest opted out / never asked.
      insert into public.customer_consents
        (business_id, customer_id, marketing_opt_in, consented_at, withdrawn_at, source)
      values (v_biz, v_cust,
              i % 3 <> 0,
              case when i % 3 <> 0 or i % 2 = 0 then now() - interval '60 days' end,
              case when i % 3 = 0 and i % 2 = 0 then now() - interval '10 days' end,
              'demo-seed')
      on conflict (business_id, customer_id) do nothing;
    end loop;
  end loop;

  alter table public.loyalty_transactions enable trigger loyalty_tx_notify;
  raise notice 'Demo seed done: demo-brew-cafe (PIN 1234), demo-glow-salon (PIN 5678).';
end $$;

-- Quick verification (should show 2 rows, status active):
select slug, name, category, status from public.businesses
where slug in ('demo-brew-cafe','demo-glow-salon');

-- ============================================================================
-- CLEANUP — remove all demo data (uncomment and run as one block).
-- Order matters: reward_redemptions restrict reward deletion, and the
-- immutable-ledger trigger blocks ledger deletes, so it is disabled
-- inside the transaction and re-enabled before commit.
-- ============================================================================
-- begin;
-- alter table public.loyalty_transactions disable trigger loyalty_tx_immutable;
-- alter table public.loyalty_transactions disable trigger loyalty_tx_notify;
-- delete from public.message_logs
--   where business_id in (select id from public.businesses
--                         where slug in ('demo-brew-cafe','demo-glow-salon'));
-- delete from public.message_queue
--   where business_id in (select id from public.businesses
--                         where slug in ('demo-brew-cafe','demo-glow-salon'));
-- delete from public.reward_redemptions
--   where business_id in (select id from public.businesses
--                         where slug in ('demo-brew-cafe','demo-glow-salon'));
-- delete from public.loyalty_transactions
--   where business_id in (select id from public.businesses
--                         where slug in ('demo-brew-cafe','demo-glow-salon'));
-- delete from public.stamp_requests
--   where business_id in (select id from public.businesses
--                         where slug in ('demo-brew-cafe','demo-glow-salon'));
-- delete from public.businesses
--   where slug in ('demo-brew-cafe','demo-glow-salon');  -- cascades the rest
-- delete from public.customers where phone_e164 like '+9199999000%';
-- alter table public.loyalty_transactions enable trigger loyalty_tx_immutable;
-- alter table public.loyalty_transactions enable trigger loyalty_tx_notify;
-- commit;
