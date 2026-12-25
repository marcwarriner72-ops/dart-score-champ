import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Admin-only: fetch a suggested result (score + total 180s) for one
 * fixture from dartsnightly.com. Read-only — it returns numbers for
 * the admin screen to pre-fill; saving is still the admin's tap.
 */
export const suggestMatchResult = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      player_a: z.string().min(1).max(80),
      player_b: z.string().min(1).max(80),
    }),
  )
  .handler(async ({ context, data }) => {
    const { data: isAdmin, error } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (error || !isAdmin) throw new Error("Admins only");
    const { suggestResult } = await import("@/lib/result-suggestions.server");
    return suggestResult(data.player_a, data.player_b);
  });
