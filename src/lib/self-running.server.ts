import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { isSameFixture, playersMatch } from "./fixture-sync";
import { liveScoreFor, fetchTickerItems } from "./live-scores.server";
import { suggestResult } from "./result-suggestions.server";

/**
 * Self-running pack 1+2+5 (Marc, 29 Dec 2026):
 *  1. Auto-results — free-feed finished score + total 180s, only
 *     when two checks agree (live ticker "done" score matches the
 *     match-page suggestion, or the same finished suggestion is seen
 *     on two consecutive checks). Never overwrites a hand-entered
 *     result; every auto-save logged with one-tap Undo.
 *  2. Auto-ticker — once every real match on a calendar day is
 *     finished, generate + publish the day ticker once. Never
 *     mid-session; days before this feature switched on are not
 *     back-filled (Marc already tickers those by hand).
 *  5. Nightly self-healing — audit duplicates, missing results,
 *     stale placeholders, time drift, prediction counts and feed
 *     health; auto-fix only the safe items, log a report in Admin,
 *     exceptions listed message-ready. No destructive deletes.
 *
 * Storage: api_usage_log JSON events (no DDL route), same pattern as
 * join code / live scores / time auto-correct. Toggles default ON.
 * Zero cost: same free dartsnightly feed, shared caches, backoff.
 */

type Db = SupabaseClient<Database>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

const THROTTLE_MS = 3 * 60_000;
const AUTO_TICKER_EPOCH_DAY = "2026-12-29"; // feature switch-on day

export type SelfRunningToggles = {
  autoResults: boolean;
  autoTicker: boolean;
  selfHealing: boolean;
};

type MatchRow = {
  id: string;
  player_a: string;
  player_b: string;
  tournament: string | null;
  round: string | null;
  starts_at: string;
  status: string;
  score_a: number | null;
  score_b: number | null;
  total_180s: number | null;
  format: string | null;
  archived: boolean | null;
};

const isPlaceholder = (m: Pick<MatchRow, "player_a" | "player_b">) =>
  /^winner/i.test(m.player_a) || /^winner/i.test(m.player_b);

