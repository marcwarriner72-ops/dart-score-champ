import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

export const Route = createFileRoute("/api/public/send-reminders")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { sendMissingPredictionReminders } = await import("@/lib/push-reminders.server");
          const reminders = await sendMissingPredictionReminders(supabaseAdmin);
          // Self-building rounds ride this 15-minute cron so an order
          // of play published overnight unlocks picks promptly for
          // players who work nights. Isolated: a bracket hiccup must
          // never fail the reminders above.
          let bracket = null;
          try {
            const { runBracketRounds } = await import("@/lib/darts-sync.server");
            bracket = await runBracketRounds(supabaseAdmin);
          } catch (bracketError) {
            console.error("bracket rounds check failed", bracketError);
          }
          // Start-time auto-correct rides the same cron (Marc,
          // 27 Dec 2026): feed-listed start times correct estimated
          // locks, safeguards in time-autocorrect.server.ts.
          // Isolated like the bracket check above.
          let timeAutoCorrect = null;
          try {
            const { runTimeAutoCorrect } = await import("@/lib/time-autocorrect.server");
            timeAutoCorrect = await runTimeAutoCorrect(supabaseAdmin);
          } catch (timeError) {
            console.error("time auto-correct check failed", timeError);
          }
          return Response.json({ ...reminders, bracket, timeAutoCorrect });
        } catch (error) {
          console.error("Reminder send failed", error instanceof Error ? error.message : "Unknown error");
          return Response.json({ success: false, error: "Reminder send failed" }, { status: 502 });
        }
      },
    },
  },
});
