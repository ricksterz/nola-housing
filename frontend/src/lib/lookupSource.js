// How the reader reached a property report. Kept in this tab only (sessionStorage) so a
// home-page search, a sample street, an owner page or a saved list can be told apart from a
// pasted URL. Never the address: only one of the names below. Consumed when a report loads.

export const LOOKUP_SOURCES = [
  "search",
  "url",
  "recent",
  "owner",
  "sample",
  "nearby",
  "street",
  "watchlist",
  "atlas",
  "building",
];
const ALLOWED = new Set(LOOKUP_SOURCES);
const KEY = "nola-lookup-source";

function storeOf(storage) {
  if (storage) return storage;
  try {
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
}

/** Remember the entry path for the next property report in this tab. */
export function markLookupSource(source, storage) {
  if (!ALLOWED.has(source)) return;
  const store = storeOf(storage);
  if (!store) return;
  try {
    store.setItem(KEY, source);
  } catch {
    /* private mode: the report still counts, as a direct URL */
  }
}

/** The marked source, or null when none was set. Does not clear it. */
export function peekLookupSource(storage) {
  const store = storeOf(storage);
  if (!store) return null;
  try {
    const v = store.getItem(KEY);
    return ALLOWED.has(v) ? v : null;
  } catch {
    return null;
  }
}

/** The marked source, then clear it. ``fallback`` when nothing was marked (a pasted URL). */
export function takeLookupSource(fallback = "url", storage) {
  const store = storeOf(storage);
  const found = peekLookupSource(store);
  if (store) {
    try {
      store.removeItem(KEY);
    } catch {
      /* ignore */
    }
  }
  return found || (ALLOWED.has(fallback) ? fallback : "url");
}