export function londonDayKey(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

async function logEvent(db: Db, job: string, payload: unknown) {
  await db.from("api_usage_log").insert({ job, mode: JSON.stringify(payload), calls: 0 });
}

/** Paginated event read (PostgREST caps one response at 1000 rows). */
async function readEvents(db: Db, job: string, limit = 3000): Promise<Record<string, unknown>[]> {
  const rows: { mode: string | null; logged_at: string }[] = [];
  for (let from = 0; from < limit; from += 1000) {
    const { data, error } = await db
      .from("api_usage_log")
      .select("mode, logged_at")
      .eq("job", job)
      .order("logged_at", { ascending: true })
      .range(from, Math.min(from + 999, limit - 1));
    if (error || !data) break;
    rows.push(...(data as { mode: string | null; logged_at: string }[]));
    if (data.length < 1000) break;
  }
  const out: Record<string, unknown>[] = [];
  for (const row of rows) {
    if (!row.mode) continue;
    try {
      const parsed = JSON.parse(row.mode) as Record<string, unknown>;
      out.push({ ...parsed, _loggedAt: row.logged_at });
    } catch {
      /* ignore malformed */
    }
  }
  return out;
}

async function toggleEnabled(db: Db, job: string): Promise<boolean> {
  try {
    const { data, error } = await db
      .from("api_usage_log")
      .select("mode")
      .eq("job", job)
      .order("logged_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data?.mode) return true; // default ON (Marc approved)
    return data.mode !== "off";
  } catch {
    return true;
  }
}

export async function selfRunningToggles(db: Db): Promise<SelfRunningToggles> {
  const [autoResults, autoTicker, selfHealing] = await Promise.all([
    toggleEnabled(db, "self_auto_results"),
    toggleEnabled(db, "self_auto_ticker"),
    toggleEnabled(db, "self_healing"),
  ]);
  return { autoResults, autoTicker, selfHealing };
}

export async function setSelfRunningToggle(
  db: Db,
  key: keyof SelfRunningToggles,
  enabled: boolean,
) {
  const job =
    key === "autoResults"
      ? "self_auto_results"
      : key === "autoTicker"
        ? "self_auto_ticker"
        : "self_healing";
  const { error } = await db
    .from("api_usage_log")
    .insert({ job, mode: enabled ? "on" : "off", calls: 0 });
  if (error) throw new Error("Could not save the switch");
  return selfRunningToggles(db);
}

async function fetchMatches(db: Db, fromIso: string, toIso: string): Promise<MatchRow[]> {
  const rows: MatchRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("matches")
      .select(
        "id, player_a, player_b, tournament, round, starts_at, status, score_a, score_b, total_180s, format, archived",
      )
      .gte("starts_at", fromIso)
      .lt("starts_at", toIso)
      .order("starts_at", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(`Self-running could not read fixtures: ${error.message}`);
    rows.push(...((data ?? []) as MatchRow[]));
    if (!data || data.length < 1000) break;
  }
  return rows.filter((m) => !m.archived);
}

/**
 * Expected winning score for known set formats. Worlds: R1/R2 best
 * of 5 sets (3), R3/R4 best of 7 (4), QF best of 9 (5), SF best of
 * 11 (6), Final best of 13 (7). Unknown formats return null and the
 * generic sanity below applies instead — never guess a format.
 */
export function expectedWinningScore(m: Pick<MatchRow, "tournament" | "round" | "format">): number | null {
  const round = (m.round ?? "").toLowerCase();
  const isWorlds = /world.*championship/i.test(m.tournament ?? "");
  if (isWorlds && (m.format ?? "sets") === "sets") {
    if (/first|second|last 128|last 64/.test(round)) return 3;
    if (/third|fourth|last 32|last 16/.test(round)) return 4;
    if (/quarter/.test(round)) return 5;
    if (/semi/.test(round)) return 6;
    if (/final/.test(round)) return 7;
  }
  return null;
}

export function resultSane(
  m: Pick<MatchRow, "tournament" | "round" | "format">,
  scoreA: number,
  scoreB: number,
  total180s: number | null,
): boolean {
  if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB)) return false;
  if (scoreA === scoreB || scoreA < 0 || scoreB < 0) return false;
  const winner = Math.max(scoreA, scoreB);
  const loser = Math.min(scoreA, scoreB);
  const expected = expectedWinningScore(m);
  if (expected != null) {
    if (winner !== expected || loser >= expected) return false;
  } else if (winner > 20 || loser >= winner) {
    return false;
  }
  if (total180s == null || !Number.isInteger(total180s)) return false;
  // Plausible total 180s: sets matches have hit 21 (Littler v
  // Williams); cap generously, reject nonsense.
  if (total180s < 0 || total180s > 60) return false;
  return true;
}

/** Max-8 banter post, idempotent signature shared with Admin save. */
async function announceMaxEights(db: Db, matchId: string): Promise<number> {
  try {
    const { data: match } = await db
      .from("matches")
      .select("id,player_a,player_b,score_a,score_b,total_180s,status")
      .eq("id", matchId)
      .maybeSingle();
    if (!match || match.status !== "finished" || match.score_a == null || match.score_b == null)
      return 0;
    const { data: picks } = await db
      .from("predictions")
      .select("user_id,predicted_winner,score_a,score_b,guess_180s")
      .eq("match_id", matchId);
    const actual = match.score_a > match.score_b ? "a" : "b";
    const maxed = (picks ?? []).filter(
      (p) =>
        p.predicted_winner === actual &&
        p.score_a === match.score_a &&
        p.score_b === match.score_b &&
        match.total_180s != null &&
        p.guess_180s === match.total_180s,
    );
    if (maxed.length === 0) return 0;
    const { data: admins } = await db
      .from("user_roles")
      .select("user_id")
      .eq("role", "admin")
      .limit(1);
    const posterId = admins?.[0]?.user_id;
    if (!posterId) return 0;
    const done = new Set(
      (await readEvents(db, "max8_post")).map((e) => String(e.sig ?? "")),
    );
    const { data: profiles } = await db.from("profiles").select("id,display_name");
    const nameOf = (id: string) =>
      (profiles ?? []).find((p) => p.id === id)?.display_name ?? "Someone";
    const winner = actual === "a" ? match.player_a : match.player_b;
    let posted = 0;
    for (const p of maxed) {
      const sig = `${match.id}:${p.user_id}:${match.score_a}-${match.score_b}:${match.total_180s}`;
      if (done.has(sig)) continue;
      const content = `🎯 ${nameOf(p.user_id).toUpperCase()} MAXED IT — ${winner} ${match.score_a}–${match.score_b}, ${match.total_180s}×180s. Perfect pick, 8 points! 🔥`;
      const { error } = await (db as AnyDb)
        .from("messages")
        .insert({ user_id: posterId, content, image_path: null });
      if (error) continue;
      await logEvent(db, "max8_post", { sig });
      posted += 1;
    }
    return posted;
  } catch {
    return 0;
  }
}

