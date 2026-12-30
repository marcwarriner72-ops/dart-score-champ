import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { playersMatch } from "./fixture-sync";
import { fetchTickerItems, tickerSlugNames } from "./live-scores.server";

/**
 * Start-time auto-correct (Marc, 27 Dec 2026).
 *
 * App lock times are estimates (12:40/13:40/14:40…); the free
 * dartsnightly feed lists real UK start times for upcoming matches
 * in its ticker ("next" items, sub = "12:45"). On match days this
 * checks that feed every few minutes and corrects starts_at so the
 * pick deadline matches reality.
 *
 * Safeguards promised to Marc — do not weaken:
 *  - Only matches not yet locked (starts_at in the future), unscored,
 *    real pairings (no "Winner of…" placeholders).
 *  - Never unlocks a locked/started match.
 *  - Never moves a lock to earlier than 15 minutes from now.
 *  - Hand-set times are protected: when Marc hand-edits a time in
 *    Admin (Fix error, sync-override box unticked) a manual note is
 *    logged and auto-correct skips that match. NOTE: the Round 3
 *    rows carry starts_at_manual=true from the unlock process —
 *    those are staggered estimates, not Marc's hand corrections, so
 *    the flag alone does not block correction; the manual-note log
 *    (which only Admin hand-edits write) is the protection.
 *  - Sanity: feed time must be within 12 hours of the current time
 *    (same-day session swap: Soutar v Crabtree 30 Dec 2026 was
 *    estimated 19:15, played 12:45 — a 6.5h shift the old 6h cap
 *    rejected, stranding it unscored). Same London date only, so
 *    a feed glitch still cannot move a match to another day.
 *  - Every change logged (Admin shows old → new with undo).
 *  - Admin toggle, default ON; off stops all checking instantly.
 *  - Silent failure, shared feed cache, backoff — no credits, no
 *    error spam (same source as live scores / suggested results).
 *
 * Storage: api_usage_log JSON events, same pattern as join code /
 * live scores / reactions (no DDL route available).
 *  job "time_autocorrect"       mode "on"|"off"   (latest wins)
 *  job "time_autocorrect_check" mode JSON summary (throttle + audit)
 *  job "time_autocorrect_log"   mode JSON change  (one per correction)
 *  job "time_autocorrect_undo"  mode JSON {logId, at}
 *  job "time_manual_note"       mode JSON {matchId, protect, at}
 */

type Db = SupabaseClient<Database>;

export const TIME_AUTOCORRECT_THROTTLE_MS = 3 * 60_000;
const MIN_LEAD_MS = 15 * 60_000;
const MAX_SHIFT_MS = 12 * 60 * 60_000;
// A week ahead so a next-round tie unlocked early on an estimated
// start (Marc, 29 Dec 2026) picks up its listed start whenever the
// feed publishes it; the 6-hour shift safeguard still applies.
const LOOKAHEAD_MS = 7 * 24 * 60 * 60_000;

export type TimeChange = {
  logId: string;
  matchId: string;
  label: string;
  oldStartsAt: string;
  newStartsAt: string;
  at: string;
};

export type AutoCorrectSummary = {
  enabled: boolean;
  ran: boolean;
  checkedAt: string | null;
  changes: TimeChange[];
  note: string;
};

async function logRow(db: Db, job: string, mode: string) {
  await db.from("api_usage_log").insert({ job, mode, calls: 0 });
}

export async function timeAutoCorrectEnabled(db: Db): Promise<boolean> {
  try {
    const { data, error } = await db
      .from("api_usage_log")
      .select("mode")
      .eq("job", "time_autocorrect")
      .order("logged_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data?.mode) return true; // default ON (Marc switched it on)
    return data.mode !== "off";
  } catch {
    return true;
  }
}

async function lastCheckAt(db: Db): Promise<number | null> {
  try {
    const { data } = await db
      .from("api_usage_log")
      .select("logged_at")
      .eq("job", "time_autocorrect_check")
      .order("logged_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const t = data?.logged_at ? new Date(data.logged_at).getTime() : NaN;
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

/** Match ids Marc has hand-set (latest note wins). */
async function handSetMatchIds(db: Db): Promise<Set<string>> {
  const protectedIds = new Set<string>();
  try {
    const { data } = await db
      .from("api_usage_log")
      .select("mode")
      .eq("job", "time_manual_note")
      .order("logged_at", { ascending: true })
      .limit(1000);
    for (const row of data ?? []) {
      try {
        const ev = JSON.parse(row.mode ?? "") as { matchId?: string; protect?: boolean };
        if (!ev.matchId) continue;
        if (ev.protect) protectedIds.add(ev.matchId);
        else protectedIds.delete(ev.matchId);
      } catch {
        /* ignore malformed */
      }
    }
  } catch {
    /* silent */
  }
  return protectedIds;
}

/** London calendar date parts for an instant. */
function londonParts(d: Date): { y: number; m: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), m: get("month"), day: get("day") };
}

/** UTC instant for a Europe/London wall-clock time on a London date. */
export function londonWallTimeToUtc(y: number, m: number, day: number, hh: number, mm: number): Date {
  // Start from the wall time read as UTC, then correct by the offset
  // London has at that moment (0 in winter, +1 in BST). Two passes
  // settle DST edges.
  let utc = Date.UTC(y, m - 1, day, hh, mm);
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(utc));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const seen = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"));
    const want = Date.UTC(y, m - 1, day, hh, mm);
    if (seen === want) break;
    utc += want - seen;
  }
  return new Date(utc);
}

