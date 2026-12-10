// Atlas Watch alerts: weekly, content-free Web Push. The Worker stores only push addresses
// (migrations/0002_push.sql). Once the site's changes feed (/data/changes.json) has something
// newer than a browser was last woken for, and at least a week has passed, the browser gets an
// empty push; its service worker (frontend/src/sw.js) then reads the same public feed and its own
// saved list and decides what the notification says. The server never learns what anyone saved.
//
//   GET    /api/sync/push/key   {key}: the VAPID public key, or 404 while alerts aren't set up
//   POST   /api/sync/push       {endpoint, seen}: turn alerts on (seen = the feed date the page had)
//   DELETE /api/sync/push       {endpoint}: turn alerts off
//
// Signing key: the secret VAPID_PRIVATE_JWK (an ES256 private JWK; scripts/vapid-key.mjs makes one).

export const FEED_URL = "https://nolaatlas.com/data/changes.json";
export const WEEK_MS = 7 * 86400000;
export const BATCH = 40; // a Worker run may make 50 subrequests on the free plan: one feed + 40 pushes
const SUBJECT = "mailto:hello@nolaatlas.com";
const MAX_ENDPOINT = 1024;

// Only the browsers' own push services: the Worker never POSTs anywhere a page names.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];

export function validEndpoint(endpoint) {
  if (typeof endpoint !== "string" || endpoint.length > MAX_ENDPOINT) return false;
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return url.protocol === "https:" && !url.port && !url.username && PUSH_HOSTS.some((re) => re.test(url.hostname));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function subscribe(db, body, now = new Date()) {
  const { endpoint, seen } = body || {};
  if (!validEndpoint(endpoint)) return 400;
  const seenDay = typeof seen === "string" && DAY.test(seen) ? seen : null;
  await db
    .prepare(
      "INSERT INTO push_subs (endpoint, created_at, sent_for, sent_at) VALUES (?, ?, ?, NULL) " +
        "ON CONFLICT (endpoint) DO UPDATE SET sent_for = COALESCE(push_subs.sent_for, excluded.sent_for)",
    )
    .bind(endpoint, now.toISOString(), seenDay)
    .run();
  return 204;
}

export async function unsubscribe(db, body) {
  if (typeof body?.endpoint !== "string") return 400;
  await db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(body.endpoint).run();
  return 204;
}

// ---- VAPID (RFC 8292) ----------------------------------------------------------------------

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** The secret as a JWK, or null when it's missing or malformed (alerts then stay off). */
export function readJwk(secret) {
  try {
    const jwk = typeof secret === "string" ? JSON.parse(secret) : null;
    return jwk && jwk.kty === "EC" && jwk.crv === "P-256" && jwk.d && jwk.x && jwk.y ? jwk : null;
  } catch {
    return null;
  }
}

/** The public key browsers subscribe with: the uncompressed P-256 point, base64url. */
export function publicKey(jwk) {
  return b64url(new Uint8Array([4, ...fromB64url(jwk.x), ...fromB64url(jwk.y)]));
}

export async function vapidJwt(jwk, endpoint, now = new Date()) {
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: jwk.d, x: jwk.x, y: jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  // Apple refuses tokens that live more than a day.
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now.getTime() / 1000) + 12 * 3600, sub: SUBJECT };
  const input = `${enc({ typ: "JWT", alg: "ES256" })}.${enc(claims)}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(input));
  return `${input}.${b64url(sig)}`;
}

// ---- The weekly run ------------------------------------------------------------------------

/** The feed's last update day, or null when it can't be read. */
export async function feedUpdated(fetchFn) {
  try {
    const res = await fetchFn(FEED_URL, { cf: { cacheTtl: 300 } });
    if (!res.ok) return null;
    const updated = (await res.json())?.updated;
    return typeof updated === "string" && DAY.test(updated) ? updated : null;
  } catch {
    return null;
  }
}

/**
 * Wake every browser that is due: the feed has news it wasn't woken for, and it hasn't been woken
 * in a week. At most BATCH a run; the hourly cron drains the rest. Returns what happened.
 */
export async function sendDue(env, { fetchFn = fetch, now = new Date() } = {}) {
  const jwk = readJwk(env.VAPID_PRIVATE_JWK);
  if (!jwk) return { skipped: "no key" };
  const updated = await feedUpdated(fetchFn);
  if (!updated) return { skipped: "no feed" };
  const weekAgo = new Date(now.getTime() - WEEK_MS).toISOString();
  const { results } = await env.DB.prepare(
    "SELECT endpoint FROM push_subs WHERE (sent_for IS NULL OR sent_for < ?) AND (sent_at IS NULL OR sent_at < ?) " +
      "ORDER BY sent_at IS NOT NULL, sent_at LIMIT ?",
  )
    .bind(updated, weekAgo, BATCH)
    .all();
  const k = publicKey(jwk);
  let sent = 0;
  let gone = 0;
  for (const { endpoint } of results) {
    let status = 0;
    try {
      const res = await fetchFn(endpoint, {
        method: "POST",
        headers: { TTL: String(2 * 86400), Urgency: "normal", Authorization: `vapid t=${await vapidJwt(jwk, endpoint, now)}, k=${k}` },
      });
      status = res.status;
    } catch {
      status = 0; // try again next hour
    }
    if (status === 404 || status === 410) {
      await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(endpoint).run();
      gone += 1;
    } else if (status >= 200 && status < 300) {
      await env.DB.prepare("UPDATE push_subs SET sent_for = ?, sent_at = ? WHERE endpoint = ?").bind(updated, now.toISOString(), endpoint).run();
      sent += 1;
    }
  }
  return { updated, due: results.length, sent, gone };
}
