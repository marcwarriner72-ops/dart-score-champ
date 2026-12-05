/**
 * Client-side Web Push helpers.
 *
 * Real push (works when the app is closed) needs two things the repo
 * deliberately does NOT contain:
 * - a VAPID key pair. Generate it once with `npx web-push generate-vapid-keys`.
 *   The PUBLIC key goes in Lovable as the client env var VITE_VAPID_PUBLIC_KEY
 *   (same value as the server-side VAPID_PUBLIC_KEY secret); the PRIVATE key
 *   goes in Lovable Secrets as VAPID_PRIVATE_KEY and must never be committed.
 * - a service worker (public/sw.js), registered once in src/routes/__root.tsx.
 *
 * Until VITE_VAPID_PUBLIC_KEY is set, getVapidPublicKey() returns null and
 * subscribing fails with a plain-English error — the Nudge toggle then falls
 * back to the old local-only reminders instead of pretending push works.
 * The placeholder below is intentionally fake: never ship it as a real key.
 */

/** Public VAPID key (safe to ship; same value as the VAPID_PUBLIC_KEY secret). */
const VAPID_PUBLIC_KEY = "BC0eW-cFqxmO2En_jt5IiNmGZjHgpyrwJfjqs-_KVhlT8PxL2KPcee6G6hbSXw3MGjUmwJapH4zjgrS2KbDkac4";

const PLACEHOLDER_VAPID_PUBLIC_KEY = "REPLACE_WITH_VAPID_PUBLIC_KEY";

/** True when this browser can do Web Push at all. iPhone needs iOS 16.4+
 *  and the app added to the Home Screen as a PWA; Android/Chrome work
 *  once the service worker is registered. */
export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function getVapidPublicKey(): string | null {
  const key =
    (import.meta.env["VITE_VAPID_PUBLIC_KEY"] as string | undefined) || VAPID_PUBLIC_KEY;
  return key && key !== PLACEHOLDER_VAPID_PUBLIC_KEY ? key : null;
}

let registrationPromise: Promise<ServiceWorkerRegistration> | null = null;

/** Register public/sw.js once (cached). Throws if registration fails. */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker.register("/sw.js", { scope: "/" });
  }
  return registrationPromise;
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const base64Safe = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64Safe);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

export type PushSubscriptionJSON = { endpoint: string; p256dh: string; auth: string };

/** The browser push subscription on this device, if one exists. */
export async function getPushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await registerServiceWorker();
  return registration.pushManager.getSubscription();
}

/**
 * Ask for notification permission (if not decided yet) and create a push
 * subscription on this device. Throws a plain-English error when push
 * cannot be set up — callers decide whether to fall back to local-only
 * reminders or show the error.
 */
export async function subscribeForPush(): Promise<PushSubscriptionJSON> {
  if (!pushSupported()) {
    throw new Error("This browser can't do push notifications when the app is closed.");
  }
  const publicKey = getVapidPublicKey();
  if (!publicKey) {
    throw new Error("Push notifications aren't set up yet — the app needs its push keys added first.");
  }
  if (Notification.permission === "denied") {
    throw new Error("Notifications are blocked for this site — allow them in your browser settings first.");
  }
  if (Notification.permission === "default") {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      throw new Error("Notifications weren't allowed — turn them on to get nudges when the app is closed.");
    }
  }
  const registration = await registerServiceWorker();
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
  });
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.["p256dh"] || !json.keys?.["auth"]) {
    throw new Error("The browser didn't return a usable push subscription.");
  }
  return { endpoint: json.endpoint, p256dh: json.keys["p256dh"], auth: json.keys["auth"] };
}

/** Remove this device's push subscription, if there is one. Never throws. */
export async function unsubscribeFromPush(): Promise<void> {
  try {
    const subscription = await getPushSubscription();
    if (subscription) await subscription.unsubscribe();
  } catch {
    /* already gone — nothing to remove */
  }
}