const isPlaceholder = (name: string) => /^(winner|loser|tbc)\b/i.test(name.trim());

/**
 * One auto-correct check. Throttled server-side (3 min) unless
 * forced from Admin. Never throws.
 */
export async function runTimeAutoCorrect(
  db: Db,
  opts: { force?: boolean; now?: Date } = {},
): Promise<AutoCorrectSummary> {
  const now = opts.now ?? new Date();
  const base: AutoCorrectSummary = {
    enabled: true,
    ran: false,
    checkedAt: null,
    changes: [],
    note: "",
  };
  try {
    if (!(await timeAutoCorrectEnabled(db))) {
      return { ...base, enabled: false, note: "switched off" };
    }
    if (!opts.force) {
      const last = await lastCheckAt(db);
      if (last && now.getTime() - last < TIME_AUTOCORRECT_THROTTLE_MS) {
        return { ...base, note: "throttled" };
      }
    }

    const { data: matches, error } = await db
      .from("matches")
      .select("id, player_a, player_b, starts_at, score_a, score_b, archived")
      .gt("starts_at", now.toISOString())
      .lt("starts_at", new Date(now.getTime() + LOOKAHEAD_MS).toISOString())
      .is("score_a", null)
      .order("starts_at", { ascending: true })
      .limit(80);
    if (error) return { ...base, note: "matches query failed" };

    const candidates = (matches ?? []).filter(
      (m) =>
        !m.archived &&
        m.score_b === null &&
        !isPlaceholder(m.player_a) &&
        !isPlaceholder(m.player_b),
    );
    if (candidates.length === 0) {
      await logRow(
        db,
        "time_autocorrect_check",
        JSON.stringify({ at: now.toISOString(), changes: 0, note: "no upcoming matches" }),
      );
      return { ...base, ran: true, checkedAt: now.toISOString(), note: "no upcoming matches" };
    }

    const ticker = await fetchTickerItems();
    const upcoming = ticker.filter(
      (it) => it.state === "next" && it.sub && /^\d{1,2}:\d{2}$/.test(it.sub.trim()),
    );
    if (upcoming.length === 0) {
      await logRow(
        db,
        "time_autocorrect_check",
        JSON.stringify({ at: now.toISOString(), changes: 0, note: "feed lists no upcoming times" }),
      );
      return { ...base, ran: true, checkedAt: now.toISOString(), note: "feed lists no upcoming times" };
    }

    const handSet = await handSetMatchIds(db);
    const changes: TimeChange[] = [];

    for (const match of candidates) {
      if (handSet.has(match.id)) continue; // Marc hand-set this one
      const item = upcoming.find((it) => {
        const names = tickerSlugNames(it.href);
        if (!names) return false;
        return (
          (playersMatch(names[0], match.player_a) && playersMatch(names[1], match.player_b)) ||
          (playersMatch(names[0], match.player_b) && playersMatch(names[1], match.player_a))
        );
      });
      if (!item?.sub) continue;

      const [hh, mm] = item.sub.trim().split(":").map(Number);
      const current = new Date(match.starts_at);
      const { y, m, day } = londonParts(current);
      const feedTime = londonWallTimeToUtc(y, m, day, hh, mm);

      // Safeguards.
      if (feedTime.getTime() === current.getTime()) continue;
      if (feedTime.getTime() < now.getTime() + MIN_LEAD_MS) continue; // never <15 min lead
      if (Math.abs(feedTime.getTime() - current.getTime()) > MAX_SHIFT_MS) continue;
      // feedTime is built on the match's London date by construction,
      // so a session swap can never move a match to another day.
      if (current.getTime() <= now.getTime()) continue; // already locked

      const { error: updateError } = await db
        .from("matches")
        .update({ starts_at: feedTime.toISOString() })
        .eq("id", match.id)
        .eq("starts_at", match.starts_at) // only if nobody moved it meanwhile
        .is("score_a", null);
      if (updateError) continue;

      const change: TimeChange = {
        logId: `${match.id}-${now.getTime()}`,
        matchId: match.id,
        label: `${match.player_a} v ${match.player_b}`,
        oldStartsAt: current.toISOString(),
        newStartsAt: feedTime.toISOString(),
        at: now.toISOString(),
      };
      changes.push(change);
      await logRow(db, "time_autocorrect_log", JSON.stringify(change));
    }

    await logRow(
      db,
      "time_autocorrect_check",
      JSON.stringify({ at: now.toISOString(), changes: changes.length }),
    );
    return {
      enabled: true,
      ran: true,
      checkedAt: now.toISOString(),
      changes,
      note: changes.length ? `${changes.length} time(s) corrected` : "times already match the feed",
    };
  } catch {
    return { ...base, note: "check failed silently" };
  }
}

