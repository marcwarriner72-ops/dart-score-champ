import { z } from "zod";
import { tournamentFormat } from "./fixture-format";

/**
 * How far ahead the fixture sync looks when it pulls from DataSportAPI.
 * 30 days covers a whole tournament draw (e.g. the World Championship runs
 * 11 Dec 2026 – 3 Jan 2027, 24 days), so later rounds are picked up as soon
 * as the provider names the players instead of trickling in day by day.
 *
 * But 30 days is NOT fetched on every run: at ~1 bulk call per date,
 * 30 calls per run × 4 runs a day = ~120/day, more than the Free plan's
 * 100/day on its own — that is what hit the 429 on 5 Dec 2026. Worse,
 * the 30 calls went out at once via Promise.all, which also broke the
 * provider's separate 10/minute burst limit on 6 Dec 2026 even with
 * hundreds of daily calls still left — see provider-rate-limit.ts.
 * Dates are now fetched one at a time, at least 10 seconds apart.
 * See selectFixtureDates below: the routine window is 7 days (7 calls), and
 * the full 30-day sweep only runs when the database has no upcoming match
 * in days 8–30 (a new draw has been announced) and no sweep has been
 * attempted in the last 48 hours — a failed sweep counts as an attempt,
 * and the next sweep resumes from where it stopped.
 */
export const FIXTURE_LOOKAHEAD_DAYS = 30;

/** Routine window: today plus the next 6 days. Fetched once a day. */
export const ROUTINE_LOOKAHEAD_DAYS = 7;

/** A full sweep is worth paying for at most once every 48 hours. */
export const SWEEP_MIN_GAP_HOURS = 48;

/**
 * Estimated stagger between matches in the same session, in minutes.
 * DataSportAPI only publishes the session start time (e.g. 19:00 for the
 * whole evening session), so every match in a session would otherwise
 * inherit the same start time and lock at the same moment. These are
 * estimates, not verified PDC times — a sets match (best of 5+ sets)
 * typically takes ~45 minutes, a legs match ~30. The daily ICS sync
 * already staggers by 25 minutes; the longer stagger here errs on the
 * side of keeping predictions open until a match really starts, rather
 * than locking a match that has not thrown off yet. An admin-corrected
 * start time (starts_at_manual) always wins over a staggered estimate.
 */
export const SETS_MATCH_STAGGER_MINUTES = 45;
export const LEGS_MATCH_STAGGER_MINUTES = 30;
const named = z.object({ name: z.string().max(200) });
const fixtureSchema = z.object({
  id: z.number().int().positive(),
  sport: z.literal("darts"),
  startTime: z.string().datetime({ offset: true }),
  status: z.object({ type: z.string() }),
  home: named.nullable(),
  away: named.nullable(),
  league: named,
  round: named.nullable().optional(),
});
export const fixturePageSchema = z.object({
  data: z.array(z.unknown()).max(2000),
  meta: z.object({ hasNextPage: z.boolean(), complete: z.boolean().optional() }),
});

export type SyncFixture = {
  player_a: string; player_b: string; tournament: string; round: string | null;
  starts_at: string; format: "legs" | "sets"; country: string | null;
  session: string; external_event_id: string;
  /**
   * True when a human supplied the start time (admin edit, Add a Match,
   * CSV upload). The sync RPC must never overwrite the start time of such
   * a fixture with a provider time. False/undefined for provider fixtures.
   */
  starts_at_manual?: boolean;
};

/**
 * Spread fixtures that share one provider session start across the session,
 * in provider order (order of play). The provider only gives the session
 * start, so without this every match in an evening session would be
 * stamped 19:00 and lock at 19:00. Matches are staggered cumulatively:
 * each match starts after the estimated length of the matches before it
 * in the same session. Single-match sessions are untouched.
 * NOTE: these are estimated times, not the PDC's published per-match
 * times — see SETS_MATCH_STAGGER_MINUTES / LEGS_MATCH_STAGGER_MINUTES.
 */
