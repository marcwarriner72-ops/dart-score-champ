import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Self-running pack Admin controls (Marc, 29 Dec 2026): toggles,
 * logs, undo for auto-results, delete/edit for auto-tickers, and
 * the nightly healing report. Logic in self-running.server.ts.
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

export const getSelfRunningAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { runSelfRunning, selfRunningAdminState } = await import(
      "@/lib/self-running.server"
    );
    // Opening Admin freshens the check (throttled server-side).
    await runSelfRunning(db).catch(() => null);
    return selfRunningAdminState(db);
  });

export const runSelfRunningNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ healing: z.boolean().default(false) }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { runSelfRunning, selfRunningAdminState } = await import(
      "@/lib/self-running.server"
    );
    const summary = await runSelfRunning(db, { force: true, forceHealing: data.healing });
    const state = await selfRunningAdminState(db);
    return {
      ...state,
      saved: summary.autoResults.saved,
      pending: summary.autoResults.pending,
      exceptionsNow: summary.autoResults.exceptions,
      tickerPublished: summary.autoTicker.published,
    };
  });

export const setSelfRunningToggleFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      key: z.enum(["autoResults", "autoTicker", "selfHealing"]),
      enabled: z.boolean(),
    }),
  )
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { setSelfRunningToggle, selfRunningAdminState } = await import(
      "@/lib/self-running.server"
    );
    await setSelfRunningToggle(db, data.key, data.enabled);
    return selfRunningAdminState(db);
  });

export const undoAutoResultFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ logId: z.string().min(1).max(160) }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { undoAutoResult, selfRunningAdminState } = await import(
      "@/lib/self-running.server"
    );
    const result = await undoAutoResult(db, data.logId);
    const state = await selfRunningAdminState(db);
    return { ...state, ok: result.ok, message: result.message };
  });

export const deleteAutoTickerFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ newsId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { deleteAutoTicker, selfRunningAdminState } = await import(
      "@/lib/self-running.server"
    );
    const result = await deleteAutoTicker(db, data.newsId);
    const state = await selfRunningAdminState(db);
    return { ...state, ok: result.ok, message: result.message };
  });

export const editAutoTickerFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({ newsId: z.string().uuid(), message: z.string().trim().min(1).max(500) }),
  )
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const db = await adminDb();
    const { editAutoTicker, selfRunningAdminState } = await import(
      "@/lib/self-running.server"
    );
    const result = await editAutoTicker(db, data.newsId, data.message);
    const state = await selfRunningAdminState(db);
    return { ...state, ok: result.ok, message: result.message };
  });
