import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Admin-only: run the self-building rounds check now — create/update
 * locked next-round placeholders and unlock any whose official order
 * of play has been published. The same check also runs on the daily
 * 06:00 sync, the 15-minute reminder cron and after saving a result,
 * so this button is only for "do it right now".
 */
export const buildBracketRounds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isAdmin, error } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (error || !isAdmin) throw new Error("Admins only");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { runBracketRounds } = await import("@/lib/darts-sync.server");
    return runBracketRounds(supabaseAdmin);
  });