export function staggerSessionStarts(fixtures: SyncFixture[]): SyncFixture[] {
  const offsetBySession = new Map<string, number>();
  return fixtures.map((f) => {
    const sessionKey = `${f.starts_at}|${f.session}|${f.tournament}`;
    const offset = offsetBySession.get(sessionKey) ?? 0;
    const length = f.format === "sets" ? SETS_MATCH_STAGGER_MINUTES : LEGS_MATCH_STAGGER_MINUTES;
    offsetBySession.set(sessionKey, offset + length);
    if (offset === 0) return f;
    return { ...f, starts_at: new Date(new Date(f.starts_at).getTime() + offset * 60000).toISOString() };
  });
}

export const playerKey = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Surname particles: words that belong to the surname, not the first
 * name — "Gian van Veen" is van Veen, G, not Veen, G; "Jeffrey de
 * Graaf" is de Graaf, J. The Dutch/Flemish/French particles that
 * actually occur in PDC player names.
 */
const SURNAME_PARTICLES = new Set([
  "van", "der", "de", "den", "ten", "ter", "le", "du", "di", "dos", "das", "op", "het",
]);

/**
 * Split a player name into tokens for matching: accents stripped,
 * lowercased, punctuation dropped. "Krueger, Fred" (surname-first,
 * as some feeds print it) is reordered to "Fred Krueger" first.
 */
export function playerNameTokens(name: string): string[] {
  const reordered = name.includes(",")
    ? `${name.split(",").slice(1).join(" ")} ${name.split(",")[0] ?? ""}`
    : name;
  return reordered
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ")
    .trim().split(" ").filter(Boolean);
}

function surnameFromTokens(toks: string[]): string {
  if (toks.length === 0) return "";
  let surname = toks[toks.length - 1]!;
  for (let i = toks.length - 2; i >= 0 && SURNAME_PARTICLES.has(toks[i]!); i--) {
    surname = `${toks[i]}${surname}`;
  }
  return surname;
}

type ParsedPlayerName = { first: string; surname: string };

function parsePlayerName(name: string): ParsedPlayerName {
  const toks = playerNameTokens(name);
  if (toks.length === 0) return { first: "", surname: "" };
  // Trailing initial: "Krueger F." — the last token is one letter,
  // so it is the first initial and the rest is the surname.
  if (toks.length >= 2 && toks[toks.length - 1]!.length === 1) {
    return { first: toks[toks.length - 1]!, surname: surnameFromTokens(toks.slice(0, -1)) };
  }
  if (toks.length === 1) return { first: "", surname: toks[0]! };
  // A bare surname ("van Veen", "de Graaf"): the first token is a
  // particle, so there is no first name to compare.
  if (toks.length === 2 && SURNAME_PARTICLES.has(toks[0]!)) return { first: "", surname: surnameFromTokens(toks) };
  return { first: toks[0]!, surname: surnameFromTokens(toks.slice(1)) };
}

/**
 * The surname for matching: the last token, plus any surname
 * particles immediately before it ("van Veen", "van der Berg",
 * "de Graaf"). Accents are stripped, so "Östlund" is "ostlund".
 */
export function playerSurname(name: string): string {
  return parsePlayerName(name).surname;
}

/**
 * The first name for matching: the first token, unless the name is
 * a surname on its own ("van Veen", "de Graaf" — the first token is
 * a particle, so there is no first name to compare). A trailing
 * initial ("Krueger F.") is the first name too.
 */
export function playerFirstName(name: string): string {
  return parsePlayerName(name).first;
}

/**
 * Do two spellings name the same player? Same surname, and the first
 * names agree — equal, or one a prefix of the other, so a short form
 * ("Fred"), a full name ("Frederick") and a bare initial ("F.") all
 * count as the same player. A missing first name on either side
 * matches on the surname alone.
 *
 * Deliberately NOT "same surname + same first initial": that would
 * merge two genuinely different players who share both — Michael
 * Smith and Matthew Smith are both "Smith, M", and they must stay
 * different people. "Fred" is a prefix of "Frederick", but
 * "Michael" is not a prefix of "Matthew", so the short-form case
 * matches and the different-person case does not. Residual risk:
 * a diminutive that is not a prefix of the full name ("Mike" vs
 * "Michael", "Dave" vs "David", "Tom" vs "Thomas") still misses —
 * catching those would need a small alias table, and none is kept
 * yet. Both players must match this way for a fixture to match
 * (see isSameFixture), and the ±3 day window + same tournament
 * narrow it further: two different same-surname players would have
 * to be playing the same opponent in the same tournament within
 * 3 days for a false match.
 */