export type AutoResultSummary = {
  saved: { matchId: string; label: string; score: string; total180s: number }[];
  exceptions: string[];
  pending: string[];
};

/**
 * 1. Auto-results. Candidates: real, unscored, last 48h, plus
 * matches listed up to 12h ahead whose feed result already shows
 * finished (played earlier than the app estimate — Soutar v
 * Crabtree 30 Dec 2026). Two agreeing checks required.
 */
export async function runAutoResults(db: Db, now = new Date()): Promise<AutoResultSummary> {
  const summary: AutoResultSummary = { saved: [], exceptions: [], pending: [] };
  const from = new Date(now.getTime() - 48 * 3600000).toISOString();
  const horizon = new Date(now.getTime() + 12 * 3600000);
  const matches = await fetchMatches(db, from, horizon.toISOString());
  const candidates = matches
    .filter(
      (m) =>
        !isPlaceholder(m) &&
        m.status !== "finished" &&
        m.score_a == null &&
        m.score_b == null &&
        new Date(m.starts_at).getTime() <= horizon.getTime(),
    )
    // Started matches first, then played-early future-listed ones.
    .sort((a, b) => {
      const aStarted = new Date(a.starts_at).getTime() <= now.getTime() ? 0 : 1;
      const bStarted = new Date(b.starts_at).getTime() <= now.getTime() ? 0 : 1;
      return aStarted - bStarted || a.starts_at.localeCompare(b.starts_at);
    })
    .slice(0, 8);
  if (candidates.length === 0) return summary;

  const observations = await readEvents(db, "self_result_observation");
  const exceptionSigs = new Set(
    (await readEvents(db, "self_result_exception")).map((e) => String(e.sig ?? "")),
  );

  for (const m of candidates) {
    const label = `${m.player_a} v ${m.player_b}`;
    const [live, suggestion] = await Promise.all([
      liveScoreFor(m.player_a, m.player_b).catch(() => null),
      suggestResult(m.player_a, m.player_b).catch(() => ({ found: false as const })),
    ]);
    const liveFinished =
      live?.state === "finished" && live.score_a != null && live.score_b != null
        ? { a: live.score_a, b: live.score_b }
        : null;
    const suggested = suggestion.found
      ? { a: suggestion.score_a, b: suggestion.score_b, t: suggestion.total_180s }
      : null;

    if (!liveFinished && !suggested) continue; // still in play / no data

    if (liveFinished && suggested && (liveFinished.a !== suggested.a || liveFinished.b !== suggested.b)) {
      const sig = `${m.id}:${liveFinished.a}-${liveFinished.b}:${suggested.a}-${suggested.b}`;
      const text = `${label}: feed checks disagree (ticker ${liveFinished.a}–${liveFinished.b}, match page ${suggested.a}–${suggested.b}) — left for Marc, no guess made.`;
      summary.exceptions.push(text);
      if (!exceptionSigs.has(sig)) {
        await logEvent(db, "self_result_exception", { sig, matchId: m.id, label, text, at: now.toISOString() });
      }
      continue;
    }

    if (!suggested || suggested.t == null) {
      summary.pending.push(`${label}: finished on feed, waiting for total 180s.`);
      continue;
    }
    if (!resultSane(m, suggested.a, suggested.b, suggested.t)) {
      const sig = `${m.id}:insane:${suggested.a}-${suggested.b}:${suggested.t}`;
      const text = `${label}: feed result ${suggested.a}–${suggested.b}, ${suggested.t}×180s failed sanity checks — left for Marc.`;
      summary.exceptions.push(text);
      if (!exceptionSigs.has(sig)) {
        await logEvent(db, "self_result_exception", { sig, matchId: m.id, label, text, at: now.toISOString() });
      }
      continue;
    }

    // Two agreeing checks: ticker-done + match page, or the same
    // suggestion on two consecutive checks at least 2 minutes apart.
    let agreed = !!liveFinished;
    if (!agreed) {
      const prev = [...observations]
        .reverse()
        .find(
          (o) =>
            o.matchId === m.id &&
            o.a === suggested.a &&
            o.b === suggested.b &&
            o.t === suggested.t,
        );
      const prevAt = prev ? new Date(String(prev.at ?? prev._loggedAt)).getTime() : NaN;
      agreed = Number.isFinite(prevAt) && now.getTime() - prevAt >= 2 * 60000;
      if (!agreed) {
        await logEvent(db, "self_result_observation", {
          matchId: m.id,
          label,
          a: suggested.a,
          b: suggested.b,
          t: suggested.t,
          at: now.toISOString(),
        });
        summary.pending.push(
          `${label}: feed shows ${suggested.a}–${suggested.b}, ${suggested.t}×180s — awaiting second agreeing check.`,
        );
        continue;
      }
    }

    // Conditional update: only an unscored, unfinished row can be
    // auto-saved, so a hand-entered result can never be overwritten
    // even if Marc saves in the same minute.
    const { data: updated, error } = await db
      .from("matches")
      .update({
        score_a: suggested.a,
        score_b: suggested.b,
        status: "finished",
        total_180s: suggested.t,
      })
      .eq("id", m.id)
      .neq("status", "finished")
      .is("score_a", null)
      .is("score_b", null)
      .select("id");
    if (error || !updated || updated.length === 0) continue;

    const logId = `${m.id}:${now.getTime()}`;
    await logEvent(db, "self_auto_result_log", {
      logId,
      matchId: m.id,
      label,
      scoreA: suggested.a,
      scoreB: suggested.b,
      total180s: suggested.t,
      source: suggestion.found ? suggestion.source : "dartsnightly.com",
      at: now.toISOString(),
    });
    summary.saved.push({
      matchId: m.id,
      label,
      score: `${suggested.a}–${suggested.b}`,
      total180s: suggested.t,
    });
    await announceMaxEights(db, m.id);
  }

  if (summary.saved.length > 0) {
    // Unlock next round now both players may be known.
    try {
      const { runBracketRounds } = await import("./darts-sync.server");
      await runBracketRounds(db, undefined, now);
    } catch {
      /* 15-min cron retries */
    }
  }
  return summary;
}

