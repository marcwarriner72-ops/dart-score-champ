import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Invite-only joining (Marc, 25 Dec 2026): new signups must enter the
 * join code Marc gives the lads. The code is checked here on the
 * server — it is never sent to the browser bundle — and stored in
 * the database (api_usage_log, job = "join_code", latest row wins)
 * so Marc can see/change it in Admin without a redeploy. Existing
 * players signing in are completely unaffected.
 *
 * Honest limitation: this gates the app's own signup form. Supabase
 * Auth itself would still accept a direct API signup; closing that
 * needs a Supabase Auth hook / SQL, which Marc can add later.
 */

const DEFAULT_JOIN_CODE = "LADS180";

function normalize(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, "");
}

async function currentJoinCode(): Promise<string> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("api_usage_log")
    .select("mode")
    .eq("job", "join_code")
    .order("logged_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data?.mode) return DEFAULT_JOIN_CODE;
  return normalize(data.mode) || DEFAULT_JOIN_CODE;
}

/** Public: check a join code typed on the signup form. */
export const verifyJoinCode = createServerFn({ method: "POST" })
  .validator(z.object({ code: z.string().max(40) }))
  .handler(async ({ data }) => {
    const entered = normalize(data.code);
    if (!entered) return { ok: false };
    return { ok: entered === (await currentJoinCode()) };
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

/** Admin-only: read the current join code for the Admin screen. */
export const getJoinCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    return { code: await currentJoinCode() };
  });

/** Admin-only: change the join code. Existing players unaffected. */
export const setJoinCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ code: z.string().min(3).max(40) }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const code = normalize(data.code);
    if (code.length < 3) throw new Error("Join code must be at least 3 characters");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("api_usage_log")
      .insert({ job: "join_code", mode: code, calls: 0 });
    if (error) throw new Error("Could not save the join code");
    return { code };
  });
