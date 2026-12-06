import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { z } from "zod";
import { callsUsedToday, DAILY_API_CALL_BUDGET, utcTodayStart } from "./api-budget";
import { fixtureKey, fixturePageSchema, mapFixture, resumeSweepDates, selectFixtureDates, staggerSessionStarts, type SyncFixture } from "./fixture-sync";
import {
  ProviderApiError,
  TRIAL_ENDED_MODE,
  failureMode,
  isTrialEndedMode,
  providerErrorFromResponse,
  sharedProviderLimiter,
  type ProviderErrorKind,
} from "./provider-rate-limit";

const resultSchema = z.object({ added: z.number(), updated: z.number(), unchanged: z.number(), skipped: z.number() });

const manualFixtureSchema = z.object({
  player_a: z.string().trim().min(1).max(200),
  player_b: z.string().trim().min(1).max(200),
  tournament: z.string().trim().max(200).nullable(),
  round: z.string().trim().max(200).nullable().optional(),
  starts_at: z.string().datetime({ offset: true }),
  format: z.enum(["legs", "sets"]),
  country: z.string().length(2).nullable().optional(),
  session: z.string().trim().max(100).nullable().optional(),
  match_label: z.string().trim().max(200).nullable().optional(),
  external_event_id: z.string().max(200).nullable().optional(),
});

/**
 * Upsert fixtures supplied by an admin (CSV upload, Add a Match) through
 * the SAME matching as the provider sync — external_event_id first, else
 * UTC date + normalised player pair — so re-uploading a CSV or adding a
 * match the sync already added updates the existing row instead of
 * creating a duplicate. Manual rows are marked starts_at_manual so the
 * provider sync can never overwrite their start time afterwards.
 * Finished/scored/archived rows are still skipped by the RPC, exactly as
 * for provider fixtures, so a re-upload can never clobber a result.
 */
export async function upsertManualFixtures(db: SupabaseClient<Database>, input: unknown[]) {
  const fixtures = input.map((row) => {
    const parsed = manualFixtureSchema.safeParse(row);
    if (!parsed.success) throw new Error("A manual fixture was missing players or a start date. No fixtures were changed.");
    const f = parsed.data;
    return {
      player_a: f.player_a, player_b: f.player_b, tournament: f.tournament,
      round: f.round ?? null, starts_at: f.starts_at, format: f.format,
      country: f.country ?? null, session: f.session ?? null,
      match_label: f.match_label ?? null,
      external_event_id: f.external_event_id ?? null,
      starts_at_manual: true,
    };
  });
  const { data, error } = await db.rpc("sync_darts_fixtures", { p_fixtures: fixtures });
  if (error) throw new Error("Could not save fixture updates. The fixture transaction was rolled back.");
  return resultSchema.parse(data);
}

/**
 * Pull fixtures from DataSportAPI, on a budget — and now paced.
 *
 * Two limits, not one. The Free plan is 100 calls a day, and fetching
 * all 30 lookahead days on every 6-hourly run costs ~120/day on its
 * own — that is what hit the 429 on 5 Dec 2026. The second limit is
 * per-minute: the provider's Free trial allows 10 requests/minute,
 * separately from the daily quota, and the old code fired a 30-day
 * sweep as 30 requests at once via Promise.all — that is what hit
 * the 429 again on 6 Dec 2026 with 480 daily calls still remaining.
 * So a run now fetches its dates ONE AT A TIME, at least 10 seconds
 * apart (at most 6/minute, via the shared limiter in
 * provider-rate-limit.ts): a 30-date sweep takes ~5 minutes instead
 * of a few seconds, which is fine for a 6-hourly job, and every
 * provider call in the results and live jobs is paced the same way.
 *
 * Dates are also upserted as they are fetched, not all at the end:
 * if a run dies halfway through a sweep, the dates it already
 * imported stay imported, and the next sweep resumes from where it
 * stopped instead of re-firing the whole burst. A failed sweep
 * counts as a sweep attempt for the 48-hour gap, so a failing sweep
 * cannot be re-fired every 6 hours.
 *
 * A run fetches only the dates it needs:
 * - routine: the next 7 days, once a day; later runs the same day
 *   fetch today + tomorrow only (2 calls) to catch postponements
 *   for imminent matches;
 * - sweep: all 30 days, only when the database has no upcoming match
 *   at all in days 8–30 (a new draw has been announced) and no sweep
 *   has been attempted in the last 48 hours — see selectFixtureDates;
 * - an admin pressing "Sync Fixtures Now" forces the full routine
 *   (or sweep, if one is due) — `{ force: true }` — and a forced
 *   sweep restarts from day one instead of resuming.
 * Every run also stops before calling the provider once the daily
 * budget (90 calls, shared across all three sync jobs) is reached,
 * re-checked before each date, and logs its calls to api_usage_log
 * so the other jobs can see them. The count is reserved BEFORE each
 * request is sent, and every request has finished by the time the
 * log row is written — the old code counted only after a fetch
 * returned, and Promise.all aborted on the first failure while other
 * requests were still in flight, so the log undercounted by 3 calls
 * on every failed burst. A failed run is logged as "sweep-failed" /
 * "routine-failed" / "manual-failed", never as a success.
 * The daily ICS sync is unaffected: it never calls DataSportAPI.
 *
 * A 402 free_trial_ended is NOT a rate limit and is not retried:
 * the run stops, logs mode "trial-ended", and the next run refuses
 * to spend calls on the dead key until the provider account plan
 * is checked. Pacing cannot fix an expired trial.
 */
