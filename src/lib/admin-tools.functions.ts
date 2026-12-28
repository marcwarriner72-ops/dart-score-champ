import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Admin tools (Marc, 25 Dec 2026):
 *  11. Who's still to predict — COUNTS ONLY per player for upcoming
 *      unlocked fixtures. No pick details ever leave the server.
 *  15. One-tap backup — whole league data as JSON. Auth credentials,
 *      password hashes and tokens are never included; profiles are
 *      id / display name / avatar path / active flag only.
 * Both are admin-gated server-side (has_role RPC), same as join code.
 */

async function requireAdmin(context: {
  supabase: {
    rpc: (
      fn: string,
      args: Record<string, unknown>,
    ) => PromiseLike<{ data: unknown; error: unknown }>;
  };
  userId: string;
}) {
  const { data: isAdmin, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (error || !isAdmin) throw new Error("Admins only");
}

const isPlaceholder = (a: string, b: string) => /^winner/i.test(a) || /^winner/i.test(b);

/** Europe/London calendar day key, e.g. 2026-12-27. */
function londonDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

export type StillToPredictDay = {
  day: string;
  label: string;
  tournament: string;
  round: string;
  total: number;
  firstLock: string;
  counts: { name: string; done: number; total: number }[];
  fixtures: { startsAt: string; a: string; b: string }[];
};

/** Admin-only: prediction COUNTS per player, grouped by match day. */
export const getStillToPredict = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const nowIso = new Date().toISOString();

    const { data: matchRows, error: mErr } = await supabaseAdmin
      .from("matches")
      .select("id, player_a, player_b, tournament, round, starts_at, status, archived")
      .gt("starts_at", nowIso)
      .neq("status", "finished")
      .order("starts_at", { ascending: true })
      .limit(200);
    if (mErr) throw new Error("Could not load fixtures");
    const upcoming = (matchRows ?? []).filter(
      (m) => !m.archived && !isPlaceholder(m.player_a, m.player_b),
    );

    const { data: profileRows, error: pErr } = await supabaseAdmin
      .from("profiles")
      .select("id, display_name, is_active")
      .eq("is_active", true);
    if (pErr) throw new Error("Could not load players");
    const players = (profileRows ?? []).slice().sort((a, b) =>
      String(a.display_name).localeCompare(String(b.display_name)),
    );

    const ids = upcoming.map((m) => m.id);
    const doneByUserMatch = new Set<string>();
    if (ids.length) {
      // Counts only: match_id + user_id, never the pick itself.
      for (let i = 0; i < ids.length; i += 100) {
        const { data: predRows, error: prErr } = await supabaseAdmin
          .from("predictions")
          .select("match_id, user_id")
          .in("match_id", ids.slice(i, i + 100));
        if (prErr) throw new Error("Could not load prediction counts");
        for (const p of predRows ?? []) doneByUserMatch.add(`${p.user_id}:${p.match_id}`);
      }
    }

    const byDay = new Map<string, typeof upcoming>();
    for (const m of upcoming) {
      const day = londonDay(m.starts_at);
      byDay.set(day, [...(byDay.get(day) ?? []), m]);
    }

    const days: StillToPredictDay[] = [...byDay.entries()].slice(0, 7).map(([day, ms]) => ({
      day,
      label: new Date(ms[0]!.starts_at).toLocaleDateString("en-GB", {
        timeZone: "Europe/London",
        weekday: "short",
        day: "numeric",
        month: "short",
      }),
      tournament: ms[0]!.tournament ?? "",
      round: ms[0]!.round ?? "",
      total: ms.length,
      firstLock: ms[0]!.starts_at,
      counts: players.map((p) => ({
        name: p.display_name ?? "Player",
        done: ms.filter((m) => doneByUserMatch.has(`${p.id}:${m.id}`)).length,
        total: ms.length,
      })),
      fixtures: ms.map((m) => ({ startsAt: m.starts_at, a: m.player_a, b: m.player_b })),
    }));

    const overall = players.map((p) => ({
      name: p.display_name ?? "Player",
      done: upcoming.filter((m) => doneByUserMatch.has(`${p.id}:${m.id}`)).length,
      total: upcoming.length,
    }));

    return { days, overall, upcomingTotal: upcoming.length };
  });

