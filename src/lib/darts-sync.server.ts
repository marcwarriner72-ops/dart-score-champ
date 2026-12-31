import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { z } from "zod";
import { FIXTURE_MATCH_WINDOW_DAYS, canonicalTournamentName, isSameFixture, normalizeTournament, playersMatch } from "./fixture-sync";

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
  // Split on the FIRST colon only: a plain split(/:\s*/, 2) truncates
  // at the time's colon too, so "Semi-finals, 7:30pm" became round
  // "Semi-finals, 7" and 12:30/7:30 sessions never matched their
  // round (SF placeholders stranded on +48h estimates, 31 Dec 2026).
  const colon = noTv.indexOf(":");
  const tournament = colon >= 0 ? noTv.slice(0, colon) : noTv;
  const rest = colon >= 0 ? noTv.slice(colon + 1).trim() : undefined;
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

  // 1b. Self-building rounds: create/update locked next-round
  // placeholders and unlock any whose two players are now known,
  // BEFORE today's fixture inserts below — an unlocked placeholder is
  // then recognised by the dedupe instead of being added twice.
  // A bracket hiccup must never break the daily fixture sync.
  let bracket: BracketSummary | null = null;
  try {
    bracket = await runBracketRounds(db, events, now);
  } catch (e) {
    console.error("bracket rounds check failed", e);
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
  return { calendarEvents: rows.length, todaySessions: sessions.length, fixturesAdded: inserts.length, bracket };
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

// ---------------------------------------------------------------------------
// Self-building rounds (suggestion 4, approved 25 Dec 2026).
//
// Knockout brackets build themselves: when a round's fixtures carry
// bracket slots, the next round appears automatically as LOCKED
// placeholders — "Winner of A v B" v "Winner of C v D", visible to
// everyone, predicting blanked while either player is unknown
// (visibility yes, early advantage no). As each feeder match finishes,
// its side updates to "Winner: <name>". Marc's standing rule from
// 29 Dec 2026: as soon as BOTH players are known, predicting unlocks
// immediately — even before the official session/order is published —
// using the placeholder's best estimated start. That estimate is
// marked auto-correctable, so the calendar order and the live feed's
// listed start times can refine it whenever they become available;
// hand-edited times remain protected by the auto-correct safeguards.
// Unlocking updates the placeholder row in place, so nothing duplicates
// and the bracket slot survives for the round after.
//
// Bracket order is stored in external_event_id as
// "bracket:<round-key>:<slot>" (slot 1 plays slot 2's winner, 3 plays
// 4, and so on). Fixture order in the table is session order, NOT
// bracket order, so adjacency is never guessed from start times: a
// round without slots on every match is left alone. The engine stamps
// slots on every placeholder it creates, so once a tournament's bracket
// is seeded (the Worlds third round was, from the published draw on
// 25 Dec 2026) every later round chains automatically.
//
// Triggers: the daily 06:00 sync, the 15-minute reminder cron, saving a
// result in Admin, throttled Dashboard loads, and a "Build / unlock
// next round" Admin button — so a pairing completed overnight unlocks
// picks within ~15 minutes for the lads who work nights. Everything
// is idempotent: re-running creates nothing twice and only writes
// actual changes.
// ---------------------------------------------------------------------------

/** Normalised round key for matching: "Quarter-finals" -> "quarter-finals". */
export function roundKey(round: string | null | undefined): string {
  return (round ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Canonical label for each round key we know how to progress. */
const ROUND_LABELS: Record<string, string> = {
  preliminary: "Preliminary round",
  "preliminary-round": "Preliminary round",
  "first-round": "First round",
  "second-round": "Second round",
  "third-round": "Third round",
  "fourth-round": "Fourth round",
  "round-of-128": "Round of 128",
  "round-of-64": "Round of 64",
  "round-of-32": "Round of 32",
  "round-of-16": "Round of 16",
  "quarter-finals": "Quarter-finals",
  "quarter-final": "Quarter-finals",
  "semi-finals": "Semi-finals",
  "semi-final": "Semi-finals",
  final: "Final",
};

/** The round after this one, or null for the Final / unknown rounds. */
export function nextRoundLabel(round: string | null | undefined): string | null {
  const key = roundKey(round);
  const progression: Record<string, string> = {
    preliminary: "first-round",
    "preliminary-round": "first-round",
    "first-round": "second-round",
    "second-round": "third-round",
    "third-round": "fourth-round",
    "fourth-round": "quarter-finals",
    "round-of-128": "round-of-64",
    "round-of-64": "round-of-32",
    "round-of-32": "round-of-16",
    "round-of-16": "quarter-finals",
    "quarter-finals": "semi-finals",
    "quarter-final": "semi-finals",
    "semi-finals": "final",
    "semi-final": "final",
  };
  const next = progression[key];
  return next ? (ROUND_LABELS[next] ?? null) : null;
}

/** external_event_id stamp carrying a fixture's bracket slot. */
export function bracketSlotId(round: string, slot: number): string {
  return `bracket:${roundKey(round)}:${slot}`;
}

/** Slot number from a bracket stamp, or null if the row has none for this round. */
export function bracketSlotOf(externalEventId: string | null | undefined, round: string): number | null {
  const m = /^bracket:([a-z0-9-]+):(\d+)$/.exec(externalEventId ?? "");
  if (!m || m[1] !== roundKey(round)) return null;
  const slot = Number(m[2]);
  return Number.isInteger(slot) && slot > 0 ? slot : null;
}

export type BracketMatch = {
  id: string;
  player_a: string;
  player_b: string;
  tournament: string | null;
  round: string | null;
  starts_at: string;
  status: string;
  score_a: number | null;
  score_b: number | null;
  format: string | null;
  country: string | null;
  session: string | null;
  match_label: string | null;
  external_event_id: string | null;
  starts_at_manual: boolean | null;
  archived: boolean | null;
};

const isPlaceholderName = (name: string) => /^winner/i.test(name.trim());
export const isBracketPlaceholder = (m: Pick<BracketMatch, "player_a" | "player_b">) =>
  isPlaceholderName(m.player_a) || isPlaceholderName(m.player_b);

/** Winner's name when a feeder match is finished with a decisive score. */
export function feederWinner(m: Pick<BracketMatch, "status" | "score_a" | "score_b" | "player_a" | "player_b">): string | null {
  if (m.status !== "finished" || m.score_a == null || m.score_b == null || m.score_a === m.score_b) return null;
  return m.score_a > m.score_b ? m.player_a : m.player_b;
}

/**
 * One side of a locked placeholder: "Winner: X" once the feeder match
 * is finished, otherwise "Winner of A v B" so everyone can see the
 * potential pairing while predicting stays blanked.
 */
export function placeholderSideName(feeder: BracketMatch): string {
  const winner = feederWinner(feeder);
  return winner ? `Winner: ${winner}` : `Winner of ${feeder.player_a} v ${feeder.player_b}`;
}

/**
 * The real pairing once BOTH feeder winners are known — Marc's
 * 29 Dec 2026 unlock trigger. One known winner is not enough: that
 * side stays a visible locked placeholder.
 */
export function knownBracketPairing(
  feederA: BracketMatch,
  feederB: BracketMatch,
): [string, string] | null {
  const a = feederWinner(feederA);
  const b = feederWinner(feederB);
  return a && b ? [a, b] : null;
}

function sessionLabelFor(start: Date): string {
  const londonHour = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "numeric",
      hour12: false,
      timeZone: "Europe/London",
    }).format(start),
  );
  return londonHour < 17 ? "Afternoon" : "Evening";
}

