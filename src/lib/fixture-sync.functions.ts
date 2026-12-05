import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const forceFixtureSync = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isAdmin, error } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (error || !isAdmin) throw new Error("Admins only");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { syncDartsFixtures } = await import("@/lib/fixture-sync.server");
    // An admin pressing the button forces the full routine (or sweep, if
    // one is due) instead of the 2-date top-up a cron run would do.
    return syncDartsFixtures(supabaseAdmin, new Date(), { force: true });
  });