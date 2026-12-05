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
          return Response.json(await sendMissingPredictionReminders(supabaseAdmin));
        } catch (error) {
          console.error("Reminder send failed", error instanceof Error ? error.message : "Unknown error");
          return Response.json({ success: false, error: "Reminder send failed" }, { status: 502 });
        }
      },
    },
  },
});
