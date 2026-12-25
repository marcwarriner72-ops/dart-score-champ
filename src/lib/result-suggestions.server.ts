import { playersMatch } from "./fixture-sync";

/**
 * Suggested results for the admin result-entry screen.
 *
 * Source: dartsnightly.com match pages (free, no key). The calendar
 * feed (cswdarts.co.uk ICS) carries fixtures only — no scores, no
 * 180s — so it cannot suggest results. Darts Nightly's match pages
 * carry the sets/legs score and each player's 180 count.
 *
 * This module ONLY reads and returns a suggestion. It never writes
 * to the database: the admin sees the boxes pre-filled and still has
 * to tap Save result and confirm, so a wrong or stale suggestion can
 * never overwrite a hand-entered result.
 *
 * Discovery is via the match links on the Darts Nightly home page,
 * which lists recent matches — enough for entering a result the same
 * day or the morning after. If the pairing is not listed there (or
 * the page shape changes), we return found:false and the admin
 * enters the result by hand exactly as before.
 */

const HOME = "https://dartsnightly.com/";
const UA = "DartsPredictorLeague/1.0 (admin result suggestion)";

export type ResultSuggestion =
  | { found: false }
  | {
      found: true;
      score_a: number;
      score_b: number;
      /** Total 180s, both players. Null when the page has no 180s line. */
      total_180s: number | null;
      source: string;
    };

const stripTags = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

/** "tom-sykes-32627" -> "tom sykes" (trailing numeric id dropped). */
const slugToName = (slug: string) =>
  slug
    .split("-")
    .filter((t) => t && !/^\d+$/.test(t))
    .join(" ");

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" } });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export async function suggestResult(playerA: string, playerB: string): Promise<ResultSuggestion> {
  const home = await fetchText(HOME);
  if (!home) return { found: false };

  const links = new Set<string>();
  for (const m of home.matchAll(/href="(\/matches\/\d+-([a-z0-9-]+)-vs-([a-z0-9-]+))"/g)) {
    const [, path, slugA, slugB] = m as unknown as [string, string, string, string];
    const nameA = slugToName(slugA);
    const nameB = slugToName(slugB);
    const sameOrder = playersMatch(nameA, playerA) && playersMatch(nameB, playerB);
    const swapped = playersMatch(nameA, playerB) && playersMatch(nameB, playerA);
    if (sameOrder || swapped) links.add(path);
  }

  for (const path of links) {
    const page = await fetchText(`https://dartsnightly.com${path}`);
    if (!page) continue;
    const text = stripTags(page);

    // "Sets Damon Heta 87.98 average 1 Dave Chisnall 94.96 average 3 23 December 2026"
    const score = /(?:Sets|Legs)\s+(.+?)\s+[\d.]+\s+average\s+(\d+)\s+(.+?)\s+[\d.]+\s+average\s+(\d+)\s+\d{1,2}\s+\w+\s+\d{4}/.exec(
      text,
    );
    if (!score) continue;
    const [, pageA, rawA, pageB, rawB] = score as unknown as [string, string, string, string, string];
    const pageScoreA = Number(rawA);
    const pageScoreB = Number(rawB);
    // A finished darts match cannot be level; level means in-play or
    // not started, so it is not a result worth suggesting.
    if (pageScoreA === pageScoreB) continue;

    let score_a: number;
    let score_b: number;
    if (playersMatch(pageA, playerA) && playersMatch(pageB, playerB)) {
      score_a = pageScoreA;
      score_b = pageScoreB;
    } else if (playersMatch(pageA, playerB) && playersMatch(pageB, playerA)) {
      score_a = pageScoreB;
      score_b = pageScoreA;
    } else {
      continue;
    }

    // "87.98 3-dart average 94.96 5 180s 8" — per-player 180s, page order.
    const maxes = /[\d.]+\s+3-dart average\s+[\d.]+\s+(\d+)\s+180s\s+(\d+)/.exec(text);
    const total_180s = maxes ? Number(maxes[1]) + Number(maxes[2]) : null;

    return { found: true, score_a, score_b, total_180s, source: `https://dartsnightly.com${path}` };
  }

  return { found: false };
}
