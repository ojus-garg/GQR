#!/usr/bin/env node
/**
 * GQR load-test tool — see loadtest/README.md before running.
 *
 * Simulates, against a NON-PRODUCTION Supabase project + a dedicated
 * test shop:
 *   1. counters : N counter realtime subscriptions (stamp_requests,
 *                 filtered by business_id, counter-JWT auth — same
 *                 shape as src/components/counter-queue.tsx)
 *   2. burst    : simultaneous stamp requests from distinct test
 *                 customers (service-role RPC request_stamp), while
 *                 counters listen; measures request latency and
 *                 realtime event delivery latency/coverage
 *   3. approve  : approve those requests through the counter JWT
 *                 (approve_stamp RPC — service role alone is NOT
 *                 authorized to decide, by design, migration 0005)
 *   4. shop     : concurrent GETs of the public /shop/<slug> page
 *
 * Safety: refuses to run without LOADTEST_CONFIRM=1, refuses shop
 * slugs that don't look like test shops (unless explicitly overridden),
 * caps all concurrency/counts, never prints secrets or phone numbers.
 * Test customers use reserved-looking +91 99999xxxxx numbers and are
 * named "Loadtest <runId> …" so they are easy to spot. Approved stamps
 * write immutable ledger rows that CANNOT be deleted (by design) —
 * use a throwaway test shop / staging project. See README cleanup.
 */
import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

// ------------------------------------------------------------------ config
const CAPS = { counters: 200, burst: 500, concurrency: 100, shopRequests: 1000 };

function arg(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

const cfg = {
  url: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "",
  serviceKey:
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "",
  anonKey:
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    "",
  jwtSecret: process.env.SUPABASE_JWT_SECRET || "",
  slug: arg("slug", process.env.LOADTEST_SHOP_SLUG || ""),
  siteUrl: (arg("site", process.env.LOADTEST_SITE_URL || "")).replace(/\/$/, ""),
  scenario: arg("scenario", "all"),
  counters: Number(arg("counters", process.env.LOADTEST_COUNTERS || 150)),
  burst: Number(arg("burst", process.env.LOADTEST_BURST || 100)),
  concurrency: Number(arg("concurrency", process.env.LOADTEST_CONCURRENCY || 25)),
  shopRequests: Number(arg("shop-requests", process.env.LOADTEST_SHOP_REQUESTS || 200)),
  cleanup: flag("cleanup"),
};

function die(msg) {
  console.error(`\nREFUSING TO RUN: ${msg}\nSee loadtest/README.md.`);
  process.exit(2);
}

if (process.env.LOADTEST_CONFIRM !== "1") {
  die(
    "set LOADTEST_CONFIRM=1 to confirm this targets a NON-PRODUCTION " +
      "project / throwaway test shop. This creates real customers, stamp " +
      "requests and immutable ledger rows.",
  );
}
if (!cfg.url || !cfg.serviceKey) die("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
if (!cfg.anonKey) die("SUPABASE_ANON_KEY (publishable key) is required for counter clients.");
if (!cfg.jwtSecret)
  die("SUPABASE_JWT_SECRET is required to mint counter JWTs (approve/realtime).");
if (!cfg.slug) die("pass --slug=<test-shop-slug> (or LOADTEST_SHOP_SLUG).");
if (!/(test|demo|load)/i.test(cfg.slug) && process.env.LOADTEST_ALLOW_REAL_SHOP !== "1") {
  die(
    `shop slug "${cfg.slug}" doesn't look like a test shop. Use a dedicated ` +
      "test/demo shop, or set LOADTEST_ALLOW_REAL_SHOP=1 if you truly mean it.",
  );
}
for (const [k, cap] of Object.entries(CAPS)) {
  const v = cfg[k];
  if (!Number.isFinite(v) || v < 0 || v > cap) die(`${k} must be 0–${cap} (got ${v}).`);
}
if (cfg.concurrency < 1) die("concurrency must be at least 1.");
const want = (s) => cfg.scenario === "all" || cfg.scenario.split(",").includes(s);
if (want("shop") && !cfg.siteUrl)
  die("shop scenario needs --site=https://your-deployment (or LOADTEST_SITE_URL).");

const runId = randomUUID().slice(0, 8);
console.log("⚠️  GQR LOAD TEST — non-production only. This writes real rows.");
console.log(
  `target host=${new URL(cfg.url).host} slug=${cfg.slug} run=${runId} ` +
    `scenario=${cfg.scenario} counters=${cfg.counters} burst=${cfg.burst} ` +
    `concurrency=${cfg.concurrency} shopRequests=${cfg.shopRequests}`,
);

// ------------------------------------------------------------------ helpers
const now = () => performance.now();
function stats(samples) {
  if (!samples.length) return { n: 0 };
  const s = [...samples].sort((a, b) => a - b);
  const pct = (p) => s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
  return {
    n: s.length,
    min: Math.round(s[0]),
    p50: Math.round(pct(50)),
    p95: Math.round(pct(95)),
    p99: Math.round(pct(99)),
    max: Math.round(s[s.length - 1]),
    mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length),
  };
}
const fmt = (label, samples, errors) =>
  console.log(
    `${label.padEnd(28)} ${JSON.stringify(stats(samples))} ms  errors=${errors}`,
  );

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx], idx);
      }
    }),
  );
  return out;
}
const errMsg = (e) => String(e?.message || e || "unknown").slice(0, 160);
function tally(errors) {
  const by = {};
  for (const e of errors) by[e] = (by[e] || 0) + 1;
  for (const [m, n] of Object.entries(by)) console.log(`    ×${n}  ${m}`);
}

