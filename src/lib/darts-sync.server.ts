import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { z } from "zod";
import { FIXTURE_MATCH_WINDOW_DAYS, canonicalTournamentName, isSameFixture, playersMatch } from "./fixture-sync";

const FEED = "https://cswdarts.co.uk/darts-calendar.ics";

export interface IcsEvent {
  uid: string;
  summary: string;
  location: string | null;
  description: string | null;
  url: string | null;
  start: Date;
  end: Date | null;
  allDay: boolean;
}

const unescape = (s: string) =>
  s.replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\").trim();

function parseDate(raw: string): { date: Date; allDay: boolean } {
  const v = raw.trim();
  if (/^\d{8}$/.test(v)) {
    return { date: new Date(Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8))), allDay: true };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(v);
  if (!m) return { date: new Date(NaN), allDay: false };
  const n = m.slice(1).map(Number) as number[];
  return { date: new Date(Date.UTC(n[0]!, n[1]! - 1, n[2]!, n[3]!, n[4]!, n[5]!)), allDay: false };
}

export function parseIcs(text: string): IcsEvent[] {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const out: IcsEvent[] = [];
  let cur: Record<string, string> | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") cur = {};
    else if (line === "END:VEVENT" && cur) {
      if (cur["UID"] && cur["DTSTART"]) {
        const s = parseDate(cur["DTSTART"]);
        const e = cur["DTEND"] ? parseDate(cur["DTEND"]).date : null;
        if (!isNaN(s.date.getTime()))
          out.push({
            uid: cur["UID"],
            summary: unescape(cur["SUMMARY"] ?? ""),
            location: cur["LOCATION"] ? unescape(cur["LOCATION"]) : null,
            description: cur["DESCRIPTION"] ? unescape(cur["DESCRIPTION"]) : null,
            url: cur["URL"] ?? null,
            start: s.date,
            end: e && !isNaN(e.getTime()) ? e : null,
            allDay: s.allDay,
          });
      }
      cur = null;
    } else if (cur) {
      const i = line.indexOf(":");
      if (i > 0) cur[line.slice(0, i).split(";")[0] ?? ""] = line.slice(i + 1);
    }
  }
  return out;
}

/** "Grand Slam of Darts: Group stage, 7pm (Sky Sports)" -> tournament + round */
export function splitSummary(summary: string) {
  const noTv = summary.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const [tournament, rest] = noTv.split(/:\s*/, 2);
  const round = rest ? rest.replace(/,\s*\d{1,2}(:\d{2})?\s*(am|pm)\s*$/i, "").trim() : null;
  return { tournament: (tournament ?? "").trim(), round: round || null };
}

const SETS_EVENTS = ["world darts championship", "world championship", "world grand prix"];
export function formatFor(tournament: string, description: string | null): "legs" | "sets" {
  const m = /best of \d+ (legs|sets)/i.exec(description ?? "");
  if (m?.[1]) return m[1].toLowerCase() as "legs" | "sets";
  const t = tournament.toLowerCase();
  return SETS_EVENTS.some((s) => t.includes(s)) ? "sets" : "legs";
}

export function parseOrderOfPlay(description: string | null): [string, string][] {
  const m = /order of play:\s*(.+?)(?:\.\s+[A-Z]|\.?$)/i.exec(description ?? "");
  if (!m?.[1]) return [];
  return m[1]
    .split(";")
    .map((p) => p.trim().split(/\s+v\s+/))
    .filter((p): p is [string, string] => p.length === 2 && !!p[0] && !!p[1])
    .map(([a, b]) => [a.trim(), b.trim().replace(/\.$/, "")]);
}

const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");

function countryFor(location: string | null): string | null {
  const l = (location ?? "").toLowerCase();
  const map: [string, string][] = [
    ["london", "GB"], ["wolverhampton", "GB"], ["minehead", "GB"], ["blackpool", "GB"], ["leicester", "GB"],
    ["amsterdam", "NL"], ["bahrain", "BH"], ["riyadh", "SA"], ["saudi", "SA"], ["new york", "US"],
    ["wellington", "NZ"], ["auckland", "NZ"], ["sydney", "AU"], ["wollongong", "AU"], ["copenhagen", "DK"],
    ["frankfurt", "DE"], ["dublin", "IE"], ["glasgow", "GB"], ["cardiff", "GB"], ["belfast", "GB"],
  ];
  return map.find(([k]) => l.includes(k))?.[1] ?? null;
}