export function playersMatch(a: string, b: string): boolean {
  const parsedA = parsePlayerName(a);
  const parsedB = parsePlayerName(b);
  if (!parsedA.surname || parsedA.surname !== parsedB.surname) return false;
  if (!parsedA.first || !parsedB.first) return true;
  if (parsedA.first === parsedB.first) return true;
  return parsedB.first.startsWith(parsedA.first) || parsedA.first.startsWith(parsedB.first);
}

/**
 * Coarse grouping key for a player — surname + first initial only
 * ("vanveen|g", "krueger|f"). Two spellings of one player always
 * share it, but so can two different players (Michael vs Matthew
 * Smith are both "smith|m"), so it is a grouping key, NEVER the
 * match test: use playersMatch() to decide whether two names are
 * the same player.
 */
export function playerMatchKey(name: string): string {
  const parsed = parsePlayerName(name);
  return `${parsed.surname}|${parsed.first ? parsed.first[0] : ""}`;
}

/** Resolve provider abbreviations such as "Kist C." only when the roster match is unambiguous. */
export function resolvePlayerName(value: string, roster: string[]) {
  const trimmed = value.trim();
  const exact = roster.find((name) => playerKey(name) === playerKey(trimmed));
  if (exact) return exact;
  const abbreviated = trimmed.match(/^(.+?)\s+([a-z])\.?$/i);
  if (!abbreviated?.[1] || !abbreviated[2]) return trimmed;
  const surname = playerKey(abbreviated[1]);
  const initial = abbreviated[2].toLowerCase();
  const candidates = roster.filter((name) => playerKey(name).startsWith(initial) && playerKey(name).endsWith(surname));
  return candidates.length === 1 ? candidates[0]! : trimmed;
}

export function fixtureKey(f: Pick<SyncFixture, "player_a" | "player_b" | "starts_at">) {
  return `${new Date(f.starts_at).toISOString().slice(0, 10)}|${[playerKey(f.player_a), playerKey(f.player_b)].sort().join("|")}`;
}

/**
 * Days either side of a fixture's stored start within which the same
 * pairing in the same tournament is the same match. 6 Dec 2026 lesson:
 * the API sync staggers one session at 45-minute intervals from 19:00,
 * so matches spill past midnight onto the next date, while the PDC
 * calendar lists them on their real date — a date-exact match then
 * misses them and the calendar import added 6 duplicates (Cullen v
 * Morris, Hopp v Ritchie, Littler v Kist, de Graaf v Fidler, Menzies
 * v Drayton, Rydz v Baysal). Three days covers a session spilling
 * over midnight plus a postponed/rescheduled match, while a genuine
 * rematch of the same pair in the same tournament is vanishingly rare
 * inside that window — and the RPC still skips when the window matches
 * more than one row, so a real second meeting can never silently
 * overwrite the first.
 */
export const FIXTURE_MATCH_WINDOW_DAYS = 3;

/**
 * Normalise a tournament name for matching only (never for display):
 * "PDC World Darts Championship" and "World Darts Championship" are
 * the same tournament. Lowercase, collapse whitespace, drop a leading
 * "pdc ". Anything else — including a different tournament that
 * happens to share a name shape — is left alone.
 */
export function normalizeTournament(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase().replace(/\s+/g, " ").replace(/^pdc\s+/, "");
}

/**
 * Pair key for cross-date matching: normalised tournament + sorted
 * coarse player keys (surname + first initial), with NO date. The
 * date is checked separately, as a window, by isSameFixture — a pair
 * key alone would treat a rematch weeks later as the same fixture.
 * Coarse on purpose: two spellings of one player ("Fred Krueger",
 * "Frederick Krueger") share a key, and so can two different players
 * who share a surname and first initial — so this key is a grouping
 * aid only, and isSameFixture applies the stricter playersMatch()
 * test on top before it calls two fixtures the same.
 */
export function fixturePairKey(
  f: Pick<SyncFixture, "player_a" | "player_b"> & { tournament: string | null },
) {
  return `${normalizeTournament(f.tournament)}|${[playerMatchKey(f.player_a), playerMatchKey(f.player_b)].sort().join("|")}`;
}

