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

/** Admin-only: generate (never publish) a draft ticker, max 500 chars. */
export const generateTickerDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ seed: z.number().int().min(0).max(999).default(0) }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { buildTickerDraft } = await import("@/lib/ticker.server");
    return buildTickerDraft(supabaseAdmin, data.seed);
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