export async function runDailySync(db: SupabaseClient<Database>, now = new Date()) {
  const res = await fetch(FEED, { headers: { Accept: "text/calendar", "User-Agent": "DartsPredictorLeague/1.0" } });
  if (!res.ok) throw new Error(`Calendar feed unavailable (${res.status})`);
  const events = parseIcs(await res.text());

  // 1. Calendar upsert (future + today)
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const todayEnd = new Date(todayStart.getTime() + 86400000);
  const rows = events
    .filter((e) => (e.end ?? e.start) >= todayStart)
    .map((e) => ({
      uid: e.uid,
      summary: e.summary,
      tournament: splitSummary(e.summary).tournament,
      location: e.location,
      description: e.description,
      url: e.url,
      starts_at: e.start.toISOString(),
      ends_at: e.end?.toISOString() ?? null,
      all_day: e.allDay,
      updated_at: new Date().toISOString(),
    }));
  if (rows.length) {
    const { error } = await db.from("calendar_events").upsert(rows, { onConflict: "uid" });
    if (error) throw new Error(`Calendar upsert failed: ${error.message}`);
  }

  // 2. Today's fixtures
  const { data: roster } = await db.from("pdc_players").select("name");
  const rosterNames = (roster ?? []).map((p) => p.name);
  const byNorm = new Map(rosterNames.map((n) => [norm(n), n]));
  // Canonicalise spelling variants too ("Fred Krueger" -> the roster's
  // "Frederick Krueger", accents ignored), but only on an unambiguous
  // surname + first-name-prefix match.
  const fix = (n: string) => {
    const exact = byNorm.get(norm(n));
    if (exact) return exact;
    const candidates = rosterNames.filter((r) => playersMatch(r, n));
    return candidates.length === 1 ? candidates[0]! : n;
  };

  // Dedupe with the same windowed, variant-tolerant matching the
  // calendar import uses (isSameFixture: surname + first-name prefix,
  // accents normalised, same tournament, within 3 days). The old
  // exact-full-name, same-day check is what let a spelling variant
  // through as a duplicate fixture.
  const windowMs = FIXTURE_MATCH_WINDOW_DAYS * 86400000;
  const { data: existing } = await db
    .from("matches")
    .select("player_a, player_b, tournament, starts_at")
    .gte("starts_at", new Date(todayStart.getTime() - windowMs).toISOString())
    .lt("starts_at", new Date(todayEnd.getTime() + windowMs).toISOString());
  const known = [...(existing ?? [])];

  const inserts: Database["public"]["Tables"]["matches"]["Insert"][] = [];
  const sessions = events.filter((e) => !e.allDay && e.start >= todayStart && e.start < todayEnd);
  for (const s of sessions) {
    const { tournament, round } = splitSummary(s.summary);
    const pairs = parseOrderOfPlay(s.description);
    const londonHour = Number(
      new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/London" }).format(s.start),
    );
    const session = londonHour < 17 ? "Afternoon" : "Evening";
    pairs.forEach(([a, b], i) => {
      const pa = fix(a), pb = fix(b);
      const startsAt = new Date(s.start.getTime() + i * 25 * 60000);
      const candidate = {
        player_a: pa,
        player_b: pb,
        tournament: canonicalTournamentName(tournament),
        starts_at: startsAt.toISOString(),
      };
      if (known.some((m) => isSameFixture(m, candidate))) return;
      known.push(candidate);
      inserts.push({
        player_a: pa,
        player_b: pb,
        // Store the canonical name ("World Darts Championship", not
        // "PDC World Darts Championship") so the daily job cannot
        // create a second spelling of a tournament the API sync
        // already stores — the same mismatch that duplicated 6
        // fixtures on 6 Dec 2026.
        tournament: canonicalTournamentName(tournament),
        round,
        session,
        match_label: `Match ${i + 1}`,
        starts_at: startsAt.toISOString(),
        format: formatFor(tournament, s.description),
        country: countryFor(s.location),
      });
    });
  }
  if (inserts.length) {
    const { error } = await db.from("matches").insert(inserts);
    if (error) throw new Error(`Fixture insert failed: ${error.message}`);
  }
  return { calendarEvents: rows.length, todaySessions: sessions.length, fixturesAdded: inserts.length };
}

