import { playersMatch } from "./fixture-sync";

/**
 * Match odds (Marc, 27 Dec 2026) — free, no key, no credits.
 *
 * Source investigation: dartsnightly carries no odds; UK bookmaker /
 * Oddschecker pages block or forbid scraping and the odds APIs need
 * paid keys. Kalshi's public market-data API needs no key and lists
 * every PDC match (series KXDARTSMATCH) with a traded price per
 * player. A price of 0.74 means the market rates that player a 74%
 * chance, which converts to fractional odds of about 7/20 — close to
 * bookmaker prices (Wattimena 3/10 with UK books, ~7/20 here).
 * Labelled in-app as market odds with source + time, never invented:
 * no market found = "odds unavailable".
 *
 * Safety: READ-ONLY, one shared server cache (30 min), silent-fail,
 * backs off 30 min on 403/429/503. No betting links anywhere.
 */

const EVENTS_URL =
  "https://api.elections.kalshi.com/trade-api/v2/events?series_ticker=KXDARTSMATCH&status=open&with_nested_markets=true&limit=100";
const UA = "DartsPredictorLeague/1.0 (odds strip; one cached check per 30 min)";
const CACHE_MS = 30 * 60_000;
const BACKOFF_MS = 30 * 60_000;

export type MatchOdds = {
  /** Market-implied chance, 0–1, oriented onto player_a / player_b. */
  prob_a: number;
  prob_b: number;
  /** UK fractional odds, e.g. "7/20", "5/2", "Evens". */
  frac_a: string;
  frac_b: string;
  favourite: "a" | "b";
  source: string;
  updated_at: string;
};

type Market = { name: string; prob: number };
type OddsEvent = { markets: Market[] };

let cache: { at: number; events: OddsEvent[] | null } | null = null;
let backoffUntil = 0;

async function fetchEvents(): Promise<OddsEvent[] | null> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return cache.events;
  if (now < backoffUntil) return cache?.events ?? null;
  let events: OddsEvent[] | null = null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(EVENTS_URL, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.status === 403 || res.status === 429 || res.status === 503) {
      backoffUntil = now + BACKOFF_MS;
      return cache?.events ?? null;
    }
    if (res.ok) {
      const json = (await res.json()) as {
        events?: {
          markets?: {
            yes_sub_title?: string;
            yes_ask_dollars?: string;
            yes_bid_dollars?: string;
            last_price_dollars?: string;
          }[];
        }[];
      };
      events = (json.events ?? [])
        .map((e) => ({
          markets: (e.markets ?? [])
            .map((m) => {
              const ask = Number(m.yes_ask_dollars);
              const bid = Number(m.yes_bid_dollars);
              const last = Number(m.last_price_dollars);
              const prob =
                ask > 0 && ask < 1
                  ? ask
                  : bid > 0 && bid < 1
                    ? bid
                    : last > 0 && last < 1
                      ? last
                      : NaN;
              return { name: m.yes_sub_title ?? "", prob };
            })
            .filter((m) => m.name && Number.isFinite(m.prob)),
        }))
        .filter((e) => e.markets.length === 2);
    }
  } catch {
    events = null;
  }
  // Keep serving the last good snapshot through a blip.
  if (events && events.length > 0) cache = { at: now, events };
  else if (!cache) cache = { at: now, events: null };
  return cache.events;
}

/** Diminutives playersMatch can't bridge (Dave/David, Cam/Cameron is a prefix). */
const ALIASES: Record<string, string> = {
  dave: "david",
  mike: "michael",
  tom: "thomas",
  joe: "joseph",
  rob: "robert",
  steve: "stephen",
  chris: "christopher",
  jon: "jonathan",
  gaz: "gary",
};

function samePlayer(a: string, b: string): boolean {
  if (playersMatch(a, b)) return true;
  const expand = (n: string) => {
    const parts = n.trim().split(/\s+/);
    const first = (parts[0] ?? "").toLowerCase().replace(/\.$/, "");
    if (ALIASES[first]) parts[0] = ALIASES[first];
    return parts.join(" ");
  };
  return playersMatch(expand(a), expand(b));
}

/** Snap (1-p)/p to a familiar UK fractional price. */
export function fractionalOdds(prob: number): string {
  if (!(prob > 0 && prob < 1)) return "—";
  const value = (1 - prob) / prob;
  if (Math.abs(value - 1) < 0.03) return "Evens";
  // Standard UK bookmaker ladder only — no exotic 46/17 prices.
  const ladder: [number, number][] = [
    [1, 20], [1, 16], [1, 14], [1, 12], [1, 10], [1, 9], [1, 8], [2, 15],
    [1, 7], [1, 6], [2, 11], [1, 5], [2, 9], [1, 4], [2, 7], [3, 10],
    [1, 3], [4, 11], [2, 5], [4, 9], [1, 2], [8, 15], [4, 7], [8, 13],
    [4, 6], [8, 11], [4, 5], [5, 6], [10, 11], [1, 1], [11, 10], [6, 5],
    [5, 4], [11, 8], [7, 5], [6, 4], [8, 5], [13, 8], [7, 4], [15, 8],
    [2, 1], [21, 10], [11, 5], [9, 4], [5, 2], [13, 5], [11, 4], [3, 1],
    [10, 3], [7, 2], [4, 1], [9, 2], [5, 1], [11, 2], [6, 1], [13, 2],
    [7, 1], [15, 2], [8, 1], [17, 2], [9, 1], [10, 1], [11, 1], [12, 1],
    [14, 1], [16, 1], [20, 1], [25, 1], [33, 1],
  ];
  let best: [number, number] = ladder[0];
  let bestErr = Infinity;
  for (const [n, d] of ladder) {
    const err = Math.abs(Math.log(n / d / value));
    if (err < bestErr) {
      bestErr = err;
      best = [n, d];
    }
  }
  return `${best[0]}/${best[1]}`;
}

/** Odds for one fixture, or null when no market matches. Never throws. */
export async function oddsFor(playerA: string, playerB: string): Promise<MatchOdds | null> {
  try {
    const events = await fetchEvents();
    if (!events) return null;
    for (const e of events) {
      const [m1, m2] = e.markets;
      let probA: number | null = null;
      let probB: number | null = null;
      if (samePlayer(m1.name, playerA) && samePlayer(m2.name, playerB)) {
        probA = m1.prob;
        probB = m2.prob;
      } else if (samePlayer(m1.name, playerB) && samePlayer(m2.name, playerA)) {
        probA = m2.prob;
        probB = m1.prob;
      }
      if (probA == null || probB == null) continue;
      return {
        prob_a: probA,
        prob_b: probB,
        frac_a: fractionalOdds(probA),
        frac_b: fractionalOdds(probB),
        favourite: probA >= probB ? "a" : "b",
        source: "Kalshi market",
        updated_at: new Date(cache?.at ?? Date.now()).toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}
