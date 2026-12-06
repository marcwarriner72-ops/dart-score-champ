import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { callsUsedToday, LIVE_POLL_BUDGET_LIMIT, withinBudget } from "./api-budget";
import { playerKey } from "./fixture-sync";
import { parse180s } from "./results-sync";
import { isInLiveWindow, LIVE_POLL_MIN_GAP_MINUTES, LIVE_WINDOW_HOURS, parseLiveFixture, shouldPoll, throttleMode } from "./live-sync";
import { providerErrorFromResponse, sharedProviderLimiter } from "./provider-rate-limit";

const BASE = "https://api.datasportsapi.com/v2";

/**
 * Live in-play scores for the leaderboard's LIVE badge and provisional
 * points. Grading does NOT depend on this — the results sync grades
 * finished matches — so live polling is the first thing to give up
 * when the daily provider budget runs low.
 *
 * Budget rules: the 3-minute cron still fires, but a run makes ZERO
 * provider calls unless (a) a match started within the last 4 hours
 * and is not finished yet, (b) at least 15 minutes have passed since
 * the last live poll, and (c) the day's calls are still under the
 * live limit (80 of the 90-call daily budget — the last calls stay
 * for grading). Before this change the cron polled every 3 minutes
 * for as long as any started-but-unfinished match existed, including
 * stale ones from days ago.
 */
export async function syncLiveDarts(db: SupabaseClient<Database>) {
  const nowIso = new Date().toISOString();
  const windowStart = new Date(Date.now() - LIVE_WINDOW_HOURS * 3600 * 1000).toISOString();
  const { data: active, error } = await db.from("matches")
    .select("id, player_a, player_b, starts_at, external_event_id, status")
    .lte("starts_at", nowIso).gte("starts_at", windowStart).neq("status", "finished").eq("archived", false).limit(60);
  if (error) throw new Error("Could not read fixtures");
  // Belt and braces: the query already limits starts_at to the live
  // window, but a stale row must never keep polling alive on its own.
  const inWindow = (active ?? []).filter((m) => isInLiveWindow(m.starts_at));
  if (!inWindow.length) return { skipped: "no active matches", calls: 0 };

  const today = nowIso.slice(0, 10);
  const { data: logs } = await db.from("api_usage_log").select("logged_at, rate_limit_remaining, job, calls")
    .gte("logged_at", `${today}T00:00:00Z`).order("logged_at", { ascending: false }).limit(50);
  const lastKnown = logs?.find((l) => l.rate_limit_remaining !== null)?.rate_limit_remaining ?? null;
  const mode = throttleMode(lastKnown);
  const lastLive = logs?.find((l) => l.job === "live" && l.calls > 0);
  const mins = lastLive ? (Date.now() - new Date(lastLive.logged_at).getTime()) / 60000 : null;
  if (mins !== null && mins < LIVE_POLL_MIN_GAP_MINUTES) return { skipped: "polled recently", calls: 0, rate_limit_remaining: lastKnown };
  if (!shouldPoll(mode, mins)) return { skipped: `throttled (${mode})`, calls: 0, rate_limit_remaining: lastKnown };

  // Daily budget guard: live scores give way to grading.
  const used = await callsUsedToday(db);
  if (!withinBudget(used, 1, LIVE_POLL_BUDGET_LIMIT)) return { skipped: "daily budget reached", calls: 0, rate_limit_remaining: lastKnown };

  const key = process.env["DARTS_API_KEY"];
  if (!key) throw new Error("DataSportsAPI is not connected.");
  let remaining: number | null = lastKnown, calls = 0;
  const get = async (path: string) => {
    // Paced like every other provider call (at most 6/minute — the
    // provider's Free trial allows 10/minute separately from the
    // daily quota). `calls` is reserved before sending, as before.
    await sharedProviderLimiter.waitForSlot();
    calls++;
    const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(15000) });
    const rl = r.headers.get("RateLimit-Remaining") ?? r.headers.get("X-RateLimit-Remaining");
    if (rl && /^\d+$/.test(rl)) remaining = Number(rl);
    if (!r.ok) {
      const bodyText = await r.text().catch(() => "");
      const err = providerErrorFromResponse(r.status, r.headers, bodyText.slice(0, 2000));
      console.error("DataSportsAPI provider error", JSON.stringify({ status: err.status, kind: err.kind, retryAfterSeconds: err.retryAfterSeconds, path, rateLimitRemaining: remaining }));
      throw err;
    }
    return r.json() as Promise<unknown>;
  };

  let live = 0, finished = 0, providerFailed = false;
  try {
    const res = await get(`/fixtures?sport=darts&date=${today}`) as { data?: unknown[] };
    const feed = Array.isArray(res?.data) ? res.data : [];
    for (const m of inWindow) {
      const a = playerKey(m.player_a), b = playerKey(m.player_b);
      const linked = m.external_event_id?.startsWith("datasportsapi:") ? m.external_event_id.slice(14) : null;
      let hit: { id: string; swapped: boolean; raw: unknown } | null = null;
      for (const f of feed) {
        const o = f as { id?: number; home?: { name?: string }; away?: { name?: string } };
        const h = playerKey(o.home?.name ?? ""), w = playerKey(o.away?.name ?? "");
        if ((linked && String(o.id) === linked) || (h === a && w === b)) { hit = { id: String(o.id), swapped: false, raw: f }; break; }
        if (h === b && w === a) { hit = { id: String(o.id), swapped: true, raw: f }; break; }
      }
      if (!hit) continue;
      const s = parseLiveFixture(hit.raw);
      if (s.home === null || s.away === null) continue;
      const [sa, sb] = hit.swapped ? [s.away, s.home] : [s.home, s.away];
      const ext = m.external_event_id ?? `datasportsapi:${hit.id}`;
      if (s.state === "live") {
        await db.from("matches").update({ status: "live", live_a: sa, live_b: sb, external_event_id: ext }).eq("id", m.id).neq("status", "finished");
        live++;
      } else if (s.state === "finished" && sa !== sb) {
        // Final 180s only fetched once on completion.
        let t180: number | null = null;
        try { t180 = parse180s(await get(`/fixtures/${hit.id}/statistics`)); } catch { /* keep score, 180s left for results job/admin */ }
        await db.from("matches").update({ status: "finished", score_a: sa, score_b: sb, live_a: sa, live_b: sb, external_event_id: ext, ...(t180 !== null ? { total_180s: t180 } : {}) })
          .eq("id", m.id).neq("status", "finished");
        finished++;
      }
    }
  } catch (e) {
    providerFailed = true;
    throw e;
  } finally {
    await db.from("api_usage_log").insert({ job: "live", calls, rate_limit_remaining: remaining, mode: providerFailed ? "failed" : mode });
  }
  return { calls, live, finished, mode, rate_limit_remaining: remaining };
}