export type FixtureIdentity = {
  player_a: string;
  player_b: string;
  tournament: string | null;
  starts_at: string;
};

/**
 * Is an existing row the same fixture as a candidate? Same pairing in
 * the same (normalised) tournament, and the stored start within
 * FIXTURE_MATCH_WINDOW_DAYS of the candidate's start — in either
 * direction, so it does not matter which source dated the match. The
 * external_event_id match (provider ID wins) is checked first wherever
 * it is available and is NOT part of this function.
 *
 * "Same pairing" means playersMatch() on both players, in either
 * order — not exact names. 7 Dec 2026 lesson: the calendar said
 * "Fred Krueger" where the API said "Frederick Krueger", and the
 * exact-name match missed it, so the import added the fixture a
 * second time. A short form, a full name and a bare initial all
 * count as the same player; two different players who share a
 * surname and first initial do not (see playersMatch).
 */
export function isSameFixture(
  existing: FixtureIdentity,
  candidate: FixtureIdentity,
  windowDays: number = FIXTURE_MATCH_WINDOW_DAYS,
): boolean {
  if (normalizeTournament(existing.tournament) !== normalizeTournament(candidate.tournament)) return false;
  const sameOrder =
    playersMatch(existing.player_a, candidate.player_a) && playersMatch(existing.player_b, candidate.player_b);
  const swapped =
    playersMatch(existing.player_a, candidate.player_b) && playersMatch(existing.player_b, candidate.player_a);
  if (!sameOrder && !swapped) return false;
  const gapMs = Math.abs(new Date(existing.starts_at).getTime() - new Date(candidate.starts_at).getTime());
  return gapMs <= windowDays * 86400000;
}

// Include PDC competitions only; never import MODUS or WDF tournaments.
const competitions: [RegExp, string, string | null][] = [
  [/^(?:pdc )?grand slam(?: of darts)?$/i, "Grand Slam of Darts", "GB"],
  [/^(?:pdc )?world (?:darts )?championship$/i, "World Darts Championship", "GB"],
  [/^(?:pdc )?world grand prix$/i, "World Grand Prix", "GB"],
  [/^(?:pdc )?premier league(?: darts| of darts)?$/i, "Premier League Darts", null],
  [/^(?:pdc )?world matchplay$/i, "World Matchplay", "GB"],
  [/^(?:pdc )?uk open$/i, "UK Open", "GB"],
  [/^(?:pdc )?players championship(?: finals)?$/i, "Players Championship Finals", "GB"],
  [/^(?:pdc )?european championship$/i, "European Championship", "DE"],
  [/^(?:pdc )?world cup of darts$/i, "World Cup of Darts", "DE"],
  [/^(?:pdc )?world series of darts finals$/i, "World Series of Darts Finals", "NL"],
  [/^(?:pdc )?bahrain darts masters$/i, "Bahrain Darts Masters", "BH"],
  [/^(?:pdc )?saudi arabia darts masters$/i, "Saudi Arabia Darts Masters", "SA"],
  [/^(?:pdc )?nordic darts masters$/i, "Nordic Darts Masters", "DK"],
  [/^(?:pdc )?us darts masters$/i, "US Darts Masters", "US"],
  [/^(?:pdc )?new zealand darts masters$/i, "New Zealand Darts Masters", "NZ"],
  [/^(?:pdc )?australian darts masters$/i, "Australian Darts Masters", "AU"],
];

/**
 * Canonical display name for a tournament, for STORING new rows: the
 * PDC calendar feed sometimes calls the same event "PDC World Darts
 * Championship" and sometimes "World Darts Championship", and the
 * second name is what the API sync stores — so calendar-imported rows
 * must be stored under the canonical name, or the two sources will
 * keep disagreeing about what the tournament is called. Unknown names
 * (e.g. "Friendly") are stored as written.
 */
export function canonicalTournamentName(name: string): string {
  const hit = competitions.find(([pattern]) => pattern.test(name.trim()));
  return hit ? hit[1] : name.trim();
}