// ---------------------------------------------------------------------------
// Calendar import (admin fallback, button only — never scheduled).
// Same ICS feed and parsers as the daily job above, but for a CHOSEN date
// range instead of just today, and add-only: a fixture that already exists
// (same pairing in the same tournament within 3 days, whatever date it
// is stored under — the same windowed matching the sync RPC uses) is
// never sent to the RPC, so this import can never change the start time
// of an existing fixture — not an API time, not a hand-corrected time.
// Matching used to be the UTC date + player pair, which missed the 6
// fixtures the API sync had staggered past midnight onto the next date
// (6 Dec 2026: the calendar listed them on 11 Dec, the API rows said
// 12 Dec, and the import added them a second time).
// It makes NO DataSportAPI calls at all.
// New fixtures go through the sync_darts_fixtures RPC (never a plain
// insert) with starts_at_manual: false, so the API sync can still correct
// their estimated times later, once it is working again.
// The daily 06:00 job above is untouched and keeps its own behaviour.
// ---------------------------------------------------------------------------

/** Longest date range one calendar import may cover. */
export const CALENDAR_IMPORT_MAX_DAYS = 31;

/**
 * Minutes between matches in the same calendar session. The calendar
 * only publishes the session start, so matches are spread out from it —
 * the same 25-minute stagger the daily job uses, so a session imported
 * here gets the same times as one the daily job added. These are
 * estimates, not verified PDC times.
 */
export const CALENDAR_SESSION_STAGGER_MINUTES = 25;

export type CalendarImportFixture = {
  player_a: string;
  player_b: string;
  tournament: string;
  round: string | null;
  session: string;
  match_label: string;
  starts_at: string;
  format: "legs" | "sets";
  country: string | null;
  external_event_id: null;
  starts_at_manual: false;
};

/** "YYYY-MM-DD" -> midnight at the start of that UTC date. Throws on a bad date. */
function utcDate(dateStr: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) throw new Error("Pick a start and end date");
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dateStr)
    throw new Error("Pick a start and end date");
  return d;
}

/**
 * Validate the admin's chosen range. Returns [start, end) as UTC
 * midnights, end exclusive (the day after the picked end date).
 */
export function validateCalendarRange(startDate: string, endDate: string) {
  const start = utcDate(startDate);
  const endDay = utcDate(endDate);
  if (endDay < start) throw new Error("The end date is before the start date");
  const days = (endDay.getTime() - start.getTime()) / 86400000 + 1;
  if (days > CALENDAR_IMPORT_MAX_DAYS)
    throw new Error(`Pick a range of ${CALENDAR_IMPORT_MAX_DAYS} days or less`);
  return { start, end: new Date(endDay.getTime() + 86400000) };
}

/**
 * Pure: turn parsed calendar events into candidate fixtures for a date
 * range. All-day events and events outside the range are ignored;
 * sessions whose description has no order of play yet contribute
 * nothing (counted, so the admin can see why a day came back empty);
 * fixtures that have already started are skipped — the RPC would
 * reject a non-manual fixture in the past anyway.
 * Duplicates inside the batch (same pair twice) collapse to one.
 */
export function buildCalendarFixtures(
  events: IcsEvent[],
  roster: string[],
  rangeStart: Date,
  rangeEnd: Date,
  now = new Date(),
): {
  fixtures: CalendarImportFixture[];
  sessions: number;
  sessionsWithoutOrderOfPlay: number;
  pastSkipped: number;
} {
  const byNorm = new Map(roster.map((n) => [norm(n), n]));
  const fix = (n: string) => {
    const exact = byNorm.get(norm(n));
    if (exact) return exact;
    const candidates = roster.filter((r) => playersMatch(r, n));
    return candidates.length === 1 ? candidates[0]! : n;
  };
  const fixtures: CalendarImportFixture[] = [];
  let sessions = 0;
  let sessionsWithoutOrderOfPlay = 0;
  let pastSkipped = 0;
  const inRange = events
    .filter((e) => !e.allDay && e.start >= rangeStart && e.start < rangeEnd)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  for (const s of inRange) {
    const { tournament: rawTournament, round } = splitSummary(s.summary);
    // Store the canonical name, so an imported row never carries a
    // second spelling of the tournament ("PDC World Darts
    // Championship" vs "World Darts Championship").
    const tournament = canonicalTournamentName(rawTournament);
    const pairs = parseOrderOfPlay(s.description);
    if (pairs.length === 0) {
      sessionsWithoutOrderOfPlay++;
      continue;
    }
    sessions++;
    const londonHour = Number(
      new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/London" }).format(s.start),
    );
    const session = londonHour < 17 ? "Afternoon" : "Evening";
    pairs.forEach(([a, b], i) => {
      const startsAt = new Date(s.start.getTime() + i * CALENDAR_SESSION_STAGGER_MINUTES * 60000);
      if (startsAt <= now) {
        pastSkipped++;
        return;
      }
      const candidate: CalendarImportFixture = {
        player_a: fix(a),
        player_b: fix(b),
        tournament,
        round,
        session,
        match_label: `Match ${i + 1}`,
        starts_at: startsAt.toISOString(),
        format: formatFor(tournament, s.description),
        country: countryFor(s.location),
        external_event_id: null,
        starts_at_manual: false,
      };
      // Windowed matching (same pairing, same tournament, within 3
      // days): a pair listed twice in the feed only goes in once,
      // even if the two listings fall on different dates.
      if (fixtures.some((f) => isSameFixture(f, candidate))) return;
      fixtures.push(candidate);
    });
  }
  return { fixtures, sessions, sessionsWithoutOrderOfPlay, pastSkipped };
}

