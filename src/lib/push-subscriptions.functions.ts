import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2000),
  p256dh: z.string().min(10).max(200),
  auth: z.string().min(10).max(200),
});

/**
 * Save (or refresh) this device's Web Push subscription, and keep the
 * Nudge opt-in flag in step with it. One row per device: the same
 * endpoint re-subscribing updates its keys instead of duplicating.
 * The subscription itself never leaves the server — only the endpoint
 * and its encryption keys are stored, never any message content.
 */
export const savePushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(subscriptionSchema)
  .handler(async ({ context, data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { pushDb } = await import("@/lib/push-types");
    const { error } = await pushDb(supabaseAdmin)
      .from("push_subscriptions")
      .upsert(
        { user_id: context.userId, endpoint: data.endpoint, p256dh: data.p256dh, auth: data.auth },
        { onConflict: "endpoint" },
      );
    if (error) throw new Error("Could not save the push subscription.");
    await supabaseAdmin
      .from("push_opt_ins")
      .upsert({ user_id: context.userId, enabled: true, updated_at: new Date().toISOString() });
    return { saved: true };
  });

/**
 * Delete every push subscription for this user (Nudge toggle switched
 * off). The browser subscription itself is removed client-side too
 * (see unsubscribeFromPush in src/lib/web-push.ts).
 */
export const deletePushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { pushDb } = await import("@/lib/push-types");
    const { error } = await pushDb(supabaseAdmin)
      .from("push_subscriptions")
      .delete()
      .eq("user_id", context.userId);
    if (error) throw new Error("Could not remove the push subscription.");
    return { deleted: true };
  });
