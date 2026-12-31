// Optional "Did this help?" on a property report. The browser remembers which lookups it already
// asked about, so the prompt shows at most once per address on this device. The Worker
// (cloudflare/feedback) stores the yes/no, any note, parish, ZIP and the report lookup; nothing
// else identifying is sent, and the note never goes to Google Analytics.

const KEY = "nola-report-feedback";
const API = "/api/feedback";
export const MAX_DECIDING = 500;
export const MAX_SLUG = 200;

function storageOf(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function slugKey(slug) {
  return String(slug || "")
    .trim()
    .toLowerCase()
    .slice(0, MAX_SLUG);
}

function readMap(storage) {
  const store = storageOf(storage);
  if (!store) return {};
  try {
    const raw = JSON.parse(store.getItem(KEY) || "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** True when this device already answered or dismissed the prompt for this lookup. */
export function alreadyAsked(slug, storage) {
  const key = slugKey(slug);
  return Boolean(key && readMap(storage)[key]);
}

/** Remember that this lookup was answered or dismissed. */
export function rememberAsked(slug, storage) {
  const key = slugKey(slug);
  const store = storageOf(storage);
  if (!key || !store) return;
  try {
    const map = readMap(store);
    map[key] = 1;
    const keys = Object.keys(map);
    if (keys.length > 200) {
      for (const old of keys.slice(0, keys.length - 200)) delete map[old];
    }
    store.setItem(KEY, JSON.stringify(map));
  } catch {
    /* private mode: the prompt may show again next visit */
  }
}

/** Whether this site is collecting report feedback (the Worker answers /health). */
export async function feedbackAvailable(fetchFn = fetch) {
  try {
    const res = await fetchFn(`${API}/health`, { cache: "no-store" });
    return res.ok && (await res.json()).ok === true;
  } catch {
    return false;
  }
}

/** The payload the Worker accepts: parish, ZIP, report lookup, yes/no, optional note. */
export function feedbackPayload({ helpful, deciding, parish, zip, slug, website = "" }) {
  const note = String(deciding || "")
    .trim()
    .slice(0, MAX_DECIDING);
  const lookup = String(slug || "")
    .trim()
    .slice(0, MAX_SLUG);
  const zipCode = /^\d{5}$/.test(String(zip || "")) ? String(zip) : "";
  return {
    helpful: helpful === "no" ? "no" : "yes",
    deciding: note,
    parish: parish === "jefferson" ? "jefferson" : "orleans",
    zip: zipCode,
    slug: lookup,
    website: String(website || ""),
  };
}

export async function submitFeedback(fields, fetchFn = fetch) {
  const body = feedbackPayload(fields);
  if (!body.slug) throw new Error("missing lookup");
  const res = await fetchFn(`${API}/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error("feedback unavailable");
  return true;
}