/** Admin view: toggle, recent changes (with undone flags), last check. */
export async function timeAutoCorrectAdminState(db: Db) {
  const enabled = await timeAutoCorrectEnabled(db);
  const changes: (TimeChange & { undone: boolean })[] = [];
  const undoneIds = new Set<string>();
  let lastCheck: string | null = null;
  try {
    const { data: undos } = await db
      .from("api_usage_log")
      .select("mode")
      .eq("job", "time_autocorrect_undo")
      .order("logged_at", { ascending: false })
      .limit(200);
    for (const row of undos ?? []) {
      try {
        const ev = JSON.parse(row.mode ?? "") as { logId?: string };
        if (ev.logId) undoneIds.add(ev.logId);
      } catch {
        /* ignore */
      }
    }
    const { data: logs } = await db
      .from("api_usage_log")
      .select("mode")
      .eq("job", "time_autocorrect_log")
      .order("logged_at", { ascending: false })
      .limit(30);
    for (const row of logs ?? []) {
      try {
        const ev = JSON.parse(row.mode ?? "") as TimeChange;
        if (ev.logId && ev.matchId) changes.push({ ...ev, undone: undoneIds.has(ev.logId) });
      } catch {
        /* ignore */
      }
    }
    const last = await lastCheckAt(db);
    lastCheck = last ? new Date(last).toISOString() : null;
  } catch {
    /* silent */
  }
  return { enabled, changes, lastCheck };
}

/**
 * Undo one correction: put the old time back, only while the match
 * is still unlocked and still holds the corrected time.
 */
export async function undoTimeCorrection(
  db: Db,
  logId: string,
): Promise<{ ok: boolean; message: string }> {
  const now = new Date();
  try {
    const { data: logs } = await db
      .from("api_usage_log")
      .select("mode")
      .eq("job", "time_autocorrect_log")
      .order("logged_at", { ascending: false })
      .limit(200);
    let change: TimeChange | null = null;
    for (const row of logs ?? []) {
      try {
        const ev = JSON.parse(row.mode ?? "") as TimeChange;
        if (ev.logId === logId) {
          change = ev;
          break;
        }
      } catch {
        /* ignore */
      }
    }
    if (!change) return { ok: false, message: "That change is no longer in the log" };

    const { data: match } = await db
      .from("matches")
      .select("id, starts_at, score_a")
      .eq("id", change.matchId)
      .maybeSingle();
    if (!match) return { ok: false, message: "Match not found" };
    if (match.score_a !== null || new Date(match.starts_at).getTime() <= now.getTime()) {
      return { ok: false, message: "Match already locked — time stays as it is" };
    }
    if (new Date(match.starts_at).toISOString() !== new Date(change.newStartsAt).toISOString()) {
      return { ok: false, message: "Time has moved since — not undoing over the top" };
    }
    const { error } = await db
      .from("matches")
      .update({ starts_at: change.oldStartsAt })
      .eq("id", change.matchId);
    if (error) return { ok: false, message: "Could not undo" };
    await logRow(
      db,
      "time_autocorrect_undo",
      JSON.stringify({ logId, at: now.toISOString() }),
    );
    // Protect the restored time from being re-corrected straight back.
    await logRow(
      db,
      "time_manual_note",
      JSON.stringify({ matchId: change.matchId, protect: true, at: now.toISOString() }),
    );
    return { ok: true, message: "Time put back and protected from auto-correct" };
  } catch {
    return { ok: false, message: "Could not undo" };
  }
}