export async function syncDartsFixtures(db: SupabaseClient<Database>, now = new Date(), opts: { force?: boolean } = {}) {
  const key = process.env['DARTS_API_KEY'];
  if (!key) throw new Error("DataSportsAPI is not connected. Save DARTS_API_KEY securely first.");
  const [players, matches] = await Promise.all([
    db.from("pdc_players").select("name"),
    db.from("matches").select("tournament"),
  ]);
  if (players.error || matches.error) throw new Error("Could not read existing fixture names. No fixtures were changed.");
  const roster = (players.data ?? []).map((p) => p.name);
  const tournaments = [...new Set((matches.data ?? []).flatMap((m) => m.tournament ? [m.tournament] : []))];

  // Which dates need fetching? Database reads only — no provider calls.
  const farEnd = new Date(now.getTime() + 30 * 86400000).toISOString();
  const [upcoming, usageToday, lastSweep, lastFailedSweep, latestRun] = await Promise.all([
    db.from("matches").select("starts_at").eq("archived", false).neq("status", "finished")
      .gte("starts_at", now.toISOString()).lt("starts_at", farEnd).limit(500),
    db.from("api_usage_log").select("calls, mode").eq("job", "fixtures")
      .gte("logged_at", utcTodayStart(now)).limit(20),
    // Last sweep ATTEMPT, success or failure: a failed sweep starts
    // the same 48-hour gap, or every run would re-fire the burst.
    db.from("api_usage_log").select("logged_at").eq("job", "fixtures").in("mode", ["sweep", "sweep-failed"])
      .gte("logged_at", new Date(now.getTime() - 48 * 3600 * 1000).toISOString())
      .order("logged_at", { ascending: false }).limit(1),
    // Where a failed sweep stopped, so the next one can resume.
    db.from("api_usage_log").select("logged_at, calls").eq("job", "fixtures").eq("mode", "sweep-failed")
      .gte("logged_at", new Date(now.getTime() - 48 * 3600 * 1000).toISOString())
      .order("logged_at", { ascending: false }).limit(1),
    db.from("api_usage_log").select("mode").eq("job", "fixtures")
      .order("logged_at", { ascending: false }).limit(1),
  ]);
  const datesWithMatches = [...new Set((upcoming.data ?? []).map((m) => m.starts_at.slice(0, 10)))];
  const lastSweepAt = lastSweep.data?.[0]?.logged_at ? new Date(lastSweep.data[0].logged_at) : null;
  let { dates, mode } = selectFixtureDates(now, datesWithMatches, lastSweepAt);
  const routineRanToday = (usageToday.data ?? []).some(
    (r) => r.calls > 0 && (r.mode === "routine" || r.mode === "sweep" || r.mode === "manual"),
  );
  let fetchDates = dates;
  if (mode === "routine" && routineRanToday && !opts.force) fetchDates = dates.slice(0, 2);

  // A dead trial is not a rate limit: do not spend calls retrying it.
  if (isTrialEndedMode(latestRun.data?.[0]?.mode ?? null)) {
    return { added: 0, updated: 0, unchanged: 0, skipped: 0, ignored: 0, checked: 0, days: 0, mode, calls: 0, resumedFrom: 0, message: "DataSportAPI free trial has ended (402 free_trial_ended). Check the DataSportAPI account plan — pacing cannot fix this." };
  }

  // Resume a failed sweep from where it stopped (one provider call
  // per date, fetched in order, so its logged call count is the
  // number of dates it already imported). A forced run restarts.
  let resumedFrom = 0;
  if (mode === "sweep" && !opts.force && lastFailedSweep.data?.[0]) {
    const completed = lastFailedSweep.data[0].calls ?? 0;
    fetchDates = resumeSweepDates(dates, completed);
    resumedFrom = dates.length - fetchDates.length;
    if (fetchDates.length === 0) {
      // The failed attempt had covered every date; fall back to the
      // routine window rather than reporting a sweep that fetched
      // nothing.
      mode = "routine";
      fetchDates = dates.slice(0, 7);
      resumedFrom = 0;
    }
  }

  // Daily budget guard: stop before spending a call we do not have.
  // Re-checked before each date below, using the calls reserved so
  // far in this run (the log only has finished runs in it).
  const used = await callsUsedToday(db, now);
  if (used >= DAILY_API_CALL_BUDGET) {
    return { added: 0, updated: 0, unchanged: 0, skipped: 0, ignored: 0, checked: 0, days: 0, mode, calls: 0, resumedFrom, message: "Daily provider budget reached; try again tomorrow." };
  }

  let calls = 0;
  let remaining: number | null = null;
  let fetchedOk = false;
  let failureKind: ProviderErrorKind | null = null;
  let budgetHit = false;
  let ignored = 0;
  let checked = 0;
  const totals = { added: 0, updated: 0, unchanged: 0, skipped: 0 };
  try {
    // Sequential, paced, one date at a time — never Promise.all over
    // provider calls. Each date is upserted as soon as it is fetched,
    // so a run that fails halfway keeps the dates it already did.
    for (const date of fetchDates) {
      if (used + calls >= DAILY_API_CALL_BUDGET) { budgetHit = true; break; }
      const raw: unknown[] = [];
      let paginated = false;
      for (let page = 0; page < 100; page++) {
        await sharedProviderLimiter.waitForSlot();
        const url = new URL("https://api.datasportsapi.com/v2/fixtures");
        url.searchParams.set("sport", "darts");
        url.searchParams.set("date", date);
        url.searchParams.set("page", String(page));
        // Reserve the call BEFORE sending it, so the usage log
        // matches what the provider saw even if this request fails.
        calls++;
        const response = await fetch(url, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "User-Agent": "DartsPredictorLeague/1.0" }, redirect: "manual", signal: AbortSignal.timeout(15000) });
        const rl = response.headers.get("RateLimit-Remaining") ?? response.headers.get("X-RateLimit-Remaining");
        if (rl && /^\d+$/.test(rl)) remaining = Number(rl);
        if (!response.ok) {
          // Read the error body only to classify it (code +
          // Retry-After); never expose it — it can echo credentials.
          // Only the classification is logged, never the body.
          const bodyText = await response.text().catch(() => "");
          const err = providerErrorFromResponse(response.status, response.headers, bodyText.slice(0, 2000));
          failureKind = err.kind;
          console.error("DataSportsAPI provider error", JSON.stringify({
            status: err.status, kind: err.kind, retryAfterSeconds: err.retryAfterSeconds, date, page, calls, rateLimitRemaining: remaining,
          }));
          throw err;
        }
        const parsed = fixturePageSchema.safeParse(await response.json());
        if (!parsed.success || parsed.data.meta.complete === false) throw new Error("DataSportsAPI returned incomplete fixture data. No fixtures were changed.");
        raw.push(...parsed.data.data);
        if (!parsed.data.meta.hasNextPage) { paginated = true; break; }
      }
      if (!paginated) throw new Error("DataSportsAPI exceeded its documented pagination limit. No fixtures were changed.");
      const fixtures = new Map<string, SyncFixture>();
      for (const item of raw) {
        const mapped = mapFixture(item, roster, tournaments, now);
        if (!mapped) { ignored++; continue; }
        fixtures.set(fixtureKey(mapped), mapped);
      }
      checked += raw.length;
      // The provider only publishes the session start, so without this
      // every match in a session would share one start time (e.g. all
      // Worlds Round of 128 matches stamped Fri 11 Dec 19:00) and lock
      // together. Staggering happens after dedupe, in provider order
      // (order of play); admin-corrected times are protected by
      // starts_at_manual in the RPC. Per-date staggering is the same
      // as whole-run staggering: a session never spans two dates.
      const staggered = staggerSessionStarts([...fixtures.values()]);
      const { data, error } = await db.rpc("sync_darts_fixtures", { p_fixtures: staggered.map((f) => ({ ...f })) });
      if (error) throw new Error("Could not save fixture updates. The fixture transaction was rolled back.");
      const counted = resultSchema.parse(data);
      totals.added += counted.added;
      totals.updated += counted.updated;
      totals.unchanged += counted.unchanged;
      totals.skipped += counted.skipped;
    }
    fetchedOk = true;
  } catch (e) {
    if (e instanceof ProviderApiError) failureKind = e.kind;
    throw e;
  } finally {
    // Logged even when the fetch throws (e.g. 429), so the live and
    // results jobs see the calls that were actually spent today — and
    // because every request is sequential and reserved before sending,
    // the count is final by the time this runs. A failed run logs
    // "sweep-failed" / "routine-failed" / "manual-failed", never a
    // success mode; a dead trial logs "trial-ended" so the next run
    // refuses to retry it.
    const logMode = fetchedOk
      ? (opts.force ? "manual" : mode)
      : failureKind === "trial_ended"
        ? TRIAL_ENDED_MODE
        : failureMode(mode);
    await db.from("api_usage_log").insert({ job: "fixtures", calls, rate_limit_remaining: remaining, mode: logMode });
  }
  return {
    ...totals, ignored, checked,
    days: fetchDates.length, mode, calls, resumedFrom,
    message: budgetHit ? "Daily provider budget reached part-way through; imported dates are saved and the rest will follow tomorrow." : null,
  };
}
