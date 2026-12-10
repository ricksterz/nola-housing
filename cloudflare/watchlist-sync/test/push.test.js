import assert from "node:assert/strict";
import { test } from "node:test";
import { handle } from "../src/index.js";
import { BATCH, FEED_URL, WEEK_MS, publicKey, readJwk, sendDue, validEndpoint, vapidJwt } from "../src/push.js";
import { fakeD1 } from "./d1.js";

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const JWK = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
const FCM = "https://fcm.googleapis.com/fcm/send/abc123";
const APPLE = "https://web.push.apple.com/QH0x";
const NOW = new Date("2026-12-10T12:00:00Z");

function call(env, method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers["content-type"] = "application/json";
  }
  return handle(new Request(`https://nolaatlas.com/api/sync/${path}`, init), env);
}

const rows = (env) => env.DB.raw.prepare("SELECT endpoint, sent_for, sent_at FROM push_subs ORDER BY endpoint").all().map((r) => ({ ...r }));

test("only the browsers' push services are accepted", () => {
  assert.ok(validEndpoint(FCM));
  assert.ok(validEndpoint(APPLE));
  assert.ok(validEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"));
  assert.ok(validEndpoint("https://wns2-bl2p.notify.windows.com/w/?token=x"));
  for (const bad of ["http://fcm.googleapis.com/x", "https://evil.example/x", "https://fcm.googleapis.com.evil.example/x", "https://fcm.googleapis.com:8443/x", "https://user@fcm.googleapis.com/x", "not a url", 42, "https://fcm.googleapis.com/" + "a".repeat(1100)]) {
    assert.equal(validEndpoint(bad), false, String(bad));
  }
});

test("alerts stay off until the signing key is set", async () => {
  const env = { DB: fakeD1() };
  assert.equal((await call(env, "GET", "push/key")).status, 404);
  assert.equal((await call(env, "POST", "push", { endpoint: FCM })).status, 404);
  assert.deepEqual(await sendDue(env, { fetchFn: async () => assert.fail("no fetch"), now: NOW }), { skipped: "no key" });
});

test("the public key matches the signing key, and tokens verify with it", async () => {
  const jwk = readJwk(JWK);
  const res = await call({ DB: fakeD1(), VAPID_PRIVATE_JWK: JWK }, "GET", "push/key");
  const { key } = await res.json();
  assert.equal(key, publicKey(jwk));
  const raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  assert.equal(raw.length, 65);
  const verifyKey = await crypto.subtle.importKey("raw", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const jwt = await vapidJwt(jwk, FCM, NOW);
  const [h, c, s] = jwt.split(".");
  const dec = (x) => Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, dec(s), new TextEncoder().encode(`${h}.${c}`)));
  const claims = JSON.parse(new TextDecoder().decode(dec(c)));
  assert.equal(claims.aud, "https://fcm.googleapis.com");
  assert.equal(claims.exp, Math.floor(NOW.getTime() / 1000) + 12 * 3600);
  assert.equal(readJwk("{bad"), null);
});

test("turning alerts on stores only the push address and the feed date the page had", async () => {
  const env = { DB: fakeD1(), VAPID_PRIVATE_JWK: JWK };
  assert.equal((await call(env, "POST", "push", { endpoint: FCM, seen: "2026-12-01", list: ["ignored"] })).status, 204);
  assert.equal((await call(env, "POST", "push", { endpoint: "https://evil.example/x" })).status, 400);
  assert.deepEqual(rows(env), [{ endpoint: FCM, sent_for: "2026-12-01", sent_at: null }]);
  const cols = env.DB.raw.prepare("SELECT name FROM pragma_table_info('push_subs')").all().map((r) => r.name);
  assert.deepEqual(cols, ["endpoint", "created_at", "sent_for", "sent_at"]);
  assert.equal((await call(env, "DELETE", "push", { endpoint: FCM })).status, 204);
  assert.deepEqual(rows(env), []);
  assert.equal((await call(env, "PUT", "push", { endpoint: FCM })).status, 405);
});

function fakeFetch(updated, statuses = {}) {
  const sent = [];
  const fn = async (url, init) => {
    if (url === FEED_URL) return new Response(JSON.stringify({ updated, items: [] }), { status: updated ? 200 : 503 });
    sent.push({ url, init });
    return new Response(null, { status: statuses[url] ?? 201 });
  };
  fn.sent = sent;
  return fn;
}

test("a browser is woken once per feed update, at most weekly, with an empty signed push", async () => {
  const env = { DB: fakeD1(), VAPID_PRIVATE_JWK: JWK };
  await call(env, "POST", "push", { endpoint: FCM, seen: "2026-12-01" });
  await call(env, "POST", "push", { endpoint: APPLE });

  // The feed hasn't moved since FCM subscribed: only APPLE (never woken) is due.
  let f = fakeFetch("2026-12-01");
  assert.deepEqual(await sendDue(env, { fetchFn: f, now: NOW }), { updated: "2026-12-01", due: 1, sent: 1, gone: 0 });
  assert.equal(f.sent[0].url, APPLE);
  assert.equal(f.sent[0].init.method, "POST");
  assert.equal(f.sent[0].init.body, undefined);
  assert.match(f.sent[0].init.headers.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);

  // News the next day: FCM is due; APPLE was woken a day ago, so it waits for the week.
  f = fakeFetch("2026-12-08");
  const later = new Date(NOW.getTime() + 86400000);
  assert.deepEqual(await sendDue(env, { fetchFn: f, now: later }), { updated: "2026-12-08", due: 1, sent: 1, gone: 0 });
  assert.equal(f.sent[0].url, FCM);
  // Run again the same hour: nobody is due.
  assert.equal((await sendDue(env, { fetchFn: fakeFetch("2026-12-08"), now: later })).due, 0);
  // A week after APPLE's last push it gets the news.
  f = fakeFetch("2026-12-08");
  assert.equal((await sendDue(env, { fetchFn: f, now: new Date(NOW.getTime() + WEEK_MS + 3600000) })).sent, 1);
  assert.equal(f.sent[0].url, APPLE);
});

test("an address the push service calls gone is deleted; a failed send is retried later", async () => {
  const env = { DB: fakeD1(), VAPID_PRIVATE_JWK: JWK };
  await call(env, "POST", "push", { endpoint: FCM });
  await call(env, "POST", "push", { endpoint: APPLE });
  const out = await sendDue(env, { fetchFn: fakeFetch("2026-12-08", { [FCM]: 410, [APPLE]: 500 }), now: NOW });
  assert.deepEqual(out, { updated: "2026-12-08", due: 2, sent: 0, gone: 1 });
  assert.deepEqual(rows(env), [{ endpoint: APPLE, sent_for: null, sent_at: null }]);
});

test("no feed, no pushes; a run sends at most a batch", async () => {
  const env = { DB: fakeD1(), VAPID_PRIVATE_JWK: JWK };
  for (let i = 0; i < BATCH + 5; i++) await call(env, "POST", "push", { endpoint: `${FCM}${i}` });
  assert.deepEqual(await sendDue(env, { fetchFn: fakeFetch(null), now: NOW }), { skipped: "no feed" });
  const f = fakeFetch("2026-12-08");
  assert.equal((await sendDue(env, { fetchFn: f, now: NOW })).sent, BATCH);
  assert.equal((await sendDue(env, { fetchFn: fakeFetch("2026-12-08"), now: NOW })).sent, 5);
});
