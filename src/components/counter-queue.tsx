"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { counterLogout } from "@/app/actions/counter";

/**
 * Live counter queue. Talks to Supabase directly with the scoped counter
 * JWT (RLS: only this business's pending requests; approve/reject via the
 * Stage-4 RPCs which re-check the claim in Postgres). The token is passed
 * from the server page — it is deliberately narrow (one shop, pending
 * queue only, 12h) because Realtime needs it in the browser.
 */

type QueueItem = {
  kind: "stamp" | "redemption";
  id: string;
  customerName: string;
  phoneLast4: string;
  rewardName?: string;
  stampsCost?: number;
  requestedAt: string;
  expiresAt: string;
};

type Row = {
  id: string;
  requested_at: string;
  expires_at: string;
  customers: { name: string | null; phone_e164: string } | null;
  loyalty_rewards?: { name: string; stamps_cost: number } | null;
};

function toItem(kind: QueueItem["kind"], row: Row): QueueItem {
  return {
    kind,
    id: row.id,
    customerName: row.customers?.name?.trim() || "Customer",
    phoneLast4: row.customers?.phone_e164?.slice(-4) ?? "????",
    rewardName: row.loyalty_rewards?.name,
    stampsCost: row.loyalty_rewards?.stamps_cost,
    requestedAt: row.requested_at,
    expiresAt: row.expires_at,
  };
}

/** Auth-shaped failures mean the scoped session is dead, not a glitch. */
function isAuthError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const text = `${error.code ?? ""} ${error.message ?? ""}`.toLowerCase();
  return (
    text.includes("401") ||
    text.includes("pgrst301") ||
    text.includes("jwt") ||
    text.includes("unauthorized") ||
    text.includes("not authorised") ||
    text.includes("not authorized") ||
    text.includes("counter session") ||
    text.includes("session expired") ||
    text.includes("permission denied")
  );
}

const STAMP_SELECT =
  "id, requested_at, expires_at, customers(name, phone_e164)";
const REDEMPTION_SELECT =
  "id, requested_at, expires_at, customers(name, phone_e164), loyalty_rewards(name, stamps_cost)";