async function fetchAll(
  supabaseAdmin: {
    from: (t: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
  },
  table: string,
  columns: string,
  orderBy?: string,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    let q = supabaseAdmin.from(table).select(columns).range(from, from + 999);
    if (orderBy) q = q.order(orderBy, { ascending: true });
    const { data, error } = await q;
    if (error) throw new Error(`Backup failed reading ${table}`);
    rows.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

/** Admin-only: full league backup (no credentials, ever). */
export const getLeagueBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [matches, predictions, profiles, news, roles, pdcPlayers] = await Promise.all([
      fetchAll(supabaseAdmin, "matches", "*", "starts_at"),
      fetchAll(supabaseAdmin, "predictions", "*", "created_at"),
      // Profiles: identity/display only — no auth data exists here, and
      // we deliberately leave out bio/personal fields.
      fetchAll(supabaseAdmin, "profiles", "id, display_name, avatar_url, is_active, created_at"),
      fetchAll(supabaseAdmin, "news_updates", "id, message, created_at", "created_at"),
      fetchAll(supabaseAdmin, "user_roles", "user_id, role"),
      fetchAll(supabaseAdmin, "pdc_players", "*"),
    ]);

    const { data: codeRow } = await supabaseAdmin
      .from("api_usage_log")
      .select("mode")
      .eq("job", "join_code")
      .order("logged_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    return {
      backup: {
        app: "Darts Predictor League",
        exported_at: new Date().toISOString(),
        note: "League data backup. Contains no passwords, tokens or auth credentials.",
        join_code: codeRow?.mode ?? "LADS180",
        counts: {
          matches: matches.length,
          predictions: predictions.length,
          profiles: profiles.length,
          news_updates: news.length,
        },
        matches,
        predictions,
        profiles,
        news_updates: news,
        user_roles: roles,
        pdc_players: pdcPlayers,
      },
    };
  });

/**
 * Auto-ticker (Marc, 27 Dec 2026): Admin button generates a draft
 * ticker from live data — latest day recap, standings, shocks,
 * max-8s, lone-wolf exacts, next session and who's still to predict
 * (COUNTS ONLY; unstarted pick details never leave the server).
 * Two-step by design: generate fills an editable preview, and only
 * Marc's separate Publish tap inserts into news_updates.
 */

type TickerMatch = {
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
  archived: boolean | null;
};

type TickerPick = {
  match_id: string;
  user_id: string;
  predicted_winner: string;
  score_a: number;
  score_b: number;
  guess_180s: number | null;
};

const LAD_SHORT: Record<string, string> = {
  "Marc Allah Warriner": "Marc",
  "Board Bomber Bradwell": "Neil",
  JOSH: "Josh",
};
const ladName = (n: string | null) => LAD_SHORT[n ?? ""] ?? n ?? "Player";

/** Surname for ticker brevity, keeping van/de prefixes. */
function surname(full: string): string {
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) return full;
  if (parts[parts.length - 1] === "Smith") return full; // Ross Smith vs Raymond Smith
  const prev = parts[parts.length - 2]!.toLowerCase();
  if (["van", "von", "de", "der"].includes(prev)) return parts.slice(-2).join(" ");
  return parts[parts.length - 1]!;
}

function pickPoints(m: TickerMatch, p: TickerPick): number {
  if (m.score_a == null || m.score_b == null) return 0;
  const actual = m.score_a > m.score_b ? "a" : "b";
  const bonus = m.total_180s != null && p.guess_180s === m.total_180s ? 5 : 0;
  if (p.predicted_winner !== actual) return bonus;
  return (p.score_a === m.score_a && p.score_b === m.score_b ? 3 : 1) + bonus;
}

const londonTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
  });
const londonDayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
  });

const OPENERS = [
  "🎯 TICKER TIME, you sex gods!",
  "🎯 BREAKING from the oche!",
  "🎯 The ticker has spoken!",
  "🎯 Arrows update, lads!",
];
const CLOSERS = [
  "Good luck, you sex gods! 🎯",
  "May your treble 20s be ever in your favour! 🎯",
  "No crying to Tina Top-Heavy afterwards! 🎯",
  "Get them in, no excuses! 🎯",
];

