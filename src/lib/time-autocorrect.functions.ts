import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Start-time auto-correct (Marc, 27 Dec 2026): corrects estimated
 * lock times from the free feed's listed UK start times. Triggered
 * on Dashboard/Admin load (throttled server-side to one check per
 * 3 minutes across all phones) and by the 15-minute cron. Rules and
 * safeguards live in time-autocorrect.server.ts.
 */

async function adminDb() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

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

/**
 * Signed-in players: run throttled checks (Dashboard load). Silent
 * by design — returns how many fixtures changed so the client can
 * refresh; never errors at the user. Bracket unlocks run first
 * (Marc, 29 Dec 2026: both players known = picks open), then time
 * auto-correct can refine any newly unlocked estimated start.
 */
export const runTimeAutoCorrectCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    try {
      const db = await adminDb();
      const { runBracketRoundsThrottled } = await import("@/lib/darts-sync.server");
      const bracket = await runBracketRoundsThrottled(db).catch(() => null);
      const { runTimeAutoCorrect } = await import("@/lib/time-autocorrect.server");
      const summary = await runTimeAutoCorrect(db);
      const bracketChanged = bracket
        ? bracket.created + bracket.updated + bracket.unlocked
        : 0;
      // Self-running pack (Marc, 29 Dec 2026): auto-results +
      // auto-ticker on app load, throttled server-side. Silent.
      let selfChanged = 0;
      try {
        const { runSelfRunning } = await import("@/lib/self-running.server");
        const r = await runSelfRunning(db);
        selfChanged = r.changed;
      } catch {
        /* silent */
      }
      return { changed: summary.changes.length + bracketChanged + selfChanged };
    } catch {
      return { changed: 0 };
    }
  });

/** Admin-only: toggle state, change log, last check. Also runs a
 *  throttled check so opening Admin freshens times. */
export const getTimeAutoCorrectAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { runTimeAutoCorrect, timeAutoCorrectAdminState } = await import(
      "@/lib/time-autocorrect.server"
    );
    await runTimeAutoCorrect(db).catch(() => null);
    return timeAutoCorrectAdminState(db);
  });

/** Admin-only: force a check now (bypasses the 3-minute throttle). */
export const checkTimeAutoCorrectNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { runTimeAutoCorrect, timeAutoCorrectAdminState } = await import(
      "@/lib/time-autocorrect.server"
    );
    const summary = await runTimeAutoCorrect(db, { force: true });
    const state = await timeAutoCorrectAdminState(db);
    return { ...state, note: summary.note, changed: summary.changes.length };
  });

/** Admin-only: on/off switch — off stops all checking instantly. */
export const setTimeAutoCorrectToggle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ enabled: z.boolean() }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { error } = await db
      .from("api_usage_log")
      .insert({ job: "time_autocorrect", mode: data.enabled ? "on" : "off", calls: 0 });
    if (error) throw new Error("Could not save the auto-correct switch");
    return { enabled: data.enabled };
  });

/** Admin-only: undo one logged correction. */
export const undoTimeAutoCorrect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ logId: z.string().min(1).max(120) }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { undoTimeCorrection, timeAutoCorrectAdminState } = await import(
      "@/lib/time-autocorrect.server"
    );
    const result = await undoTimeCorrection(db, data.logId);
    const state = await timeAutoCorrectAdminState(db);
    return { ...state, ok: result.ok, message: result.message };
  });

/**
 * Admin-only: note a hand-edited start time so auto-correct never
 * overwrites it. protect=false (admin ticked "allow sync") clears it.
 */
export const noteManualStartTime = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ matchId: z.string().min(1).max(64), protect: z.boolean() }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const db = await adminDb();
    await db.from("api_usage_log").insert({
      job: "time_manual_note",
      mode: JSON.stringify({
        matchId: data.matchId,
        protect: data.protect,
        at: new Date().toISOString(),
      }),
      calls: 0,
    });
    return { ok: true };
  });
