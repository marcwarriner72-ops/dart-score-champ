import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Live scores trial (Marc, 27 Dec 2026): free dartsnightly.com feed,
 * one shared cached server check a minute, only while a match is in
 * its playing window. Read-only — results are still entered by Marc.
 * Admin off switch stored in api_usage_log (job = "live_scores",
 * mode on/off, latest row wins, default ON for the trial), same
 * pattern as the join code.
 */

const WINDOW_MS = 5 * 60 * 60 * 1000;

async function liveScoresEnabled(): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("api_usage_log")
      .select("mode")
      .eq("job", "live_scores")
      .order("logged_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data?.mode) return true; // default ON for the trial
    return data.mode !== "off";
  } catch {
    return true;
  }
}

/**
 * Signed-in players: live scores for fixtures in their playing window.
 * Silent-fail by design — any problem returns an empty map and the
 * app shows nothing, never an error.
 */
export const getLiveScores = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      fixtures: z
        .array(
          z.object({
            id: z.string().min(1).max(64),
            player_a: z.string().min(1).max(80),
            player_b: z.string().min(1).max(80),
            starts_at: z.string().min(1).max(40),
          }),
        )
        .max(6),
    }),
  )
  .handler(async ({ data }) => {
    const empty = { enabled: true, scores: {} as Record<string, unknown> };
    try {
      if (!(await liveScoresEnabled())) return { enabled: false, scores: {} };
      const now = Date.now();
      // Server-side window check: only started, same-session fixtures
      // ever trigger a fetch to the source.
      const inWindow = data.fixtures.filter((f) => {
        const start = new Date(f.starts_at).getTime();
        return Number.isFinite(start) && start <= now && now - start <= WINDOW_MS;
      });
      if (inWindow.length === 0) return empty;
      const { liveScoreFor } = await import("@/lib/live-scores.server");
      const scores: Record<string, unknown> = {};
      for (const f of inWindow) {
        scores[f.id] = await liveScoreFor(f.player_a, f.player_b);
      }
      return { enabled: true, scores };
    } catch {
      return empty;
    }
  });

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

/** Admin-only: is the live-scores trial switched on? */
export const getLiveScoresToggle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    return { enabled: await liveScoresEnabled() };
  });

/** Admin-only: kill switch — off stops all fetching instantly. */
export const setLiveScoresToggle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ enabled: z.boolean() }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("api_usage_log")
      .insert({ job: "live_scores", mode: data.enabled ? "on" : "off", calls: 0 });
    if (error) throw new Error("Could not save the live scores switch");
    return { enabled: data.enabled };
  });