/** Admin-only: generate (never publish) a draft ticker, max 500 chars. */
export const generateTickerDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ seed: z.number().int().min(0).max(999).default(0) }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const seed = data.seed;
    const now = new Date();
    const todayKey = londonDay(now.toISOString());

    const [matchRows, profileRows, pdcRows] = await Promise.all([
      fetchAll(
        supabaseAdmin,
        "matches",
        "id, player_a, player_b, tournament, round, starts_at, status, score_a, score_b, total_180s, archived",
        "starts_at",
      ) as Promise<TickerMatch[]>,
      fetchAll(supabaseAdmin, "profiles", "id, display_name, is_active") as Promise<
        { id: string; display_name: string | null; is_active: boolean }[]
      >,
      fetchAll(supabaseAdmin, "pdc_players", "name, merit_ranking") as Promise<
        { name: string; merit_ranking: number | null }[]
      >,
    ]);
    const players = profileRows.filter((p) => p.is_active);
    const nameOf = new Map(players.map((p) => [p.id, ladName(p.display_name)]));
    const rankOf = new Map(
      pdcRows.filter((r) => r.merit_ranking != null).map((r) => [r.name, r.merit_ranking!]),
    );

    const real = matchRows.filter((m) => !m.archived && !isPlaceholder(m.player_a, m.player_b));
    const upcoming = real.filter(
      (m) => m.status !== "finished" && new Date(m.starts_at).getTime() > now.getTime(),
    );
    const finishedAll = real.filter((m) => m.status === "finished");
    // Focus tournament: next fixture's, else the latest finished one's.
    const tournament =
      upcoming[0]?.tournament ?? finishedAll[finishedAll.length - 1]?.tournament ?? "";
    const tour = real.filter((m) => (m.tournament ?? "") === tournament);
    const finished = tour.filter((m) => m.status === "finished");
    const tourUpcoming = tour.filter(
      (m) => m.status !== "finished" && new Date(m.starts_at).getTime() > now.getTime(),
    );

    // Day numbering across the tournament's match days.
    const dayKeys = [...new Set(tour.map((m) => londonDay(m.starts_at)))].sort();
    const dayNo = (key: string) => dayKeys.indexOf(key) + 1;

    // Picks for finished matches (grading) — details stay server-side,
    // only aggregates/names of scorers reach the draft.
    const finishedIds = new Set(finished.map((m) => m.id));
    const picks = (
      (await fetchAll(
        supabaseAdmin,
        "predictions",
        "match_id, user_id, predicted_winner, score_a, score_b, guess_180s",
        "created_at",
      )) as TickerPick[]
    ).filter((p) => finishedIds.has(p.match_id));
    const picksByMatch = new Map<string, TickerPick[]>();
    for (const p of picks) picksByMatch.set(p.match_id, [...(picksByMatch.get(p.match_id) ?? []), p]);

    const standings = new Map<string, number>(players.map((p) => [p.id, 0]));
    for (const m of finished)
      for (const p of picksByMatch.get(m.id) ?? [])
        standings.set(p.user_id, (standings.get(p.user_id) ?? 0) + pickPoints(m, p));
    const table = [...standings.entries()]
      .map(([id, pts]) => ({ name: nameOf.get(id) ?? "Player", pts }))
      .sort((a, b) => b.pts - a.pts);

    // Latest day with results; mid-session if today has more to come.
    const finishedDays = [...new Set(finished.map((m) => londonDay(m.starts_at)))].sort();
    const latestDay = finishedDays[finishedDays.length - 1];
    const latestMatches = latestDay
      ? finished.filter((m) => londonDay(m.starts_at) === latestDay)
      : [];
    const todayUnfinished = tour.filter(
      (m) => londonDay(m.starts_at) === todayKey && m.status !== "finished",
    );
    const midSession = latestDay === todayKey && todayUnfinished.length > 0;

    const dayPts = new Map<string, number>(players.map((p) => [p.id, 0]));
    for (const m of latestMatches)
      for (const p of picksByMatch.get(m.id) ?? [])
        dayPts.set(p.user_id, (dayPts.get(p.user_id) ?? 0) + pickPoints(m, p));
    const dayTable = [...dayPts.entries()]
      .map(([id, pts]) => ({ name: nameOf.get(id) ?? "Player", pts }))
      .sort((a, b) => b.pts - a.pts);

    // Shocks, max-8s and lone-wolf exacts from the latest day.
    const shocks: { text: string; diff: number }[] = [];
    const max8: string[] = [];
    const loneWolves: string[] = [];
    for (const m of latestMatches) {
      if (m.score_a == null || m.score_b == null) continue;
      const winner = m.score_a > m.score_b ? m.player_a : m.player_b;
      const loser = m.score_a > m.score_b ? m.player_b : m.player_a;
      const wScore = Math.max(m.score_a, m.score_b);
      const lScore = Math.min(m.score_a, m.score_b);
      const wRank = rankOf.get(winner);
      const lRank = rankOf.get(loser);
      const diff = (wRank ?? 999) - (lRank ?? 999);
      if ((lRank != null && diff >= 20) || (wRank == null && lRank != null && lRank <= 32)) {
        shocks.push({
          diff,
          text:
            lScore === 0
              ? `${surname(winner)} whitewashed ${surname(loser)} ${wScore}–0`
              : `${surname(winner)} dumped out ${surname(loser)} ${wScore}–${lScore}`,
        });
      }
      const mp = picksByMatch.get(m.id) ?? [];
      for (const p of mp)
        if (pickPoints(m, p) === 8) max8.push(nameOf.get(p.user_id) ?? "Player");
      const exacts = mp.filter((p) => p.score_a === m.score_a && p.score_b === m.score_b);
      if (exacts.length === 1)
        loneWolves.push(
          `${nameOf.get(exacts[0]!.user_id) ?? "Player"} alone called ${surname(winner)} ${wScore}–${lScore}`,
        );
    }
    shocks.sort((a, b) => b.diff - a.diff);

    // Next session (next match day with upcoming fixtures).
    const nextDay = tourUpcoming.length ? londonDay(tourUpcoming[0]!.starts_at) : null;
    const nextMatches = nextDay
      ? tourUpcoming.filter((m) => londonDay(m.starts_at) === nextDay)
      : [];
    // Counts only for the next session — never pick details.
    let stillText = "";
    if (nextMatches.length) {
      const ids = nextMatches.map((m) => m.id);
      const done = new Set<string>();
      for (let i = 0; i < ids.length; i += 100) {
        const { data: rows, error } = await supabaseAdmin
          .from("predictions")
          .select("match_id, user_id")
          .in("match_id", ids.slice(i, i + 100));
        if (error) throw new Error("Could not load prediction counts");
        for (const r of rows ?? []) done.add(`${r.user_id}:${r.match_id}`);
      }
      const missing = players
        .map((p) => ({
          name: ladName(p.display_name),
          done: ids.filter((id) => done.has(`${p.id}:${id}`)).length,
          total: ids.length,
        }))
        .filter((c) => c.done < c.total);
      stillText = missing.length
        ? `Still to predict: ${missing.map((c) => `${c.name} ${c.done}/${c.total}`).join(", ")} — get them in!`
        : "All picks in — no excuses now!";
    }

    // Compose: essential parts first, colour added while it fits 500.
    const parts: { text: string; essential: boolean }[] = [];
    const opener = OPENERS[seed % OPENERS.length]!;
    if (midSession && latestDay) {
      parts.push({
        essential: true,
        text: `${opener} Day ${dayNo(latestDay)} so far: ${dayTable.map((r) => `${r.name} ${r.pts}`).join(", ")}.`,
      });
      parts.push({
        essential: true,
        text: `${todayUnfinished.length} match${todayUnfinished.length === 1 ? "" : "es"} still to come today.`,
      });
    } else if (latestDay) {
      const top = dayTable[0];
      const tied = dayTable.filter((r) => r.pts === top?.pts).length > 1;
      parts.push({
        essential: true,
        text: `${opener} Day ${dayNo(latestDay)} done — ${tied ? "honours shared" : `${top?.name} took the day`} (${dayTable.map((r) => `${r.name} ${r.pts}`).join(", ")}).`,
      });
    } else {
      parts.push({ essential: true, text: `${opener} ${tournament || "Darts"} is upon us!` });
    }

    if (finished.length && table.length > 1) {
      const gap = table[0]!.pts - table[1]!.pts;
      parts.push({
        essential: true,
        text: `League: ${table.map((r) => `${r.name} ${r.pts}`).join(", ")}${gap > 0 ? ` — ${table[0]!.name} leads by ${gap}` : " — level at the top"}.`,
      });
    }
    if (shocks.length)
      parts.push({
        essential: false,
        text: `Shocks: ${shocks.slice(0, 2).map((s) => s.text).join("; ")}.`,
      });
    if (max8.length)
      parts.push({
        essential: false,
        text: `Max-8 club: ${[...new Set(max8)].join(", ")} 🎯`,
      });
    if (loneWolves.length)
      parts.push({ essential: false, text: `🐺 Lone wolf: ${loneWolves[0]}.` });

    if (nextMatches.length && nextDay) {
      const first = nextMatches[0]!;
      const last = nextMatches[nextMatches.length - 1]!;
      const when =
        nextDay === todayKey ? "Today" : londonDayLabel(first.starts_at);
      parts.push({
        essential: true,
        text: `${when} Day ${dayNo(nextDay)}${first.round ? ` (${first.round})` : ""}: ${nextMatches.length} match${nextMatches.length === 1 ? "" : "es"}, first lock ${londonTime(first.starts_at)} ${surname(first.player_a)} v ${surname(first.player_b)}${last.id !== first.id ? `, ${surname(last.player_a)} v ${surname(last.player_b)} closes it ${londonTime(last.starts_at)}` : ""}.`,
      });
      if (stillText) parts.push({ essential: false, text: stillText });
    }
    parts.push({ essential: false, text: CLOSERS[seed % CLOSERS.length]! });

    let draft = "";
    for (const part of parts) {
      const candidate = draft ? `${draft} ${part.text}` : part.text;
      if (part.essential || candidate.length <= 500) draft = candidate;
    }
    if (draft.length > 500) draft = `${draft.slice(0, 497).trimEnd()}…`;

    return { draft, characters: draft.length };
  });

/** Admin-only: publish Marc's approved ticker text to news_updates. */
export const publishTicker = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ message: z.string().trim().min(1).max(500) }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("news_updates")
      .insert({ message: data.message });
    if (error) throw new Error("Could not publish ticker");
    return { ok: true };
  });
