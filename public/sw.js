// Service worker for Darts Predictor League Web Push.
// Served as a static file from public/, so it lives at /sw.js on the
// published domain (dart-score-champ.lovable.app). It does nothing until
// a player opts in to Nudge reminders and the browser creates a push
// subscription (see src/components/Push.tsx).
//
// NOTE: Lovable serves files from public/ as static assets, but check
// after publishing that /sw.js returns this file (not the app shell) and
// that the worker registers — DevTools > Application > Service Workers.
// A service worker only runs on the published domain, not in previews.

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Darts Predictor League";
  const body = data.body || "The darts start soon — have you made your picks?";
  const url = data.url || "/predict";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: data.tag || "darts-reminder",
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/predict";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          if ("navigate" in client) client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
