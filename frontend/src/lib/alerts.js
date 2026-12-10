// Atlas Watch alerts, the page side. Turning them on registers the service worker (/sw.js), asks
// the browser for a push subscription and gives the sync Worker only its push address
// (cloudflare/watchlist-sync/src/push.js). While they're on, the saved list is copied into this
// browser's Cache Storage (lib/alertStore.js) for the service worker to read; it never leaves the
// browser. Off removes the subscription, the address and the copy.
import { clearStore, saveLast, saveList } from "./alertStore.js";
import { getState, watchState } from "./watchlist.js";

const FLAG = "nola-watch-alerts";
const API = "/api/sync/push";

export function alertsOn() {
  try {
    return localStorage.getItem(FLAG) === "1";
  } catch {
    return false;
  }
}

function setFlag(on) {
  try {
    if (on) localStorage.setItem(FLAG, "1");
    else localStorage.removeItem(FLAG);
  } catch {
    /* blocked storage: alerts still work until the tab closes */
  }
}

/** "ok", "ios-install" (iPhone or iPad Safari outside a Home Screen app, where push isn't
 *  offered) or "unsupported". */
export function pushSupport(win = typeof window === "undefined" ? null : window) {
  if (!win) return "unsupported";
  const nav = win.navigator;
  if ("serviceWorker" in nav && "PushManager" in win && "Notification" in win) return "ok";
  const ios = /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
  const standalone = nav.standalone === true || win.matchMedia?.("(display-mode: standalone)").matches;
  return ios && !standalone ? "ios-install" : "unsupported";
}

/** The Worker's public signing key, or null while alerts aren't set up there. */
export async function getPushKey() {
  try {
    const res = await fetch(`${API}/key`, { cache: "no-store" });
    if (!res.ok) return null;
    const { key } = await res.json();
    return typeof key === "string" && key ? key : null;
  } catch {
    return null;
  }
}

function keyBytes(b64url) {
  const bin = atob(b64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function send(method, body) {
  const res = await fetch(API, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`The alerts service answered ${res.status}.`);
}

/** Turn alerts on. `seen` is the feed date this page has shown, so the first alert is news. */
export async function enableAlerts(key, seen) {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notifications are blocked for this site. Allow them in your browser's site settings, then try again.");
  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  try {
    sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  } catch {
    throw new Error("This browser couldn't sign up for alerts. Check that notifications are allowed for this site, then try again.");
  }
  await saveList(getState().items);
  if (seen) await saveLast(seen);
  await send("POST", { endpoint: sub.endpoint, seen: seen || null });
  setFlag(true);
}

/** Turn alerts off: the subscription, the address the Worker kept and the local copy. */
export async function disableAlerts() {
  setFlag(false);
  const reg = await navigator.serviceWorker?.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await send("DELETE", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
  await clearStore().catch(() => {});
}

/** Whether this browser still holds a subscription (permission can be withdrawn elsewhere). */
export async function hasSubscription() {
  if (pushSupport() !== "ok") return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return Boolean(await reg?.pushManager.getSubscription());
}

/** Keep the service worker's copy of the list current while alerts are on (called once at start). */
export function startAlertMirror() {
  if (typeof caches === "undefined") return;
  const copy = (items) => {
    if (alertsOn()) saveList(items).catch(() => {});
  };
  copy(getState().items);
  watchState((state) => copy(state.items));
}
