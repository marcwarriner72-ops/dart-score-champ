import { playersMatch } from "./fixture-sync";

/**
 * Live leg/set scores trial (Marc, 27 Dec 2026).
 *
 * Source: dartsnightly.com — free, no key, the same source the admin
 * "Fetch suggested result" button already uses. The home page carries
 * a structured ticker (state next/live/done + score) and each match
 * page carries the sets score in its header.
 *
 * Safety rules, learned from the old paid DataSportsAPI trial that
 * ate credits and spammed errors:
 *  - READ-ONLY. Nothing here writes to the database, ever. The final
 *    result still goes through suggested-result + Marc's Save tap.
 *  - One shared server-side cache (~60s): five phones cost the source
 *    one fetch a minute, not five.
 *  - Only called for fixtures in their playing window (started,
 *    unscored, same session) — enforced by the server function.
 *  - Silent failure: any error, block or layout change returns
 *    "unavailable" and the app carries on exactly as before.
 *  - Backs off for 10 minutes on 403/429/503 rather than retrying.
 */

const HOME = "https://dartsnightly.com/";
const UA = "DartsPredictorLeague/1.0 (live score trial; one cached check a minute)";
const CACHE_MS = 60_000;
const BACKOFF_MS = 10 * 60_000;

export type LiveScore = {
  state: "live" | "finished" | "not_started" | "unavailable";
  score_a: number | null;
  score_b: number | null;
  /** e.g. "set 4 legs 1–2" when the source gives leg detail. */
  detail: string | null;
  updated_at: string;
};

const unavailable = (): LiveScore => ({
  state: "unavailable",
  score_a: null,
  score_b: null,
  detail: null,
  updated_at: new Date().toISOString(),
});

// Module-level cache: shared by every phone hitting this server instance.
let homeCache: { at: number; text: string | null } | null = null;
const pageCache = new Map<string, { at: number; text: string | null }>();
let backoffUntil = 0;

async function fetchCached(url: string, cache: { at: number; text: string | null } | null) {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return cache;
  if (now < backoffUntil) return { at: now, text: null };
  let text: string | null = null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "text/html" },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.status === 403 || res.status === 429 || res.status === 503) {
      backoffUntil = now + BACKOFF_MS;
    } else if (res.ok) {
      text = await res.text();
    }
  } catch {
    text = null;
  }
  return { at: now, text };
}

const stripTags = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const slugToName = (slug: string) =>
  slug
    .split("-")
    .filter((t) => t && !/^\d+$/.test(t))
    .join(" ");

export type TickerItem = {
  state: string;
  href: string;
  lastA: string;
  lastB: string;
  score: [number, number] | null;
  sub: string | null;
};

/** Parse the structured ticker embedded in the home page (Next.js RSC). */
function parseTicker(home: string): TickerItem[] {
  const flat = home.replace(/\\"/g, '"');
  const items: TickerItem[] = [];
  const re =
    /"state":"(\w+)","href":"(\/matches\/[^"]+)","round":"[^"]*","a":\{"last":"([^"]+)"[^}]*\},"b":\{"last":"([^"]+)"[^}]*\},"score":(null|"(\d+)[–-](\d+)"),"sub":"([^"]*)"/g;
  for (const m of flat.matchAll(re)) {
    const [, state, href, lastA, lastB, , rawA, rawB, sub] = m as unknown as string[];
    items.push({
      state,
      href,
      lastA,
      lastB,
      score: rawA != null ? [Number(rawA), Number(rawB)] : null,
      sub: sub || null,
    });
  }
  return items;
}

/**
 * Ticker items from the cached home page (shared 60s cache + backoff
 * with live scores). Used by start-time auto-correct: "next" items
 * carry the listed UK start time in `sub` (e.g. "12:45").
 * Never throws; empty array on any failure.
 */
export async function fetchTickerItems(): Promise<TickerItem[]> {
  try {
    homeCache = await fetchCached(HOME, homeCache);
    if (!homeCache.text) return [];
    return parseTicker(homeCache.text);
  } catch {
    return [];
  }
}

export function tickerSlugNames(href: string): [string, string] | null {
  return slugNames(href);
}

function slugNames(href: string): [string, string] | null {
  const m = /\/matches\/\d+-([a-z0-9-]+)-vs-([a-z0-9-]+)/.exec(href);
  if (!m) return null;
  return [slugToName(m[1]), slugToName(m[2])];
}