/** Players who could still emerge from one side of a placeholder. */
function possiblePlayers(feeder: BracketMatch): string[] {
  const winner = feederWinner(feeder);
  return winner ? [winner] : [feeder.player_a, feeder.player_b];
}

/**
 * App start time for the i-th match (0-based) of a published session:
 * afternoon sessions (12:30) stagger 12:40/13:40/14:40, evening
 * sessions (19:00) 19:15/20:15/21:15 — the pattern Marc's hand-set
 * times already follow. A lone Final keeps its published start.
 */
export function sessionMatchStart(sessionStart: Date, indexInSession: number, pairsInSession: number, round: string): Date {
  if (pairsInSession === 1 && roundKey(round) === "final") return sessionStart;
  const offsetMinutes = sessionStart.getUTCMinutes() === 30 ? 10 : 15;
  return new Date(sessionStart.getTime() + (offsetMinutes + indexInSession * 60) * 60000);
}

export type BracketSummary = {
  created: number;
  updated: number;
  unlocked: number;
  /** Human-readable state per tournament round the engine looked at. */
  notes: string[];
};

async function fetchCalendarEvents(): Promise<IcsEvent[]> {
  const res = await fetch(FEED, { headers: { Accept: "text/calendar", "User-Agent": "DartsPredictorLeague/1.0" } });
  if (!res.ok) throw new Error(`Calendar feed unavailable (${res.status})`);
  return parseIcs(await res.text());
}

