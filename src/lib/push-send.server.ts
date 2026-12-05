import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { pushDb, type PushSubscriptionRow } from "./push-types";

export type PushPayload = { title: string; body: string; url?: string; tag?: string };

/**
 * Server-side Web Push sender, using the `web-push` library.
 *
 * VAPID keys come from Lovable Secrets — never from the repo:
 * - VAPID_PUBLIC_KEY — same value as the client env var VITE_VAPID_PUBLIC_KEY.
 * - VAPID_PRIVATE_KEY — server-only. Generate the pair once with
 *   `npx web-push generate-vapid-keys` and store the private key in
 *   Lovable Secrets. It must never be committed or pasted into chat.
 * - VAPID_SUBJECT — a URL or mailto: identifying the sender
 *   (defaults to the live app URL).
 *
 * RISK (verify on the published site): `web-push` sends with Node's
 * http/https modules. If Lovable's server runtime does not provide them,
 * sendNotification will throw at send time — the reminder route then
 * returns 502 and nothing is delivered. In that case the sender needs
 * replacing with a fetch + WebCrypto implementation of the same
 * Web Push encryption; the subscription storage, routes and reminder
 * logic in this change would not need to change.
 */

let vapidConfigured = false;

function vapidConfig() {
  const publicKey = process.env["VAPID_PUBLIC_KEY"];
  const privateKey = process.env["VAPID_PRIVATE_KEY"];
  const subject = process.env["VAPID_SUBJECT"] ?? "https://dart-score-champ.lovable.app/";
  if (!publicKey || !privateKey) {
    throw new Error(
      "Push notifications are not configured — add VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to Lovable Secrets.",
    );
  }
  return { publicKey, privateKey, subject };
}

async function getWebPush() {
  const mod = await import("web-push");
  const webPush = (mod as { default?: typeof import("web-push") }).default ?? mod;
  if (!vapidConfigured) {
    const { publicKey, privateKey, subject } = vapidConfig();
    webPush.setVapidDetails(subject, publicKey, privateKey);
    vapidConfigured = true;
  }
  return webPush;
}

export type PushSendResult = { sent: number; gone: number; failed: number };

/**
 * Send one push to one stored subscription. A 410/404 from the push
 * service means the browser unsubscribed (app removed, permission
 * revoked) — the dead row is deleted so we stop trying it.
 * Returns "sent", "gone" or "failed". Never throws for a single bad
 * subscription; a missing VAPID config does throw (nothing can be sent).
 */
export async function sendPushToSubscription(
  db: SupabaseClient<Database>,
  sub: PushSubscriptionRow,
  payload: PushPayload,
): Promise<"sent" | "gone" | "failed"> {
  try {
    const webPush = await getWebPush();
    await webPush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
    );
    return "sent";
  } catch (error) {
    const status = (error as { statusCode?: number })?.statusCode;
    if (status === 410 || status === 404) {
      await pushDb(db).from("push_subscriptions").delete().eq("id", sub.id);
      return "gone";
    }
    console.error("Push send failed", error instanceof Error ? error.message : "Unknown error");
    return "failed";
  }
}

/** Send a push to every device subscribed for one user. */
export async function sendPushToUser(
  db: SupabaseClient<Database>,
  userId: string,
  payload: PushPayload,
): Promise<PushSendResult> {
  const { data, error } = await pushDb(db)
    .from("push_subscriptions")
    .select("id,endpoint,p256dh,auth,user_id,created_at")
    .eq("user_id", userId);
  if (error) throw new Error("Could not load push subscriptions.");
  const result: PushSendResult = { sent: 0, gone: 0, failed: 0 };
  for (const sub of data ?? []) {
    result[await sendPushToSubscription(db, sub, payload)] += 1;
  }
  return result;
}