/**
 * Pure: split candidate fixtures into the ones missing from the
 * database and the ones already there — same pairing in the same
 * (normalised) tournament within 3 days, whatever date the existing
 * row is stored under and whatever time it has (including a
 * hand-corrected one). Only the missing ones are ever sent to the
 * RPC, which is what makes the import add-only: no existing start
 * time can change. A candidate whose pairing already exists in a
 * DIFFERENT tournament is missing, not a duplicate.
 */
export function splitMissingFixtures(
  candidates: CalendarImportFixture[],
  existing: { player_a: string; player_b: string; tournament: string | null; starts_at: string }[],
): { missing: CalendarImportFixture[]; alreadyThere: number } {
  const missing: CalendarImportFixture[] = [];
  let alreadyThere = 0;
  for (const f of candidates) {
    if (existing.some((m) => isSameFixture(m, f)) || missing.some((m) => isSameFixture(m, f))) {
      alreadyThere++;
      continue;
    }
    missing.push(f);
  }
  return { missing, alreadyThere };
}

const rpcCountsSchema = z.object({ added: z.number(), updated: z.number(), unchanged: z.number(), skipped: z.number() });

/**
 * Import fixtures from the PDC calendar for a chosen date range.
 * Admin-only (enforced by the server function that calls this).
 * Fetches the ICS feed once, builds candidate fixtures, drops every
 * fixture that already exists, and upserts only the missing ones
 * through the sync_darts_fixtures RPC — no plain inserts, no
 * DataSportAPI calls, and nothing already in the table is touched.
 */
export async function runCalendarImport(
  db: SupabaseClient<Database>,
  startDate: string,
  endDate: string,
  now = new Date(),
) {
  const { start, end } = validateCalendarRange(startDate, endDate);
  const res = await fetch(FEED, { headers: { Accept: "text/calendar", "User-Agent": "DartsPredictorLeague/1.0" } });
  if (!res.ok) throw new Error(`Calendar feed unavailable (${res.status})`);
  const events = parseIcs(await res.text());

  const { data: roster } = await db.from("pdc_players").select("name");
  // Read a window 3 days either side of the chosen range: a stored
  // row can sit up to FIXTURE_MATCH_WINDOW_DAYS away from the
  // candidate's date and still be the same fixture (a session
  // staggered past midnight), and the pre-filter must see it, or it
  // will add a duplicate — exactly what happened on 6 Dec 2026.
  const windowMs = FIXTURE_MATCH_WINDOW_DAYS * 86400000;
  const { data: existing, error } = await db
    .from("matches")
    .select("player_a, player_b, tournament, starts_at")
    .gte("starts_at", new Date(start.getTime() - windowMs).toISOString())
    .lt("starts_at", new Date(end.getTime() + windowMs).toISOString());
  if (error) throw new Error("Could not read existing fixtures. No fixtures were changed.");

  const built = buildCalendarFixtures(events, (roster ?? []).map((p) => p.name), start, end, now);
  const { missing, alreadyThere } = splitMissingFixtures(built.fixtures, existing ?? []);

  let added = 0;
  let rpcSkipped = 0;
  if (missing.length) {
    const { data, error: rpcError } = await db.rpc("sync_darts_fixtures", { p_fixtures: missing });
    if (rpcError) throw new Error("Could not save fixture updates. The fixture transaction was rolled back.");
    const counted = rpcCountsSchema.parse(data);
    added = counted.added;
    rpcSkipped = counted.skipped;
    // updated/unchanged can only come from a race (the same fixture
    // added between our read and the RPC call); the times are identical
    // in that case, so no start time changed.
  }
  return {
    added,
    alreadyThere,
    skipped: built.pastSkipped + rpcSkipped,
    sessions: built.sessions,
    sessionsWithoutOrderOfPlay: built.sessionsWithoutOrderOfPlay,
    startDate,
    endDate,
  };
}