/**
 * Build/update/unlock next-round placeholders for every active
 * knockout bracket in the database. Safe to run any time, as often as
 * the triggers fire: it only writes rows that actually change.
 *
 * Unlock rule (Marc, 29 Dec 2026): a placeholder becomes a real,
 * predictable fixture as soon as both feeder winners are known, even
 * if the official session/order has not been published yet. It keeps
 * the placeholder's estimated start (or the published session stagger
 * when available) and is marked auto-correctable so later official /
 * feed times can refine it. One known winner stays locked.
 */
export async function runBracketRounds(
  db: SupabaseClient<Database>,
  events?: IcsEvent[],
  now = new Date(),
): Promise<BracketSummary> {
  const summary: BracketSummary = { created: 0, updated: 0, unlocked: 0, notes: [] };
  const calendar = events ?? (await fetchCalendarEvents());

  // Roster canonicalisation, same as the daily sync.
  const { data: roster } = await db.from("pdc_players").select("name");
  const rosterNames = (roster ?? []).map((p) => p.name);
  const byNorm = new Map(rosterNames.map((n) => [norm(n), n]));
  const fixName = (n: string) => {
    const exact = byNorm.get(norm(n));
    if (exact) return exact;
    const candidates = rosterNames.filter((r) => playersMatch(r, n));
    return candidates.length === 1 ? candidates[0]! : n;
  };

  const from = new Date(now.getTime() - 45 * 86400000).toISOString();
  const to = new Date(now.getTime() + 90 * 86400000).toISOString();
  const { data, error } = await db
    .from("matches")
    .select(
      "id, player_a, player_b, tournament, round, starts_at, status, score_a, score_b, format, country, session, match_label, external_event_id, starts_at_manual, archived",
    )
    .gte("starts_at", from)
    .lt("starts_at", to)
    .order("starts_at", { ascending: true });
  if (error) throw new Error(`Bracket check could not read fixtures: ${error.message}`);
  const matches = ((data ?? []) as BracketMatch[]).filter((m) => !m.archived && m.tournament && m.round);

  // Group by tournament + round.
  const groups = new Map<string, BracketMatch[]>();
  for (const m of matches) {
    const key = `${normalizeTournament(m.tournament)}|${roundKey(m.round)}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }

  for (const feeders of groups.values()) {
    const tournament = feeders[0]!.tournament!;
    const round = feeders[0]!.round!;
    const nextLabel = nextRoundLabel(round);
    if (!nextLabel) continue;
    // A bracket round is a power of two, all real players (not
    // placeholders), every match carrying its bracket slot. Anything
    // else — group stages, unseeded draws, half-imported rounds — is
    // left exactly as it is; adjacency is never guessed.
    const n = feeders.length;
    if (n < 2 || (n & (n - 1)) !== 0) continue;
    if (feeders.some((m) => isBracketPlaceholder(m))) continue;
    const bySlot = new Map<number, BracketMatch>();
    for (const m of feeders) {
      const slot = bracketSlotOf(m.external_event_id, round);
      if (slot == null || slot > n || bySlot.has(slot)) { bySlot.clear(); break; }
      bySlot.set(slot, m);
    }
    if (bySlot.size !== n) continue;
    // Only live brackets: the feeder round must be recent or upcoming.
    const lastFeederStart = Math.max(...feeders.map((m) => new Date(m.starts_at).getTime()));
    if (lastFeederStart < now.getTime() - 21 * 86400000) continue;

    const nextKey = `${normalizeTournament(tournament)}|${roundKey(nextLabel)}`;
    const existingNext = groups.get(nextKey) ?? [];
    const nextBySlot = new Map<number, BracketMatch>();
    for (const m of existingNext) {
      const slot = bracketSlotOf(m.external_event_id, nextLabel);
      if (slot != null && slot <= n / 2 && !nextBySlot.has(slot)) nextBySlot.set(slot, m);
    }

    // Calendar sessions for the next round (official days/sessions).
    const sessions = calendar
      .filter((e) => {
        if (e.allDay) return false;
        const s = splitSummary(e.summary);
        return (
          normalizeTournament(canonicalTournamentName(s.tournament)) === normalizeTournament(tournament) &&
          roundKey(s.round) === roundKey(nextLabel) &&
          // Ignore stray sessions long before the feeder round ends
          // (the feed lists a phantom fourth-round session alongside
          // the last third-round afternoon); the real first session
          // can overlap the last feeder match, hence the 2h slack.
          e.start.getTime() >= lastFeederStart - 2 * 3600000
        );
      })
      .sort((a, b) => a.start.getTime() - b.start.getTime());

    // Published order of play, flattened with session + position.
    const published: { a: string; b: string; sessionStart: Date; index: number; pairs: number }[] = [];
    for (const s of sessions) {
      const pairs = parseOrderOfPlay(s.description);
      pairs.forEach(([a, b], index) =>
        published.push({ a: fixName(a), b: fixName(b), sessionStart: s.start, index, pairs: pairs.length }),
      );
    }

    const perSession = sessions.length ? Math.ceil(n / 2 / sessions.length) : 0;
    let roundCreated = 0;
    let roundUpdated = 0;
    let roundUnlocked = 0;

    for (let slot = 1; slot <= n / 2; slot++) {
      const feederA = bySlot.get(slot * 2 - 1)!;
      const feederB = bySlot.get(slot * 2)!;
      const sideA = placeholderSideName(feederA);
      const sideB = placeholderSideName(feederB);
      let row = nextBySlot.get(slot);

      // Adopt an existing next-round row that has no slot stamp yet
      // (e.g. imported by the daily sync) when it unambiguously fits
      // this slot's feeders — stamp it instead of duplicating it.
      if (!row) {
        const fits = (m: BracketMatch) => {
          if (nextBySlotHas(nextBySlot, m)) return false;
          // A side fits a feeder when it names that feeder's pairing
          // ("Winner of A v B"), its winner ("Winner: X"), or a player
          // who can still emerge from it. A bare placeholder name that
          // fits every slot must never adopt the wrong row.
          const nameFits = (name: string, feeder: BracketMatch) => {
            const winnerSide = /^winner:\s*(.+)$/i.exec(name.trim());
            if (winnerSide) return possiblePlayers(feeder).some((p) => playersMatch(p, winnerSide[1]!));
            const ofSide = /^winner of\s+(.+?)\s+v\s+(.+)$/i.exec(name.trim());
            if (ofSide) {
              return (
                (playersMatch(ofSide[1]!, feeder.player_a) && playersMatch(ofSide[2]!, feeder.player_b)) ||
                (playersMatch(ofSide[1]!, feeder.player_b) && playersMatch(ofSide[2]!, feeder.player_a))
              );
            }
            if (isPlaceholderName(name)) return false;
            return possiblePlayers(feeder).some((p) => playersMatch(p, name));
          };
          return (
            (nameFits(m.player_a, feederA) && nameFits(m.player_b, feederB)) ||
            (nameFits(m.player_a, feederB) && nameFits(m.player_b, feederA))
          );
        };
        const candidates = existingNext.filter(fits);
        if (candidates.length === 1) {
          row = candidates[0]!;
          const { error: stampError } = await db
            .from("matches")
            .update({ external_event_id: bracketSlotId(nextLabel, slot) })
            .eq("id", row.id);
          if (!stampError) {
            row = { ...row, external_event_id: bracketSlotId(nextLabel, slot) };
            nextBySlot.set(slot, row);
          }
        }
      }

      // Create the locked placeholder if this slot has no row yet.
      if (!row) {
        let startsAt: Date;
        if (sessions.length) {
          const sessionIndex = Math.min(sessions.length - 1, Math.floor((slot - 1) / perSession));
          const indexInSession = (slot - 1) % perSession;
          startsAt = sessionMatchStart(sessions[sessionIndex]!.start, indexInSession, perSession, nextLabel);
        } else {
          startsAt = new Date(lastFeederStart + 48 * 3600000 + slot * 3600000);
        }
        const insert: Database["public"]["Tables"]["matches"]["Insert"] = {
          player_a: sideA,
          player_b: sideB,
          tournament,
          round: nextLabel,
          session: null,
          match_label: `Match ${slot}`,
          starts_at: startsAt.toISOString(),
          status: "upcoming",
          format: feederA.format ?? "sets",
          country: feederA.country,
          external_event_id: bracketSlotId(nextLabel, slot),
          // Placeholder start is an estimate, not a hand-set time:
          // keep it auto-correctable so official sessions can retime
          // it (Marc's Admin hand-edits set the flag + manual note).
          starts_at_manual: false,
        };
        const { data: inserted, error: insertError } = await db
          .from("matches")
          .insert(insert)
          .select(
            "id, player_a, player_b, tournament, round, starts_at, status, score_a, score_b, format, country, session, match_label, external_event_id, starts_at_manual, archived",
          )
          .single();
        if (insertError || !inserted) continue;
        row = inserted as BracketMatch;
        nextBySlot.set(slot, row);
        summary.created++;
        roundCreated++;
      }

      const possA = possiblePlayers(feederA);
      const possB = possiblePlayers(feederB);
      const hit = published.find(
        (p) =>
          (possA.some((x) => playersMatch(x, p.a)) && possB.some((x) => playersMatch(x, p.b))) ||
          (possA.some((x) => playersMatch(x, p.b)) && possB.some((x) => playersMatch(x, p.a))),
      );
      const publishedStart = hit
        ? sessionMatchStart(hit.sessionStart, hit.index, hit.pairs, nextLabel)
        : null;

      if (!isBracketPlaceholder(row)) {
        // Already unlocked on an estimated time: when the official
        // order later puts it in a materially different session/day,
        // move it there. Small in-session differences are left to
        // start-time auto-correct (which knows the feed's exact
        // listed start), and hand-edited times are never touched.
        if (
          hit &&
          publishedStart &&
          row.starts_at_manual === false &&
          row.status !== "finished" &&
          publishedStart.getTime() > now.getTime() + 15 * 60000 &&
          Math.abs(publishedStart.getTime() - new Date(row.starts_at).getTime()) > 3 * 3600000
        ) {
          const { error: moveError } = await db
            .from("matches")
            .update({
              // Names/order stay exactly as unlocked: picks already
              // made store winner/score by side, so never swap sides.
              starts_at: publishedStart.toISOString(),
              session: sessionLabelFor(hit.sessionStart),
              match_label: `Match ${slot}`,
              starts_at_manual: false,
            })
            .eq("id", row.id)
            .eq("starts_at", row.starts_at);
          if (!moveError) {
            summary.updated++;
            roundUpdated++;
          }
        }
        continue;
      }

      // Marc's standing rule (29 Dec 2026): unlock as soon as both
      // players are known, without waiting for the official order.
      // A published pairing also counts as both players known.
      const known = knownBracketPairing(feederA, feederB);
      const pairing: [string, string] | null = known ?? (hit ? [hit.a, hit.b] : null);
      if (pairing) {
        const estimatedStart = sessions.length
          ? sessionMatchStart(
              sessions[Math.min(sessions.length - 1, Math.floor((slot - 1) / perSession))]!.start,
              (slot - 1) % perSession,
              perSession,
              nextLabel,
            )
          : new Date(lastFeederStart + 48 * 3600000 + slot * 3600000);
        let startsAt = publishedStart ?? new Date(row.starts_at);
        if (startsAt.getTime() <= now.getTime() + 15 * 60000) startsAt = estimatedStart;
        if (startsAt.getTime() <= now.getTime() + 15 * 60000) {
          // Never unlock into an already-locked window: give a short
          // predictable window and let auto-correct move it later
          // when the real listed start appears.
          startsAt = new Date(now.getTime() + 2 * 3600000);
        }
        const { error: unlockError } = await db
          .from("matches")
          .update({
            player_a: pairing[0],
            player_b: pairing[1],
            starts_at: startsAt.toISOString(),
            session: sessionLabelFor(hit?.sessionStart ?? startsAt),
            match_label: `Match ${slot}`,
            // Estimated/official-session times stay auto-correctable;
            // only Marc's hand edits (manual-note log) are protected.
            starts_at_manual: false,
          })
          .eq("id", row.id);
        if (!unlockError) {
          row = {
            ...row,
            player_a: pairing[0],
            player_b: pairing[1],
            starts_at: startsAt.toISOString(),
            starts_at_manual: false,
          };
          nextBySlot.set(slot, row);
          summary.unlocked++;
          roundUnlocked++;
          continue;
        }
      }

      // Still locked: keep the sides current ("Winner: X" as feeders
      // finish, back to "Winner of A v B" if a result is re-opened),
      // and retime onto the official session stagger when sessions
      // are known but the placeholder still carries a rough estimate
      // (e.g. created before the calendar session matched, or on the
      // +48h fallback). Material moves only (>3h); the unlock path
      // and feed auto-correct refine from there.
      const sessionStart = sessions.length
        ? sessionMatchStart(
            sessions[Math.min(sessions.length - 1, Math.floor((slot - 1) / perSession))]!.start,
            (slot - 1) % perSession,
            perSession,
            nextLabel,
          )
        : null;
      const retime =
        row.starts_at_manual === false &&
        sessionStart &&
        sessionStart.getTime() > now.getTime() + 15 * 60000 &&
        Math.abs(sessionStart.getTime() - new Date(row.starts_at).getTime()) > 3 * 3600000
          ? sessionStart
          : null;
      if (row.player_a !== sideA || row.player_b !== sideB || retime) {
        const { error: updateError } = await db
          .from("matches")
          .update({
            player_a: sideA,
            player_b: sideB,
            ...(retime
              ? { starts_at: retime.toISOString(), session: sessionLabelFor(retime) }
              : {}),
          })
          .eq("id", row.id);
        if (!updateError) {
          summary.updated++;
          roundUpdated++;
          if (retime) row = { ...row, starts_at: retime.toISOString() };
        }
      }
    }

    const locked = [...nextBySlot.values()].filter((m) => isBracketPlaceholder(m)).length;
    summary.notes.push(
      `${tournament} ${nextLabel}: ${n / 2} match${n / 2 === 1 ? "" : "es"}` +
        (roundCreated ? `, ${roundCreated} locked placeholder${roundCreated === 1 ? "" : "s"} created` : "") +
        (roundUnlocked ? `, ${roundUnlocked} unlocked — both players known, picks open` : "") +
        (roundUpdated ? `, ${roundUpdated} update${roundUpdated === 1 ? "" : "s"}` : "") +
        (locked ? `, ${locked} still locked awaiting both players` : ""),
    );
  }

  return summary;
}

/**
 * App-load version: at most one bracket check per 3 minutes across
 * all phones (api_usage_log throttle, same pattern as time
 * auto-correct). Result-save, cron and the Admin button call
 * runBracketRounds directly and are never throttled. Never throws.
 */
export async function runBracketRoundsThrottled(
  db: SupabaseClient<Database>,
  now = new Date(),
): Promise<BracketSummary | null> {
  try {
    const { data } = await db
      .from("api_usage_log")
      .select("logged_at")
      .eq("job", "bracket_rounds_check")
      .order("logged_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const last = data?.logged_at ? new Date(data.logged_at).getTime() : NaN;
    if (Number.isFinite(last) && now.getTime() - last < 3 * 60000) return null;
    await db.from("api_usage_log").insert({
      job: "bracket_rounds_check",
      mode: JSON.stringify({ at: now.toISOString() }),
      calls: 0,
    });
    return await runBracketRounds(db, undefined, now);
  } catch {
    return null;
  }
}

function nextBySlotHas(nextBySlot: Map<number, BracketMatch>, m: BracketMatch): boolean {
  for (const row of nextBySlot.values()) if (row.id === m.id) return true;
  return false;
}