/** Undo one auto-saved result — only if it still holds those values. */
export async function undoAutoResult(db: Db, logId: string) {
  const logs = await readEvents(db, "self_auto_result_log");
  const entry = logs.find((e) => e.logId === logId);
  if (!entry) return { ok: false, message: "Auto-save log entry not found" };
  const undone = new Set(
    (await readEvents(db, "self_auto_result_undo")).map((e) => String(e.logId ?? "")),
  );
  if (undone.has(logId)) return { ok: false, message: "Already undone" };
  const { data: updated, error } = await db
    .from("matches")
    .update({ status: "upcoming", score_a: null, score_b: null, total_180s: null })
    .eq("id", String(entry.matchId))
    .eq("status", "finished")
    .eq("score_a", Number(entry.scoreA))
    .eq("score_b", Number(entry.scoreB))
    .eq("total_180s", Number(entry.total180s))
    .select("id");
  if (error || !updated || updated.length === 0) {
    return {
      ok: false,
      message: "Result has been changed since the auto-save — undo refused, fix it by hand in Archive if needed.",
    };
  }
  await logEvent(db, "self_auto_result_undo", { logId, at: new Date().toISOString() });
  return { ok: true, message: `Auto-result undone: ${String(entry.label)} is back to Needs Score.` };
}

export type AutoTickerSummary = { published: string[]; skipped: string[] };

/**
 * 2. Auto-ticker: all real matches on a calendar day finished =>
 * publish once for that day. Days before switch-on never back-fill.
 * If Marc already published a ticker after the day's last match
 * started, automation stands down for that day.
 */
