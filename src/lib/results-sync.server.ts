import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { callsUsedToday, DAILY_API_CALL_BUDGET } from "./api-budget";
import { playerKey } from "./fixture-sync";
import { parse180s, parseFixtureResult } from "./results-sync";
import { providerErrorFromResponse, sharedProviderLimiter } from "./provider-rate-limit";

const BASE = "https://api.datasportsapi.com/v2";

/**
 * A match cannot realistically be finished sooner than this after it
 * started (shortest legs matches run ~20 minutes). Checking sooner
 * just burns a day-feed call to learn the match is still in play.
 */
export const MIN_MATCH_MINUTES_BEFORE_GRADING = 20;

export async function syncDartsResults(db: SupabaseClient<Database>) {
  const key = process.env["DARTS_API_KEY"];
  if (!key) throw new Error("DataSportsAPI is not connected.");
  let remaining: number | null = null;
  const get = async (path: string) => {
    // Paced like every other provider call (at most 6/minute — the
    // provider's Free trial allows 10/minute separately from the
    // daily quota; a burst is a 429 even with daily calls left).
    await sharedProviderLimiter.waitForSlot();
    const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(15000) });
    const rl = r.headers.get("RateLimit-Remaining") ?? r.headers.get("X-RateLimit-Remaining");
    if (rl && /^\d+$/.test(rl)) remaining = Number(rl);
    if (!r.ok) {
      // Classify the failure (429 burst vs 402 dead trial) from the
      // body, but never surface the body itself.
      const bodyText = await r.text().catch(() => "");
      const err = providerErrorFromResponse(r.status, r.headers, bodyText.slice(0, 2000));
      console.error("DataSportsAPI provider error", JSON.stringify({ status: err.status, kind: err.kind, retryAfterSeconds: err.retryAfterSeconds, path, rateLimitRemaining: remaining }));
      throw err;
    }
    return r.json() as Promise<unknown>;
  };

  const { data: pending, error } = await db.from("matches")
    .select("id, player_a, player_b, starts_at, external_event_id")
    .lte("starts_at", new Date().toISOString()).neq("status", "finished").eq("archived", false).limit(40);
  if (error) throw new Error("Could not read fixtures");

  // Only matches old enough to plausibly be finished are worth a
  // provider call. A run with nothing gradeable makes ZERO calls —
  // before this change every 30-minute run fetched the day feed for
  // every started-but-unfinished match, including ones that had
  // only just thrown off.
  const gradeable = (pending ?? []).filter(
    (m) => new Date(m.starts_at).getTime() <= Date.now() - MIN_MATCH_MINUTES_BEFORE_GRADING * 60 * 1000,
  );
  // Daily budget guard: grading is the most important job, so it may
  // use the budget right up to the 90-call cap — but not past it.
  let budgetOk = true;
  if (gradeable.length) {
    const used = await callsUsedToday(db);
    budgetOk = used < DAILY_API_CALL_BUDGET;
  }
  const toCheck = budgetOk ? gradeable : [];

  const { count: priorRuns } = await db.from("results_sync_runs").select("id", { count: "exact", head: true }).not("raw_stats_sample", "is", null);
  let sample: unknown = null;
  const dayCache = new Map<string, unknown[]>();
  let graded = 0;
  const errors: string[] = [];

  let calls = 0;
  const dayFeed = async (day: string) => {
    if (!dayCache.has(day)) {
      calls++;
      const res = await get(`/fixtures?sport=darts&date=${day}`) as { data?: unknown[] };
      dayCache.set(day, Array.isArray(res?.data) ? res.data : []);
    }
    return dayCache.get(day)!;
  };

  // One bulk call per match day; statistics only for newly finished matches.
  for (const m of toCheck) {
    try {
      const linked = m.external_event_id?.startsWith("datasportsapi:") ? m.external_event_id.slice(14) : null;
      const a = playerKey(m.player_a), b = playerKey(m.player_b);
      let hit: { id: string; swapped: boolean; raw: unknown } | null = null;
      for (const f of await dayFeed(m.starts_at.slice(0, 10))) {
        const o = f as { id?: number; home?: { name?: string }; away?: { name?: string } };
        const h = playerKey(o.home?.name ?? ""), w = playerKey(o.away?.name ?? "");
        if ((linked && String(o.id) === linked) || (h === a && w === b)) { hit = { id: String(o.id), swapped: false, raw: f }; break; }
        if (h === b && w === a) { hit = { id: String(o.id), swapped: true, raw: f }; break; }
      }
      if (!hit) continue;
      const result = parseFixtureResult(hit.raw);
      if (!result.finished || result.home === null || result.away === null || result.home === result.away) continue;
      let t180: number | null = null;
      try {
        calls++;
        const stats = await get(`/fixtures/${hit.id}/statistics`);
        if (!sample) { sample = stats; if (!priorRuns) console.log("DataSportsAPI statistics sample", JSON.stringify(stats).slice(0, 4000)); }
        t180 = parse180s(stats);
      } catch (e) { if (/HTTP 429|free_trial_ended/.test(String(e))) throw e; }
      const [sa, sb] = hit.swapped ? [result.away, result.home] : [result.home, result.away];
      const { error: upErr } = await db.from("matches").update({
        score_a: sa, score_b: sb, status: "finished", ...(t180 !== null ? { total_180s: t180 } : {}),
        external_event_id: m.external_event_id ?? `datasportsapi:${hit.id}`,
      }).eq("id", m.id).neq("status", "finished");
      if (upErr) throw upErr;
      graded++;
    } catch (e) { errors.push(e instanceof Error ? e.message : "error"); if (/HTTP 429|free_trial_ended/.test(String(e))) break; }
  }
  const summary = { checked: pending?.length ?? 0, graded, rate_limit_remaining: remaining, message: !budgetOk ? "Daily provider budget reached; will retry tomorrow." : errors.length ? `${errors.length} lookups failed (${errors[0]})` : null };
  await db.from("api_usage_log").insert({ job: "results", calls, rate_limit_remaining: remaining, mode: errors.length ? "failed" : null });
  await db.from("results_sync_runs").insert({ ...summary, raw_stats_sample: (sample ?? null) as never });
  return summary;
}
