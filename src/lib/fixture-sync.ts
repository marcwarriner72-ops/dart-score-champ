import { z } from "zod";
import { tournamentFormat } from "./fixture-format";

/**
 * How far ahead the fixture sync looks when it pulls from DataSportAPI.
 * 30 days covers a whole tournament draw (e.g. the World Championship runs
 * 11 Dec 2026 – 3 Jan 2027, 24 days), so later rounds are picked up as soon
 * as the provider names the players instead of trickling in day by day.
 * Quota cost: one bulk day-feed call per date in the window, per run
 * (usually one page per date), so ~30 calls per run, ~120/day at the
 * 6-hourly cadence — a small fraction of a paid plan's allowance, and
 * far cheaper than the old per-match calls that burned the quota in
 * Nov 2026. Later rounds still only appear once the provider lists named
 * players (TBC / "winner of…" pairings are dropped by mapFixture below).
 */
export const FIXTURE_LOOKAHEAD_DAYS = 30;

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

export function fixtureDates(now: Date) {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: FIXTURE_LOOKAHEAD_DAYS }, (_, i) => new Date(midnight + i * 86400000).toISOString().slice(0, 10));
}