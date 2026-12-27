import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Match odds for upcoming fixtures (Marc, 27 Dec 2026). Free Kalshi
 * public market data, server-cached 30 min — see odds.server.ts.
 * Silent-fail: any problem returns an empty map and the app shows
 * "odds unavailable", never an error and never invented prices.
 * Odds say nothing about anyone's picks, so nothing here can leak a
 * rival's prediction before lock.
 */
export const getMatchOdds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      fixtures: z
        .array(
          z.object({
            id: z.string().min(1).max(64),
            player_a: z.string().min(1).max(80),
            player_b: z.string().min(1).max(80),
          }),
        )
        .max(24),
    }),
  )
  .handler(async ({ data }) => {
    const empty = { odds: {} as Record<string, unknown> };
    try {
      const { oddsFor } = await import("@/lib/odds.server");
      const odds: Record<string, unknown> = {};
      for (const f of data.fixtures) {
        const o = await oddsFor(f.player_a, f.player_b);
        if (o) odds[f.id] = o;
      }
      return { odds };
    } catch {
      return empty;
    }
  });