export function mapFixture(raw: unknown, roster: string[], tournaments: string[], now = new Date()): SyncFixture | null {
  const parsed = fixtureSchema.safeParse(raw);
  if (!parsed.success) return null;
  const f = parsed.data;
  if (f.status.type !== "notstarted" || new Date(f.startTime) <= now || !f.home || !f.away) return null;
  const competition = competitions.find(([pattern]) => pattern.test(f.league.name.trim()));
  if (!competition) return null;
  const a = resolvePlayerName(f.home.name, roster), b = resolvePlayerName(f.away.name, roster);
  if (!a || !b || /^(?:tbc|tbd|unknown|winner\b)/i.test(a) || /^(?:tbc|tbd|unknown|winner\b)/i.test(b) || playerKey(a) === playerKey(b)) return null;
  const tournament = tournaments.find((name) => competition[0].test(name.trim())) ?? competition[1];
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "numeric", hourCycle: "h23" }).format(new Date(f.startTime)));
  return { player_a: a, player_b: b, tournament, round: f.round?.name ?? null,
    starts_at: new Date(f.startTime).toISOString(), format: tournamentFormat(tournament),
    country: competition[2], session: hour < 17 ? "Afternoon" : "Evening", external_event_id: `datasportsapi:${f.id}` };
}

function datesFrom(now: Date, days: number): string[] {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: days }, (_, i) => new Date(midnight + i * 86400000).toISOString().slice(0, 10));
}

/** Routine window: today plus the next 6 days. */
export function fixtureDates(now: Date) {
  return datesFrom(now, ROUTINE_LOOKAHEAD_DAYS);
}

/** Full sweep window: today plus the next 29 days. */
export function fixtureSweepDates(now: Date) {
  return datesFrom(now, FIXTURE_LOOKAHEAD_DAYS);
}

export type FixtureFetchMode = "routine" | "sweep";

/**
 * Resume a sweep from where a previous attempt stopped. Sweeps fetch
 * their dates in order, one provider call per date, and each date is
 * upserted as it is fetched — so the number of calls a failed sweep
 * attempt made is (to within a page or two) the number of dates it
 * already imported. The next sweep skips those dates instead of
 * re-firing the whole 30-date burst. If the count overshoots (a
 * run that paginated), the missed dates are still picked up when
 * they come inside the routine window or on the next sweep — the
 * resume is an optimisation, and the RPC dedupe makes re-fetching a
 * date harmless, so it errs on the side of skipping rather than
 * repeating.
 */
export function resumeSweepDates(sweepDates: string[], completedCalls: number): string[] {
  const done = Math.max(0, Math.min(Math.floor(completedCalls), sweepDates.length));
  return sweepDates.slice(done);
}

/**
 * Decide which dates a fixture-sync run should fetch, without calling
 * the provider. `datesWithUpcomingMatches` is the set of UTC dates the
 * database already has upcoming matches on; `lastSweepAt` is when a
 * full sweep last ran (null if never) — a sweep ATTEMPT counts here,
 * success or failure. That is the 6 Dec 2026 lesson: failed sweeps
 * used to leave no trace, so every run chose the 30-day sweep again
 * and fired another 30-request burst at the provider's 10/minute
 * limit. A failed sweep now starts the same 48-hour gap as a
 * successful one, and the next sweep resumes from where it stopped
 * (see resumeSweepDates) instead of restarting from day one.
 *
 * A sweep is only worth its ~30 calls when the far window (days 8–30)
 * is entirely empty in the database — a draw has been announced that
 * we have not imported yet — and we have not swept in the last 48
 * hours. In every other case the routine 7 days are enough: matches
 * inside 7 days are picked up daily, and a draw announced for dates
 * already covered by other matches in the far window is picked up
 * once it comes inside the routine window.
 */
export function selectFixtureDates(
  now: Date,
  datesWithUpcomingMatches: string[],
  lastSweepAt: Date | null,
): { dates: string[]; mode: FixtureFetchMode } {
  const routine = fixtureDates(now);
  const sweep = fixtureSweepDates(now);
  const farDates = sweep.slice(routine.length);
  const known = new Set(datesWithUpcomingMatches);
  const farHasAny = farDates.some((d) => known.has(d));
  const sweptRecently =
    lastSweepAt !== null && now.getTime() - lastSweepAt.getTime() < SWEEP_MIN_GAP_HOURS * 3600 * 1000;
  if (!farHasAny && !sweptRecently) return { dates: sweep, mode: "sweep" };
  return { dates: routine, mode: "routine" };
}