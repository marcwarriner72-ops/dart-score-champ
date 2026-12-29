import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

export const Route = createFileRoute("/api/public/daily-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { runDailySync } = await import("@/lib/darts-sync.server");
          const sync = await runDailySync(supabaseAdmin);
          // Nightly self-healing (Marc, 29 Dec 2026) piggybacks the
          // 06:00 sync, plus a self-running pass for any result or
          // day ticker missed overnight. Isolated from the sync.
          let healing = null;
          let selfRunning = null;
          try {
            const { runSelfRunning } = await import("@/lib/self-running.server");
            const r = await runSelfRunning(supabaseAdmin, { force: true, forceHealing: true });
            healing = r.healing;
            selfRunning = {
              saved: r.autoResults.saved,
              tickerPublished: r.autoTicker.published,
            };
          } catch (healError) {
            console.error("self-healing failed", healError);
          }
          return Response.json({ ...sync, healing, selfRunning });
        } catch (e) {
          console.error("daily-sync failed", e);
          return new Response("Sync failed", { status: 500 });
        }
      },
    },
  },
});
