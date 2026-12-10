/* global clients */
// Atlas Watch's service worker, built to /sw.js (vite.sw.config.js). It does one thing: when the
// sync Worker sends its weekly empty push (cloudflare/watchlist-sync/src/push.js), read the site's
// public changes feed and this browser's own copy of the saved list, and say what moved. The push
// carries nothing, and nothing about the list leaves the browser.
import { readLast, readList, saveLast } from "./lib/alertStore.js";
import { alertFor } from "./lib/watch.js";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

async function notify() {
  let feed = null;
  try {
    const res = await fetch("/data/changes.json", { cache: "no-store" });
    if (res.ok) feed = await res.json();
  } catch {
    /* offline: say so below */
  }
  const [list, last] = await Promise.all([readList(), readLast()]);
  const alert = feed ? alertFor(feed, list, last) : { title: "NOLA Atlas: new data", body: "Open your watchlist to see what changed.", updated: null };
  if (alert.updated) await saveLast(alert.updated);
  await self.registration.showNotification(alert.title, {
    body: alert.body,
    tag: "atlas-watch", // a new alert replaces an unread one
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    data: { url: "/watchlist/" },
  });
}

self.addEventListener("push", (event) => event.waitUntil(notify()));

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/watchlist/";
  event.waitUntil(
    (async () => {
      const open = await clients.matchAll({ type: "window", includeUncontrolled: true });
      const tab = open.find((c) => new URL(c.url).origin === self.location.origin);
      if (tab) {
        await tab.navigate(url).catch(() => {});
        return tab.focus();
      }
      return clients.openWindow(url);
    })(),
  );
});
