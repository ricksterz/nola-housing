// Recent address and street lookups, kept only in this browser. Nothing is sent anywhere:
// the same privacy rule as the watchlist. A blocked or full store just means an empty list.

export const MAX_RECENT = 6;
const KEY = "nola-recent-searches";
const KINDS = new Set(["q", "street"]);

function storageOf(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/** A stored value read back into a clean list: unknown kinds, empty ids and repeats are dropped. */
export function parseRecent(raw) {
  let data;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }
  const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
  const seen = new Set();
  const out = [];
  for (const it of items) {
    if (!it || !KINDS.has(it.kind) || typeof it.id !== "string" || !it.id.trim()) continue;
    const id = it.id.trim();
    const k = `${it.kind}:${id.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      kind: it.kind,
      id,
      label: typeof it.label === "string" && it.label.trim() ? it.label.trim() : id,
    });
  }
  return out.slice(0, MAX_RECENT);
}

export function readRecent(storage) {
  const store = storageOf(storage);
  if (!store) return [];
  try {
    return parseRecent(store.getItem(KEY));
  } catch {
    return [];
  }
}

/** Put this lookup first. The same address or street moves up instead of repeating. */
export function rememberSearch(item, storage) {
  const store = storageOf(storage);
  const next = parseRecent({ items: [item, ...readRecent(store)] });
  if (!store) return next;
  try {
    store.setItem(KEY, JSON.stringify({ v: 1, items: next }));
  } catch {
    /* private mode or a full quota: the in-memory list still works for this visit */
  }
  return next;
}