const b64url = (buf) =>
  Buffer.from(buf).toString("base64url");
function mintCounterJwt(business) {
  // Same claims as src/lib/counter-auth.ts (migration 0005).
  const t = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(
    JSON.stringify({
      aud: "authenticated",
      role: "authenticated",
      sub: business.id,
      iat: t,
      exp: t + 3600,
      gqr_counter_business_id: business.id,
      gqr_counter_pin_version: String(business.pinVersion),
      gqr_counter_slug: cfg.slug,
      gqr_counter_name: "Loadtest counter",
    }),
  );
  const sig = createHmac("sha256", cfg.jwtSecret)
    .update(`${head}.${body}`)
    .digest("base64url");
  return `${head}.${body}.${sig}`;
}

// ------------------------------------------------------------------ setup
const admin = createClient(cfg.url, cfg.serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data: shop, error: shopErr } = await admin
  .from("businesses")
  .select("id, slug, status, category")
  .eq("slug", cfg.slug)
  .maybeSingle();
if (shopErr || !shop) die(`shop "${cfg.slug}" not found (${errMsg(shopErr)}).`);
if (shop.status !== "active")
  die(`shop "${cfg.slug}" is ${shop.status}, must be active (approve it in /admin first).`);

const { data: cred } = await admin
  .from("counter_credentials")
  .select("pin_version, is_active")
  .eq("business_id", shop.id)
  .maybeSingle();
if (!cred?.is_active)
  die("no active counter PIN for this shop — set one in /owner first (counter JWT needs pin_version).");
