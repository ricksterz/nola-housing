// What the page and the alerts service worker share, in this browser's Cache Storage: the saved
// list (a copy of localStorage, which a service worker can't read) and the feed date the last
// alert covered. Nothing here is sent anywhere. No React: the service worker imports this.

export const STORE = "atlas-watch";
const LIST = "/__atlas-watch/list";
const LAST = "/__atlas-watch/last";

async function put(key, value) {
  const cache = await caches.open(STORE);
  await cache.put(key, new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } }));
}

async function read(key) {
  const cache = await caches.open(STORE);
  const res = await cache.match(key);
  if (!res) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export const saveList = (items) => put(LIST, items);
export const readList = async () => (await read(LIST)) || [];
export const saveLast = (updated) => put(LAST, updated);
export const readLast = () => read(LAST);
export const clearStore = () => caches.delete(STORE);
