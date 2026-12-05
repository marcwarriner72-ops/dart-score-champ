import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { z } from "zod";
import { callsUsedToday, DAILY_API_CALL_BUDGET, utcTodayStart } from "./api-budget";
import { fixtureKey, fixturePageSchema, mapFixture, selectFixtureDates, staggerSessionStarts, type SyncFixture } from "./fixture-sync";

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
 * Pull fixtures from DataSportAPI, on a budget. The Free plan is
 * 100 calls a day, and fetching all 30 lookahead days on every
 * 6-hourly run costs ~120/day on its own — that is what hit the 429
 * on 5 Dec 2026. So a run fetches only the dates it needs:
 * - routine: the next 7 days, once a day; later runs the same day
 *   fetch today + tomorrow only (2 calls) to catch postponements
 *   for imminent matches;
 * - sweep: all 30 days, only when the database has no upcoming match
 *   at all in days 8–30 (a new draw has been announced) and no sweep
 *   has run in the last 48 hours — see selectFixtureDates;
 * - an admin pressing "Sync Fixtures Now" forces the full routine
 *   (or sweep, if one is due) — `{ force: true }`.
 * Every run also stops before calling the provider once the daily
 * budget (90 calls, shared across all three sync jobs) is reached,
 * and logs its calls to api_usage_log so the other jobs can see them.
 * The daily ICS sync is unaffected: it never calls DataSportAPI.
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
  const [upcoming, usageToday, lastSweep] = await Promise.all([
    db.from("matches").select("starts_at").eq("archived", false).neq("status", "finished")
      .gte("starts_at", now.toISOString()).lt("starts_at", farEnd).limit(500),
    db.from("api_usage_log").select("calls, mode").eq("job", "fixtures")
      .gte("logged_at", utcTodayStart(now)).limit(20),
    db.from("api_usage_log").select("logged_at").eq("job", "fixtures").eq("mode", "sweep")
      .gte("logged_at", new Date(now.getTime() - 48 * 3600 * 1000).toISOString())
      .order("logged_at", { ascending: false }).limit(1),
  ]);
  const datesWithMatches = [...new Set((upcoming.data ?? []).map((m) => m.starts_at.slice(0, 10)))];
  const lastSweepAt = lastSweep.data?.[0]?.logged_at ? new Date(lastSweep.data[0].logged_at) : null;
  const { dates, mode } = selectFixtureDates(now, datesWithMatches, lastSweepAt);
  const routineRanToday = (usageToday.data ?? []).some(
    (r) => r.calls > 0 && (r.mode === "routine" || r.mode === "sweep" || r.mode === "manual"),
  );
  let fetchDates = dates;
  if (mode === "routine" && routineRanToday && !opts.force) fetchDates = dates.slice(0, 2);

  // Daily budget guard: stop before spending a call we do not have.
  const used = await callsUsedToday(db, now);
  if (used >= DAILY_API_CALL_BUDGET) {
    return { added: 0, updated: 0, unchanged: 0, skipped: 0, ignored: 0, checked: 0, days: 0, mode, calls: 0, message: "Daily provider budget reached; try again tomorrow." };
  }

  let calls = 0;
  let remaining: number | null = null;
  let batches: unknown[][] | null = null;
  let fetchedOk = false;
  try {
    batches = await Promise.all(fetchDates.map(async (date) => {
      const raw: unknown[] = [];
      for (let page = 0; page < 100; page++) {
        const url = new URL("https://api.datasportsapi.com/v2/fixtures");
        url.searchParams.set("sport", "darts");
        url.searchParams.set("date", date);
        url.searchParams.set("page", String(page));
        const response = await fetch(url, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "User-Agent": "DartsPredictorLeague/1.0" }, redirect: "manual", signal: AbortSignal.timeout(15000) });
        calls++;
        const rl = response.headers.get("RateLimit-Remaining") ?? response.headers.get("X-RateLimit-Remaining");
        if (rl && /^\d+$/.test(rl)) remaining = Number(rl);
        if (!response.ok) {
          // Never expose provider response bodies: they can echo credentials.
          const reason = response.status === 401 ? "Check your saved API key." : response.status === 429 ? "Your provider request limit was reached; try again later." : "The provider could not supply fixtures; try again later.";
          throw new Error(`DataSportsAPI returned HTTP ${response.status}. ${reason} No fixtures were changed.`);
        }
        const parsed = fixturePageSchema.safeParse(await response.json());
        if (!parsed.success || parsed.data.meta.complete === false) throw new Error("DataSportsAPI returned incomplete fixture data. No fixtures were changed.");
        raw.push(...parsed.data.data);
        if (!parsed.data.meta.hasNextPage) return raw;
      }
      throw new Error("DataSportsAPI exceeded its documented pagination limit. No fixtures were changed.");
    }));
    fetchedOk = true;
  } finally {
    // Logged even when the fetch throws (e.g. 429), so the live and
    // results jobs see the calls that were actually spent today. A
    // failed run logs mode "failed", so the next run retries the full
    // routine/sweep instead of assuming it already ran.
    await db.from("api_usage_log").insert({ job: "fixtures", calls, rate_limit_remaining: remaining, mode: opts.force ? "manual" : fetchedOk ? mode : "failed" });
  }
  const fixtures = new Map<string, SyncFixture>();
  let ignored = 0;
  for (const raw of (batches ?? []).flat()) {
    const mapped = mapFixture(raw, roster, tournaments, now);
    if (!mapped) { ignored++; continue; }
    fixtures.set(fixtureKey(mapped), mapped);
  }
  // The provider only publishes the session start, so without this every
  // match in a session would share one start time (e.g. all Worlds
  // Round of 128 matches stamped Fri 11 Dec 19:00) and lock together.
  // Staggering happens after dedupe, in provider order (order of play);
  // admin-corrected times are protected by starts_at_manual in the RPC.
  const staggered = staggerSessionStarts([...fixtures.values()]);
  const { data, error } = await db.rpc("sync_darts_fixtures", { p_fixtures: staggered.map((f) => ({ ...f })) });
  if (error) throw new Error("Could not save fixture updates. The fixture transaction was rolled back.");
  return { ...resultSchema.parse(data), ignored, checked: (batches ?? []).flat().length, days: fetchDates.length, mode, calls };
}