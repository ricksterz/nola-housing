// First-party flags for the property-lookup success measure. Written only when Google Analytics
// is allowed to run (same Global Privacy Control / localhost rules as lib/metrics.js). The
// address never leaves the browser: a local hash marks a repeat of the same report, and a
// timestamp buckets how long since the last lookup on this device. Nothing here is sent as-is.

export const LOOKUP_STATS_KEY = "nola-lookup-stats";
export const MAX_LOOKUP_KEYS = 200;
export const DAY_BUCKETS = ["first", "same_day", "1_7", "8_30", "31_plus"];
const PARISHES = new Set(["jefferson", "orleans"]);
const SOURCES = new Set([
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
]);
const KINDS = new Set(["parcel", "building"]);
const SHARE_METHODS = new Set(["web_share", "copy_link"]);
const DAY_MS = 86400000;

function storageOf(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/** FNV-1a, hex. Local only: used so a repeat lookup can be counted without storing the address. */
export function hashLookupKey(key) {
  const s = String(key || "");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

/** Bucket of whole days since ``lastAt``. ``first`` when this device has no earlier lookup. */
export function daysSinceBucket(lastAt, now = Date.now()) {
  if (!lastAt || !Number.isFinite(lastAt)) return "first";
  const days = Math.floor((now - lastAt) / DAY_MS);
  if (days <= 0) return "same_day";
  if (days <= 7) return "1_7";
  if (days <= 30) return "8_30";
  return "31_plus";
}

function parseStats(raw) {
  let data;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return { lastAt: null, keys: [] };
  }
  const lastAt = Number(data?.lastAt);
  const keys = Array.isArray(data?.keys) ? data.keys.filter((k) => typeof k === "string" && k) : [];
  return { lastAt: Number.isFinite(lastAt) && lastAt > 0 ? lastAt : null, keys: keys.slice(0, MAX_LOOKUP_KEYS) };
}

export function readLookupStats(storage) {
  const store = storageOf(storage);
  if (!store) return { lastAt: null, keys: [] };
  try {
    return parseStats(store.getItem(LOOKUP_STATS_KEY));
  } catch {
    return { lastAt: null, keys: [] };
  }
}

/** A stable key for this report, from the parcel or building already on the page. Never sent. */
export function reportLookupKey(data) {
  if (data?.parcel?.parcel_id) return `p:${data.parcel.parish || ""}:${data.parcel.parcel_id}`;
  if (data?.building?.full) return `b:${data.building.parish || ""}:${data.building.full}`;
  return "";
}

function zipOf(data) {
  const raw = data?.parcel?.zip_code || data?.building?.lot?.zip_code || "";
  const z = String(raw).trim();
  if (/^\d{5}$/.test(z)) return z;
  const fromFull = String(data?.parcel?.full_address || data?.building?.full || "").match(/\b(\d{5})(?:-\d{4})?\s*$/);
  return fromFull ? fromFull[1] : "";
}

function parishOf(data) {
  const p = data?.parcel?.parish || data?.building?.parish || "";
  return PARISHES.has(p) ? p : "";
}

/**
 * Record this lookup on the device and return the flags for the event.
 * When analytics is off, nothing is written and the flags stay at first / not-repeat.
 */
export function noteLookup(lookupKey, { storage, now = Date.now(), enabled = true } = {}) {
  if (!enabled || !lookupKey) return { repeat: false, daysSince: "first" };
  const prev = readLookupStats(storage);
  const hashed = hashLookupKey(lookupKey);
  const repeat = prev.keys.includes(hashed);
  const daysSince = daysSinceBucket(prev.lastAt, now);
  const keys = [hashed, ...prev.keys.filter((k) => k !== hashed)].slice(0, MAX_LOOKUP_KEYS);
  const store = storageOf(storage);
  if (store) {
    try {
      store.setItem(LOOKUP_STATS_KEY, JSON.stringify({ v: 1, lastAt: now, keys }));
    } catch {
      /* private mode or a full quota: the event still fires, without a stored history */
    }
  }
  return { repeat, daysSince };
}

/** Low-cardinality params for ``property_lookup``. Drops anything that isn't on the allow-list. */
export function lookupEventParams({ parish, zip, entrySource, repeat, daysSince, reportKind } = {}) {
  const params = {
    entry_source: SOURCES.has(entrySource) ? entrySource : "url",
    repeat_lookup: repeat ? "yes" : "no",
    days_since_last_lookup: DAY_BUCKETS.includes(daysSince) ? daysSince : "first",
    report_kind: KINDS.has(reportKind) ? reportKind : "parcel",
  };
  if (PARISHES.has(parish)) params.parish = parish;
  if (/^\d{5}$/.test(String(zip || ""))) params.zip = String(zip);
  return params;
}

/** Params taken from a lookup result plus the device flags. Never includes the address. */
export function paramsFromReport(data, { entrySource, repeat, daysSince } = {}) {
  return lookupEventParams({
    parish: parishOf(data),
    zip: zipOf(data),
    entrySource,
    repeat,
    daysSince,
    reportKind: data?.parcel ? "parcel" : "building",
  });
}

/** GA4 recommended ``share`` params. ``item_id`` is omitted: it would be the address. */
export function shareEventParams(method) {
  return {
    method: SHARE_METHODS.has(method) ? method : "copy_link",
    content_type: "property_report",
  };
}

/** Allow only the params those events may send. Other events stay name-only. */
export function sanitizeEventParams(name, params) {
  if (!params || typeof params !== "object") return null;
  if (name === "property_lookup") {
    return lookupEventParams({
      parish: params.parish,
      zip: params.zip,
      entrySource: params.entry_source,
      repeat: params.repeat_lookup === "yes",
      daysSince: params.days_since_last_lookup,
      reportKind: params.report_kind,
    });
  }
  if (name === "share") return shareEventParams(params.method);
  if (name === "feedback_submit" && (params.helpful === "yes" || params.helpful === "no")) {
    const out = { helpful: params.helpful };
    if (params.site === "atlas" || params.site === "flood" || params.site === "schools" || params.site === "people") {
      out.site = params.site;
    }
    return out;
  }
  return null;
}