export async function runAutoTicker(db: Db, now = new Date()): Promise<AutoTickerSummary> {
  const summary: AutoTickerSummary = { published: [], skipped: [] };
  const from = new Date(now.getTime() - 3 * 86400000).toISOString();
  const to = new Date(now.getTime() + 86400000).toISOString();
  const matches = (await fetchMatches(db, from, to)).filter((m) => !isPlaceholder(m));
  const byDay = new Map<string, MatchRow[]>();
  for (const m of matches) {
    const day = londonDayKey(m.starts_at);
    byDay.set(day, [...(byDay.get(day) ?? []), m]);
  }
  const doneDays = new Set(
    (await readEvents(db, "self_auto_ticker_log")).map((e) => String(e.day ?? "")),
  );

  for (const [day, dayMatches] of [...byDay.entries()].sort()) {
    if (day < AUTO_TICKER_EPOCH_DAY || doneDays.has(day)) continue;
    if (dayMatches.length === 0) continue;
    if (!dayMatches.every((m) => m.status === "finished")) continue;
    const lastStart = Math.max(...dayMatches.map((m) => new Date(m.starts_at).getTime()));
    if (lastStart > now.getTime()) continue;

    // Marc beat us to it? A ticker published after the last match
    // started counts as the day's ticker — stand down.
    const { data: news } = await db
      .from("news_updates")
      .select("id, created_at")
      .gte("created_at", new Date(lastStart).toISOString())
      .order("created_at", { ascending: false })
      .limit(1);
    if (news && news.length > 0) {
      await logEvent(db, "self_auto_ticker_log", {
        day,
        skipped: "manual ticker already published",
        at: now.toISOString(),
      });
      summary.skipped.push(day);
      continue;
    }

    const { buildTickerDraft } = await import("./ticker.server");
    const { draft } = await buildTickerDraft(db, Number(day.replace(/-/g, "")) % 4);
    const message = draft.slice(0, 500);
    const { data: inserted, error } = await db
      .from("news_updates")
      .insert({ message })
      .select("id")
      .single();
    if (error || !inserted) continue;
    await logEvent(db, "self_auto_ticker_log", {
      day,
      newsId: inserted.id,
      message,
      at: now.toISOString(),
    });
    summary.published.push(day);
  }
  return summary;
}

export type HealingReport = {
  at: string;
  fixed: string[];
  exceptions: string[];
  summary: string;
};

/**
 * 5. Nightly self-healing audit. Safe auto-fixes only:
 *  - both-players-known placeholders unlocked (strip "Winner: ")
 *  - duplicate with no predictions archived (never deleted);
 *    duplicates carrying picks on both sides = exception
 *  - time auto-correct run (its own safeguards apply)
 * Everything else is reported, not guessed.
 */
