import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Admin-only upsert for fixtures supplied by hand (CSV upload, Add a Match).
 * Routes them through the same sync_darts_fixtures RPC as the provider
 * sync, so a re-upload or a manual add updates the existing row instead
 * of creating a duplicate, and the row is marked starts_at_manual so the
 * provider sync can never overwrite its start time afterwards.
 */
export const upsertManualFixtures = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.array(z.unknown()))
  .handler(async ({ context, data }) => {
    const { data: isAdmin, error } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (error || !isAdmin) throw new Error("Admins only");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { upsertManualFixtures } = await import("@/lib/fixture-sync.server");
    return upsertManualFixtures(supabaseAdmin, data);
  });