shop.pinVersion = cred.pin_version;
const counterJwt = mintCounterJwt(shop);
const counterClient = () =>
  createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${counterJwt}` } },
  });

// ------------------------------------------------------- phase 1: counters
const eventSeenAt = new Map(); // requestId -> first event time (ms epoch-ish)
let counterClients = [];
if (want("counters") || want("burst")) {
  const n = cfg.counters;
  console.log(`\n[1] Opening ${n} counter realtime subscriptions…`);
  const t0 = now();
  let subscribed = 0;
  const subErrors = [];
  counterClients = Array.from({ length: n }, () => counterClient());
  await Promise.all(
    counterClients.map(
      (client, i) =>
        new Promise((resolve) => {
          const timer = setTimeout(() => {
            subErrors.push("subscribe timeout 15s");
            resolve();
          }, 15000);
          client.realtime.setAuth(counterJwt);
          client
            .channel(`loadtest-${runId}-${i}`)
            .on(
              "postgres_changes",
              {
                event: "INSERT",
                schema: "public",
                table: "stamp_requests",
                filter: `business_id=eq.${shop.id}`,
              },
              (payload) => {
                const id = payload.new?.id;
                if (id && !eventSeenAt.has(id)) eventSeenAt.set(id, now());
              },
            )
            .subscribe((status) => {
              if (status === "SUBSCRIBED") {
                subscribed++;
                clearTimeout(timer);
                resolve();
              } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
                subErrors.push(status);
                clearTimeout(timer);
                resolve();
              }
            });
        }),
    ),
  );
  console.log(
    `    subscribed ${subscribed}/${n} in ${Math.round(now() - t0)} ms, errors=${subErrors.length}`,
  );
  tally(subErrors);
}

// ------------------------------------------- phase 2: burst stamp requests
let requestIds = [];
let customerIds = [];
if (want("burst") || want("approve")) {
  const n = cfg.burst;
  console.log(`\n[2] Creating ${n} test customers + stamp-request burst…`);
  // Distinct customers: eligibility is per customer (food 2/day, salon
  // 1/day), so one request each never trips the daily cap.
  // Fresh 10-digit subscriber numbers per run (9xxxxxxxxx range), so
  // repeat runs don't collide with yesterday's test customers or trip
  // the per-customer daily stamp cap.
  const base = 9_000_000_000 + ((Date.now() % 100_000) * 1000) % 900_000_000;
  const uniqPhones = Array.from(
    { length: n },
    (_, i) => `+91${base + i}`,
  );
  const createLat = [];
  const createErr = [];
  customerIds = (
    await pool(uniqPhones, cfg.concurrency, async (phone, i) => {
      const t = now();
      const { data, error } = await admin.rpc("get_or_create_customer", {
        p_business_id: shop.id,
        p_phone_e164: phone,
        p_name: `Loadtest ${runId} ${i}`,
      });
      createLat.push(now() - t);
      if (error) {
        createErr.push(errMsg(error));
        return null;
      }
      return data;
    })
  ).filter(Boolean);
  fmt("get_or_create_customer", createLat, createErr.length);
  tally(createErr);

  const burstStart = now();
  const reqLat = [];
  const reqErr = [];
  const requestedAt = new Map();
  requestIds = (
    await pool(customerIds, cfg.concurrency, async (customerId, i) => {
      const t = now();
      const { data, error } = await admin.rpc("request_stamp", {
        p_business_id: shop.id,
        p_customer_id: customerId,
        p_idempotency_key: `loadtest:${runId}:${i}`,
      });
      reqLat.push(now() - t);
      if (error) {
        reqErr.push(errMsg(error));
        return null;
      }
      requestedAt.set(data, t);
      return data;
    })
  ).filter(Boolean);
  const burstMs = now() - burstStart;
  fmt("request_stamp", reqLat, reqErr.length);
  tally(reqErr);
  console.log(
    `    ${requestIds.length}/${n} requests in ${Math.round(burstMs)} ms ` +
      `(${(requestIds.length / (burstMs / 1000)).toFixed(1)} req/s)`,
  );

  if (counterClients.length) {
    // Give realtime a moment to deliver, then measure coverage/latency.
    await new Promise((r) => setTimeout(r, 3000));
    const delivered = requestIds.filter((id) => eventSeenAt.has(id));
    const deliveryLat = delivered.map(
      (id) => eventSeenAt.get(id) - (requestedAt.get(id) ?? burstStart),
    );
    console.log(
      `    realtime INSERT seen by ≥1 counter: ${delivered.length}/${requestIds.length}`,
    );
    fmt("realtime delivery (approx)", deliveryLat, 0);
  }
}

// ------------------------------------------------------ phase 3: approvals
if (want("approve") && requestIds.length) {
  console.log(`\n[3] Approving ${requestIds.length} requests via counter JWT…`);
  const client = counterClient();
  const lat = [];
  const errs = [];
  let approved = 0;
  let expired = 0;
  await pool(requestIds, cfg.concurrency, async (id) => {
    const t = now();
    const { data, error } = await client.rpc("approve_stamp", {
      p_request_id: id,
    });
    lat.push(now() - t);
    if (error) errs.push(errMsg(error));
    else if (data === "approved") approved++;
    else if (data === "expired") expired++;
  });
  fmt("approve_stamp", lat, errs.length);
  tally(errs);
  console.log(`    approved=${approved} expired=${expired}`);
}

// ------------------------------------------------------ phase 4: shop page
if (want("shop")) {
  const url = `${cfg.siteUrl}/shop/${cfg.slug}`;
  console.log(`\n[4] ${cfg.shopRequests} GETs of ${url} …`);
  const lat = [];
  const errs = [];
  const statuses = {};
  let bytes = 0;
  const t0 = now();
  await pool(
    Array.from({ length: cfg.shopRequests }, (_, i) => i),
    cfg.concurrency,
    async () => {
      const t = now();
      try {
        const res = await fetch(url, { redirect: "manual" });
        const body = await res.arrayBuffer();
        bytes += body.byteLength;
        statuses[res.status] = (statuses[res.status] || 0) + 1;
        if (res.status >= 400) errs.push(`HTTP ${res.status}`);
      } catch (e) {
        errs.push(errMsg(e));
      }
      lat.push(now() - t);
    },
  );
  fmt("GET /shop/<slug>", lat, errs.length);
  tally(errs);
  console.log(
    `    statuses=${JSON.stringify(statuses)} avg ${(bytes / cfg.shopRequests / 1024).toFixed(1)} KB/page, ` +
      `${(cfg.shopRequests / ((now() - t0) / 1000)).toFixed(1)} req/s`,
  );
}

// ----------------------------------------------------------------- cleanup
for (const c of counterClients) {
  try {
    await c.removeAllChannels();
  } catch {}
}
if (cfg.cleanup && customerIds.length) {
  console.log("\n[cleanup] Removing what can be removed…");
  // Pending/rejected requests have no ledger row: deletable. Approved
  // requests + ledger rows + customers with ledger history are NOT
  // deletable (immutable ledger trigger, by design) — they stay as
  // clearly-named test data in the test shop.
  const { error: delErr, count } = await admin
    .from("stamp_requests")
    .delete({ count: "exact" })
    .in("customer_id", customerIds)
    .neq("status", "approved");
  console.log(
    delErr
      ? `    stamp_requests delete failed: ${errMsg(delErr)}`
      : `    deleted ${count ?? 0} non-approved stamp requests`,
  );
  const { data: withLedger } = await admin
    .from("loyalty_transactions")
    .select("customer_id")
    .in("customer_id", customerIds);
  const keep = new Set((withLedger || []).map((r) => r.customer_id));
  const removable = customerIds.filter((id) => !keep.has(id));
  if (removable.length) {
    const { error } = await admin.from("customers").delete().in("id", removable);
    console.log(
      error
        ? `    customer delete failed: ${errMsg(error)}`
        : `    deleted ${removable.length} test customers with no ledger history`,
    );
  }
  if (keep.size) {
    console.log(
      `    ${keep.size} test customers retained: approved stamps wrote ` +
        "immutable ledger rows (cannot delete by design). Use a throwaway " +
        "shop/project, or reset the staging DB.",
    );
  }
}

console.log("\nDone. Interpret with loadtest/README.md — free-tier numbers");
console.log("are a floor, not a production capacity claim.");
process.exit(0);