export async function runSelfHealing(db: Db, now = new Date()): Promise<HealingReport> {
  const fixed: string[] = [];
  const exceptions: string[] = [];
  const from = new Date(now.getTime() - 14 * 86400000).toISOString();
  const to = new Date(now.getTime() + 21 * 86400000).toISOString();
  const matches = await fetchMatches(db, from, to);
  const real = matches.filter((m) => !isPlaceholder(m));

  // Feed health.
  let feedOk = false;
  try {
    const items = await fetchTickerItems();
    feedOk = items.length > 0;
    if (!feedOk) exceptions.push("Free feed returned no ticker items — live scores/auto-results paused until it recovers.");
  } catch {
    exceptions.push("Free feed check failed — live scores/auto-results paused until it recovers.");
  }

  // Bracket build/unlock, then both-known placeholder strip.
  try {
    const { runBracketRounds } = await import("./darts-sync.server");
    const bracket = await runBracketRounds(db, undefined, now);
    if (bracket.unlocked > 0) fixed.push(`${bracket.unlocked} next-round match(es) unlocked — both players known.`);
    if (bracket.created > 0) fixed.push(`${bracket.created} locked next-round placeholder(s) built.`);
  } catch {
    exceptions.push("Bracket round check failed — will retry on the 15-minute cron.");
  }
  for (const m of matches) {
    const a = /^winner:\s*(.+)$/i.exec(m.player_a.trim());
    const b = /^winner:\s*(.+)$/i.exec(m.player_b.trim());
    if (a && b && m.status !== "finished") {
      const { error } = await db
        .from("matches")
        .update({ player_a: a[1]!.trim(), player_b: b[1]!.trim() })
        .eq("id", m.id)
        .eq("player_a", m.player_a)
        .eq("player_b", m.player_b);
      if (!error) fixed.push(`Unlocked ${a[1]!.trim()} v ${b[1]!.trim()} — both players known, picks open.`);
    }
  }

  // Duplicates (variant-tolerant, same tournament, ±3 days).
  const upcoming = real.filter((m) => m.status !== "finished");
  const seenPairs = new Set<string>();
  for (let i = 0; i < upcoming.length; i++) {
    for (let j = i + 1; j < upcoming.length; j++) {
      const x = upcoming[i]!;
      const y = upcoming[j]!;
      if (!isSameFixture(x, y)) continue;
      const pairKey = [x.id, y.id].sort().join(":");
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      const [{ count: cx }, { count: cy }] = await Promise.all([
        db.from("predictions").select("id", { count: "exact", head: true }).eq("match_id", x.id),
        db.from("predictions").select("id", { count: "exact", head: true }).eq("match_id", y.id),
      ]);
      const label = `${x.player_a} v ${x.player_b}`;
      if ((cx ?? 0) === 0 && (cy ?? 0) > 0) {
        const { error } = await db.from("matches").update({ archived: true }).eq("id", x.id);
        if (!error) fixed.push(`Duplicate ${label} with no picks archived (picks kept on the surviving fixture).`);
      } else if ((cy ?? 0) === 0 && (cx ?? 0) > 0) {
        const { error } = await db.from("matches").update({ archived: true }).eq("id", y.id);
        if (!error) fixed.push(`Duplicate ${label} with no picks archived (picks kept on the surviving fixture).`);
      } else {
        exceptions.push(
          `Duplicate fixture ${label} carries picks on both copies (${cx ?? 0} + ${cy ?? 0}) — needs Marc to merge by hand, nothing deleted.`,
        );
      }
    }
  }

  // Missing results older than 12 hours.
  for (const m of real) {
    const start = new Date(m.starts_at).getTime();
    if (m.status !== "finished" && now.getTime() - start > 12 * 3600000) {
      exceptions.push(
        `Missing result: ${m.player_a} v ${m.player_b} (${m.round ?? m.tournament ?? "match"}, started ${m.starts_at.slice(0, 16).replace("T", " ")}) still unscored after 12h.`,
      );
    }
  }

  // Time drift via existing auto-correct safeguards.
  try {
    const { runTimeAutoCorrect } = await import("./time-autocorrect.server");
    const times = await runTimeAutoCorrect(db, { force: true });
    for (const c of times.changes) fixed.push(`Start time corrected: ${c.label}.`);
  } catch {
    exceptions.push("Start-time auto-correct check failed in healing run.");
  }

  // Prediction counts for the next match day (counts only).
  const future = real
    .filter((m) => m.status !== "finished" && new Date(m.starts_at).getTime() > now.getTime())
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  let countsLine = "No upcoming fixtures.";
  if (future.length) {
    const day = londonDayKey(future[0]!.starts_at);
    const dayMatches = future.filter((m) => londonDayKey(m.starts_at) === day);
    const ids = dayMatches.map((m) => m.id);
    const { data: profiles } = await db
      .from("profiles")
      .select("id, display_name")
      .eq("is_active", true);
    const done = new Set<string>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data: rows } = await db
        .from("predictions")
        .select("match_id, user_id")
        .in("match_id", ids.slice(i, i + 100));
      for (const r of rows ?? []) done.add(`${r.user_id}:${r.match_id}`);
    }
    countsLine =
      `Next match day ${day}: ` +
      (profiles ?? [])
        .map(
          (p) =>
            `${p.display_name ?? "Player"} ${ids.filter((id) => done.has(`${p.id}:${id}`)).length}/${ids.length}`,
        )
        .join(", ") +
      ".";
  }

  const summary =
    `🩺 Self-healing ${now.toISOString().slice(0, 16).replace("T", " ")} — feed ${feedOk ? "OK" : "DOWN"}. ` +
    (fixed.length ? `Fixed: ${fixed.join(" ")} ` : "Nothing needed fixing. ") +
    countsLine +
    (exceptions.length ? ` ⚠️ Needs Marc: ${exceptions.join(" ")}` : " No exceptions.");

  const report: HealingReport = { at: now.toISOString(), fixed, exceptions, summary };
  await logEvent(db, "self_healing_report", report);
  return report;
}

export type SelfRunningSummary = {
  ran: boolean;
  changed: number;
  autoResults: AutoResultSummary;
  autoTicker: AutoTickerSummary;
  healing: HealingReport | null;
  note: string;
};

/**
 * Main entry: app loads (throttled 3 min across all phones), the
 * 15-minute cron and Admin "Run now" (force). Healing runs nightly
 * via daily sync, or when forceHealing is set.
 */
