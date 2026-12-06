import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Admin-only calendar import (fallback when the API sync is not
 * working). Button only — nothing schedules it. It reads the PDC
 * calendar feed for the chosen dates and adds only the fixtures that
 * are missing; it never changes a fixture that already exists and
 * makes no DataSportAPI calls at all.
 */
export const importCalendarFixtures = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
  )
  .handler(async ({ context, data }) => {
    const { data: isAdmin, error } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (error || !isAdmin) throw new Error("Admins only");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { runCalendarImport } = await import("@/lib/darts-sync.server");
    return runCalendarImport(supabaseAdmin, data.startDate, data.endDate);
  });