export function CounterQueue({
  supabaseUrl,
  anonKey,
  token,
  businessId,
  businessName,
  sessionExpiresAt,
}: {
  supabaseUrl: string;
  anonKey: string;
  token: string;
  businessId: string;
  businessName: string;
  sessionExpiresAt: number;
}) {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [connected, setConnected] = useState(false);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [soundOn, setSoundOn] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const audioRef = useRef<AudioContext | null>(null);
  const knownRef = useRef<Set<string>>(new Set());

  const supabase: SupabaseClient = useMemo(
    () =>
      createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      }),
    [supabaseUrl, anonKey, token],
  );

  const beep = useCallback(() => {
    const ctx = audioRef.current;
    if (!ctx) return;
    try {
      const t = ctx.currentTime;
      [880, 1320].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.25, t + i * 0.18);
        gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.18 + 0.16);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t + i * 0.18);
        osc.stop(t + i * 0.18 + 0.17);
      });
    } catch {
      // Sound is best-effort; the visual queue is the source of truth.
    }
  }, []);

  const load = useCallback(async () => {
    const result = await Promise.all([
      supabase
        .from("stamp_requests")
        .select(STAMP_SELECT)
        .eq("business_id", businessId)
        .eq("status", "pending")
        .gt("expires_at", new Date().toISOString())
        .order("requested_at"),
      supabase
        .from("reward_redemptions")
        .select(REDEMPTION_SELECT)
        .eq("business_id", businessId)
        .eq("status", "pending")
        .gt("expires_at", new Date().toISOString())
        .order("requested_at"),
    ]).catch(() => null);
    if (!result) {
      setLoadFailed(true);
      setLoaded(true);
      setError("Could not load the queue — check the connection and retry.");
      return;
    }
    const [stamps, redemptions] = result;
    if (stamps.error || redemptions.error) {
      setLoadFailed(true);
      setLoaded(true);
      if (isAuthError(stamps.error) || isAuthError(redemptions.error)) {
        setSessionExpired(true);
        setError(null);
      } else {
        setError("Could not load the queue — check the connection and retry.");
      }
      return;
    }
    setLoadFailed(false);
    const next = [
      ...((stamps.data ?? []) as unknown as Row[]).map((r) => toItem("stamp", r)),
      ...((redemptions.data ?? []) as unknown as Row[]).map((r) =>
        toItem("redemption", r),
      ),
    ].sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
    knownRef.current = new Set(next.map((i) => i.id));
    setItems(next);
    setLoaded(true);
    setError(null);
  }, [supabase, businessId]);

  // Fetch one row with joins (realtime payloads have no joined customer).
  const fetchOne = useCallback(
    async (kind: QueueItem["kind"], id: string) => {
      const table = kind === "stamp" ? "stamp_requests" : "reward_redemptions";
      const { data } = await supabase
        .from(table)
        .select(kind === "stamp" ? STAMP_SELECT : REDEMPTION_SELECT)
        .eq("id", id)
        .eq("status", "pending")
        .maybeSingle();
      if (!data) return;
      const item = toItem(kind, data as unknown as Row);
      setItems((prev) =>
        prev.some((i) => i.id === id)
          ? prev.map((i) => (i.id === id ? item : i))
          : [...prev, item].sort((a, b) =>
              a.requestedAt.localeCompare(b.requestedAt),
            ),
      );
    },
    [supabase],
  );

  useEffect(() => {
    load();
    supabase.realtime.setAuth(token);
    const channel = supabase
      .channel(`counter-${businessId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "stamp_requests",
          filter: `business_id=eq.${businessId}`,
        },
        (payload) => handleEvent("stamp", payload),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "reward_redemptions",
          filter: `business_id=eq.${businessId}`,
        },
        (payload) => handleEvent("redemption", payload),
      )
      .subscribe((status) => {
        const ok = status === "SUBSCRIBED";
        setConnected(ok);
        if (ok) load(); // recover anything missed while disconnected
      });

    function handleEvent(
      kind: QueueItem["kind"],
      payload: {
        eventType: string;
        new: Record<string, unknown>;
        old: Record<string, unknown>;
      },
    ) {
      const row = (payload.eventType === "DELETE" ? payload.old : payload.new) as {
        id?: string;
        status?: string;
      };
      if (!row.id) return;
      if (payload.eventType === "DELETE" || row.status !== "pending") {
        knownRef.current.delete(row.id);
        setItems((prev) => prev.filter((i) => i.id !== row.id));
        return;
      }
      const isNew = !knownRef.current.has(row.id);
      knownRef.current.add(row.id);
      if (isNew && payload.eventType === "INSERT") beep();
      fetchOne(kind, row.id);
    }

    const safety = setInterval(load, 60_000);
    return () => {
      clearInterval(safety);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, businessId, token]);

  // Online/offline + 1s tick for expiry countdowns; drop expired locally.
  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) load();
    };
    setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    const tick = setInterval(() => {
      setNow(Date.now());
      setItems((prev) =>
        prev.filter((i) => new Date(i.expiresAt).getTime() > Date.now()),
      );
    }, 1000);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      clearInterval(tick);
    };
  }, [load]);

  // Keep the counter screen awake (best-effort; re-request when visible).
  const requestWakeLock = useCallback(async () => {
    try {
      await navigator.wakeLock?.request("screen");
    } catch {
      // Unsupported or needs a user gesture — the button below retries.
    }
  }, []);
  useEffect(() => {
    requestWakeLock();
    const onVisible = () => {
      if (document.visibilityState === "visible") requestWakeLock();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [requestWakeLock]);

  async function enableSoundAndWake() {
    try {
      audioRef.current ??= new AudioContext();
      await audioRef.current.resume();
      setSoundOn(true);
      beep();
    } catch {
      setError("Sound could not be enabled on this device.");
    }
    requestWakeLock();
  }

  async function decide(item: QueueItem, approve: boolean) {
    setBusy((prev) => new Set(prev).add(item.id));
    const fn =
      item.kind === "stamp"
        ? approve
          ? "approve_stamp"
          : "reject_stamp"
        : approve
          ? "approve_redemption"
          : "reject_redemption";
    const arg = item.kind === "stamp" ? "p_request_id" : "p_redemption_id";
    const { data, error: rpcError } = await supabase.rpc(fn, { [arg]: item.id });
    setBusy((prev) => {
      const next = new Set(prev);
      next.delete(item.id);
      return next;
    });
    if (rpcError) {
      if (isAuthError(rpcError)) {
        setSessionExpired(true);
        setError(null);
      } else {
        setError(rpcError.message);
        load();
      }
      return;
    }
    knownRef.current.delete(item.id);
    setItems((prev) => prev.filter((i) => i.id !== item.id));
    // approve_* return 'expired' instead of raising so the expiry commits.
    setError(
      data === "expired"
        ? "That request had already expired — ask the customer to request again."
        : null,
    );
  }

  const clockExpired = sessionExpiresAt * 1000 <= now;
  const showSessionExpired = sessionExpired || clockExpired;
  const sessionLeftHrs = Math.max(
    0,
    Math.round((sessionExpiresAt * 1000 - now) / 3_600_000),
  );

  return (
    <main className="mx-auto min-h-screen w-full max-w-xl px-4 py-6">
      <header className="mb-4 flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold tracking-widest text-amber-700 uppercase">
            GQR Counter
          </p>
          <h1 className="text-2xl font-bold tracking-tight">{businessName}</h1>
          <p className="text-sm text-neutral-500">
            Session ends in ~{sessionLeftHrs}h ·{" "}
            {connected && online ? "Live" : "Reconnecting…"}
          </p>
        </div>
        <form action={counterLogout}>
          <button
            type="submit"
            className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium"
          >
            Log out
          </button>
        </form>
      </header>

      {(!online || !connected) && (
        <div className="mb-4 rounded-lg bg-red-600 px-4 py-3 text-center font-semibold text-white">
          {!online
            ? "No internet — requests will appear when connection returns. Do not approve from memory."
            : "Live connection lost — reconnecting. Queue refreshes automatically."}
        </div>
      )}
      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {showSessionExpired && (
        <div className="mb-4 rounded-2xl border border-red-300 bg-red-50 px-4 py-5 text-center">
          <p className="text-lg font-bold text-red-800">
            Counter session expired
          </p>
          <p className="mt-1 text-sm text-red-700">
            This device can no longer approve requests (session timed out or
            the PIN was changed/disabled). Log in again with the counter PIN.
          </p>
          <form action={counterLogout} className="mt-4">
            <button
              type="submit"
              className="rounded-xl bg-red-700 px-5 py-3 font-semibold text-white"
            >
              Log out and log in again
            </button>
          </form>
        </div>
      )}
      {loadFailed && !showSessionExpired && (
        <button
          type="button"
          onClick={() => load()}
          className="mb-4 w-full rounded-xl border-2 border-neutral-900 bg-white px-4 py-3 font-semibold"
        >
          Retry loading queue
        </button>
      )}

      {!soundOn && (
        <button
          type="button"
          onClick={enableSoundAndWake}
          className="mb-4 w-full rounded-xl bg-amber-600 px-4 py-3 font-semibold text-white"
        >
          Tap to enable sound alerts + keep screen awake
        </button>
      )}

      {!loaded ? (
        <p className="py-16 text-center text-neutral-500">Loading queue…</p>
      ) : loadFailed && items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-red-300 bg-white px-4 py-16 text-center">
          <p className="text-lg font-semibold">Queue could not load</p>
          <p className="mt-1 text-sm text-neutral-500">
            {showSessionExpired
              ? "Log in again above to see pending requests."
              : "Use the retry button above. Do not approve requests from memory meanwhile."}
          </p>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-neutral-300 bg-white px-4 py-16 text-center">
          <p className="text-lg font-semibold">No pending requests</p>
          <p className="mt-1 text-sm text-neutral-500">
            New stamp and reward requests appear here automatically
            {soundOn
              ? " with a sound alert."
              : ". Sound alerts are off — tap the button above to enable them."}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => {
            const secondsLeft = Math.max(
              0,
              Math.round((new Date(item.expiresAt).getTime() - now) / 1000),
            );
            const mmss = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;
            const isBusy = busy.has(item.id);
            return (
              <li
                key={item.id}
                className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-lg leading-tight font-bold">
                      {item.customerName}
                      <span className="ml-2 text-sm font-medium text-neutral-500">
                        ····{item.phoneLast4}
                      </span>
                    </p>
                    <p className="mt-1 text-sm text-neutral-600">
                      {item.kind === "stamp" ? (
                        "Stamp request"
                      ) : (
                        <>
                          Redeem: <strong>{item.rewardName ?? "Reward"}</strong>
                          {item.stampsCost ? ` (${item.stampsCost} stamps)` : ""}
                        </>
                      )}{" "}
                      ·{" "}
                      {new Date(item.requestedAt).toLocaleTimeString("en-IN", {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-sm font-bold tabular-nums ${
                      secondsLeft < 60
                        ? "bg-red-100 text-red-700"
                        : "bg-neutral-100 text-neutral-700"
                    }`}
                  >
                    {mmss}
                  </span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => decide(item, false)}
                    className="rounded-xl border-2 border-red-200 bg-white px-4 py-4 text-lg font-bold text-red-700 disabled:opacity-50"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => decide(item, true)}
                    className="rounded-xl bg-emerald-600 px-4 py-4 text-lg font-bold text-white disabled:opacity-50"
                  >
                    {isBusy ? "Working…" : "Approve"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