export async function runSelfRunning(
  db: Db,
  opts: { force?: boolean; forceHealing?: boolean; now?: Date } = {},
): Promise<SelfRunningSummary> {
  const now = opts.now ?? new Date();
  const empty: SelfRunningSummary = {
    ran: false,
    changed: 0,
    autoResults: { saved: [], exceptions: [], pending: [] },
    autoTicker: { published: [], skipped: [] },
    healing: null,
    note: "throttled",
  };
  if (!opts.force) {
    const { data } = await db
      .from("api_usage_log")
      .select("logged_at")
      .eq("job", "self_running_check")
      .order("logged_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const last = data?.logged_at ? new Date(data.logged_at).getTime() : NaN;
    if (Number.isFinite(last) && now.getTime() - last < THROTTLE_MS) return empty;
  }
  await logEvent(db, "self_running_check", { at: now.toISOString() });

  const toggles = await selfRunningToggles(db);
  const autoResults = toggles.autoResults
    ? await runAutoResults(db, now).catch(() => empty.autoResults)
    : empty.autoResults;
  const autoTicker = toggles.autoTicker
    ? await runAutoTicker(db, now).catch(() => empty.autoTicker)
    : empty.autoTicker;
  const healing =
    opts.forceHealing && toggles.selfHealing
      ? await runSelfHealing(db, now).catch(() => null)
      : null;

  return {
    ran: true,
    changed: autoResults.saved.length + autoTicker.published.length + (healing?.fixed.length ?? 0),
    autoResults,
    autoTicker,
    healing,
    note: "ok",
  };
}

export async function selfRunningAdminState(db: Db) {
  const [toggles, resultLogs, undoLogs, exceptionLogs, tickerLogs, healingLogs, checks] =
    await Promise.all([
      selfRunningToggles(db),
      readEvents(db, "self_auto_result_log"),
      readEvents(db, "self_auto_result_undo"),
      readEvents(db, "self_result_exception"),
      readEvents(db, "self_auto_ticker_log"),
      readEvents(db, "self_healing_report"),
      readEvents(db, "self_running_check"),
    ]);
  const undone = new Set(undoLogs.map((e) => String(e.logId ?? "")));
  const deletedTickers = new Set(
    (await readEvents(db, "self_auto_ticker_deleted")).map((e) => String(e.newsId ?? "")),
  );
  return {
    toggles,
    lastCheck: checks.length ? String(checks[checks.length - 1]!.at ?? checks[checks.length - 1]!._loggedAt) : null,
    autoResults: resultLogs
      .slice(-12)
      .reverse()
      .map((e) => ({
        logId: String(e.logId ?? ""),
        label: String(e.label ?? ""),
        score: `${e.scoreA}–${e.scoreB}`,
        total180s: Number(e.total180s ?? 0),
        at: String(e.at ?? e._loggedAt ?? ""),
        undone: undone.has(String(e.logId ?? "")),
      })),
    exceptions: exceptionLogs
      .slice(-8)
      .reverse()
      .map((e) => ({ text: String(e.text ?? ""), at: String(e.at ?? e._loggedAt ?? "") })),
    autoTickers: tickerLogs
      .filter((e) => e.newsId)
      .slice(-8)
      .reverse()
      .map((e) => ({
        day: String(e.day ?? ""),
        newsId: String(e.newsId ?? ""),
        message: String(e.message ?? ""),
        at: String(e.at ?? e._loggedAt ?? ""),
        deleted: deletedTickers.has(String(e.newsId ?? "")),
      })),
    healing: healingLogs.length
      ? (healingLogs[healingLogs.length - 1] as unknown as HealingReport)
      : null,
  };
}

export async function deleteAutoTicker(db: Db, newsId: string) {
  const { error } = await db.from("news_updates").delete().eq("id", newsId);
  if (error) return { ok: false, message: "Could not delete that ticker" };
  await logEvent(db, "self_auto_ticker_deleted", { newsId, at: new Date().toISOString() });
  return { ok: true, message: "Auto-ticker deleted" };
}

export async function editAutoTicker(db: Db, newsId: string, message: string) {
  const text = message.trim().slice(0, 500);
  if (!text) return { ok: false, message: "Ticker cannot be empty" };
  const { data, error } = await db
    .from("news_updates")
    .update({ message: text })
    .eq("id", newsId)
    .select("id");
  if (error || !data || data.length === 0)
    return { ok: false, message: "Ticker not found (already deleted?)" };
  await logEvent(db, "self_auto_ticker_edited", { newsId, message: text, at: new Date().toISOString() });
  return { ok: true, message: "Auto-ticker updated" };
}

// Re-exported for tests / sanity checks.
export { playersMatch };