/** Orient a ticker score (a.last first) onto our fixture's player_a/b. */
function orient(
  item: TickerItem,
  playerA: string,
  playerB: string,
): [number, number] | null {
  if (!item.score) return null;
  const [x, y] = item.score;
  if (playersMatch(item.lastA, playerA) && playersMatch(item.lastB, playerB)) return [x, y];
  if (playersMatch(item.lastA, playerB) && playersMatch(item.lastB, playerA)) return [y, x];
  // Same-surname clash (Smith v Smith): fall back to slug order, which
  // matches the fixture order the source published.
  const names = slugNames(item.href);
  if (names && playersMatch(names[0], playerA) && playersMatch(names[1], playerB)) return [x, y];
  if (names && playersMatch(names[0], playerB) && playersMatch(names[1], playerA)) return [y, x];
  return null;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Parse the sets score from a match page header, e.g.
 * "Sets Damon Heta 87.98 average 1 Dave Chisnall 94.96 average 3 23 December 2026"
 * or pre-match "Sets Adam Gawlas Flawlas 0 Jermaine Wattimena The Machine Gun 0 27 December 2026".
 * Also pulls current-set legs from the embedded setLegs data when present.
 */
function parseMatchPage(
  html: string,
  playerA: string,
  playerB: string,
): { score: [number, number]; detail: string | null } | null {
  const text = stripTags(html);
  const middle = String.raw`(?:[\d.]+\s+average\s+|(?:[A-Za-zÀ-ÿ'’.-]+\s+){0,4}?)`;
  const tail = String.raw`\s+\d{1,2}\s+\w+\s+\d{4}`;
  const tryOrder = (first: string, second: string) => {
    const re = new RegExp(
      String.raw`(?:Sets|Legs)\s+${esc(first)}\s+${middle}(\d+)\s+${esc(second)}\s+${middle}(\d+)${tail}`,
    );
    const m = re.exec(text);
    return m ? ([Number(m[1]), Number(m[2])] as [number, number]) : null;
  };
  let score = tryOrder(playerA, playerB);
  let swapped = false;
  if (!score) {
    score = tryOrder(playerB, playerA);
    swapped = !!score;
  }
  if (!score) return null;
  if (swapped) score = [score[1], score[0]];

  // Current-set legs, when the embedded dart-by-dart data is present.
  let detail: string | null = null;
  try {
    const flat = html.replace(/\\"/g, '"');
    const legsMatch = /"setLegs":\[([^\]]*)\]/.exec(flat);
    const playersMatch2 = /"p":\[\{"slug":"[^"]+","name":"([^"]+)"/.exec(flat);
    if (legsMatch && playersMatch2) {
      const legs = [...legsMatch[1].matchAll(/\{"set":(\d+),"leg":\d+,"winner":(\d)/g)].map(
        (m) => ({ set: Number(m[1]), winner: Number(m[2]) }),
      );
      if (legs.length > 0) {
        const currentSet = Math.max(...legs.map((l) => l.set));
        const inSet = legs.filter((l) => l.set === currentSet);
        let legsFirst = inSet.filter((l) => l.winner === 1).length;
        let legsSecond = inSet.filter((l) => l.winner === 2).length;
        // winner 1/2 refers to the page's first-listed player.
        if (!playersMatch(playersMatch2[1], playerA)) {
          [legsFirst, legsSecond] = [legsSecond, legsFirst];
        }
        detail = `set ${currentSet} legs ${legsFirst}–${legsSecond}`;
      }
    }
  } catch {
    detail = null;
  }
  return { score, detail };
}

/** Live score for one fixture. Never throws; never writes anything. */
export async function liveScoreFor(playerA: string, playerB: string): Promise<LiveScore> {
  try {
    homeCache = await fetchCached(HOME, homeCache);
    if (!homeCache.text) return unavailable();

    const item = parseTicker(homeCache.text).find((it) => {
      const names = slugNames(it.href);
      if (!names) return false;
      return (
        (playersMatch(names[0], playerA) && playersMatch(names[1], playerB)) ||
        (playersMatch(names[0], playerB) && playersMatch(names[1], playerA))
      );
    });
    if (!item) return unavailable();

    if (item.state === "next") {
      return { state: "not_started", score_a: 0, score_b: 0, detail: null, updated_at: new Date().toISOString() };
    }

    const tickerScore = orient(item, playerA, playerB);

    if (item.state === "done") {
      if (!tickerScore) return unavailable();
      return {
        state: "finished",
        score_a: tickerScore[0],
        score_b: tickerScore[1],
        detail: null,
        updated_at: new Date().toISOString(),
      };
    }

    // Any other state ("live" in the source's vocabulary) = in play.
    // Prefer the match page: it carries leg detail as well as sets.
    const cached = pageCache.get(item.href) ?? null;
    const page = await fetchCached(`https://dartsnightly.com${item.href}`, cached);
    pageCache.set(item.href, page);
    if (page.text) {
      if (/Not started yet/.test(page.text) && !tickerScore) {
        return { state: "not_started", score_a: 0, score_b: 0, detail: null, updated_at: new Date().toISOString() };
      }
      const parsed = parseMatchPage(page.text, playerA, playerB);
      if (parsed) {
        return {
          state: "live",
          score_a: parsed.score[0],
          score_b: parsed.score[1],
          detail: parsed.detail,
          updated_at: new Date().toISOString(),
        };
      }
    }
    if (tickerScore) {
      return {
        state: "live",
        score_a: tickerScore[0],
        score_b: tickerScore[1],
        detail: null,
        updated_at: new Date().toISOString(),
      };
    }
    return unavailable();
  } catch {
    return unavailable();
  }
}
