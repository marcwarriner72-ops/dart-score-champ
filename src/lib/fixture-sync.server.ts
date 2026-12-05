import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { z } from "zod";
import { fixtureDates, fixtureKey, fixturePageSchema, mapFixture, staggerSessionStarts, type SyncFixture } from "./fixture-sync";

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

export async function syncDartsFixtures(db: SupabaseClient<Database>, now = new Date()) {
  const key = process.env['DARTS_API_KEY'];
  if (!key) throw new Error("DataSportsAPI is not connected. Save DARTS_API_KEY securely first.");
  const [players, matches] = await Promise.all([
    db.from("pdc_players").select("name"),
    db.from("matches").select("tournament"),
  ]);
  if (players.error || matches.error) throw new Error("Could not read existing fixture names. No fixtures were changed.");
  const roster = (players.data ?? []).map((p) => p.name);
  const tournaments = [...new Set((matches.data ?? []).flatMap((m) => m.tournament ? [m.tournament] : []))];
  const batches = await Promise.all(fixtureDates(now).map(async (date) => {
    const raw: unknown[] = [];
    for (let page = 0; page < 100; page++) {
      const url = new URL("https://api.datasportsapi.com/v2/fixtures");
      url.searchParams.set("sport", "darts");
      url.searchParams.set("date", date);
      url.searchParams.set("page", String(page));
      const response = await fetch(url, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "User-Agent": "DartsPredictorLeague/1.0" }, redirect: "manual", signal: AbortSignal.timeout(15000) });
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
  const fixtures = new Map<string, SyncFixture>();
  let ignored = 0;
  for (const raw of batches.flat()) {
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
  return { ...resultSchema.parse(data), ignored, checked: batches.flat().length, days: fixtureDates(now).length };
}