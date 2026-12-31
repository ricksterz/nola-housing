import assert from "node:assert/strict";
import { test } from "node:test";
import { DAILY_CAP, KEEP_DAYS, MAX_DECIDING, handle, parseFeedback, sweep } from "../src/handler.js";
import { fakeD1, fakeLimit, fakeMail } from "./d1.js";

const BODY = {
  helpful: "yes",
  deciding: "Whether to buy",
  parish: "orleans",
  zip: "70115",
  slug: "Magazine St, New Orleans",
};

function env(extra = {}) {
  return { DB: fakeD1(), EMAIL: fakeMail(), RATE_LIMITER: fakeLimit(), ...extra };
}

function call(e, method, path, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    init.headers["content-type"] ??= "application/json";
  }
  return handle(new Request(`https://nolaatlas.com/api/feedback/${path}`, init), e, new Date("2026-12-31T15:00:00.000Z"));
}

test("health answers so the site can show the prompt", async () => {
  const res = await call(env(), "GET", "health");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("a response is stored and emailed to hello@, with no IP or user agent", async () => {
  const e = env();
  const res = await call(e, "POST", "submit", BODY, { "cf-connecting-ip": "203.0.113.9", "user-agent": "TestBrowser" });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  const row = e.DB.raw.prepare("SELECT helpful, deciding, parish, zip, slug, emailed FROM feedback").get();
  assert.deepEqual({ ...row }, {
    helpful: "yes",
    deciding: "Whether to buy",
    parish: "orleans",
    zip: "70115",
    slug: "Magazine St, New Orleans",
    emailed: 1,
  });
  assert.equal(e.EMAIL.sent.length, 1);
  assert.equal(e.EMAIL.sent[0].to, "hello@nolaatlas.com");
  assert.equal(e.EMAIL.sent[0].from.email, "feedback@nolaatlas.com");
  assert.match(e.EMAIL.sent[0].text, /Did this help\? yes/);
  assert.match(e.EMAIL.sent[0].text, /Whether to buy/);
  assert.doesNotMatch(JSON.stringify(e.EMAIL.sent[0]), /203\.0\.113\.9|TestBrowser/);
  const cols = e.DB.raw.prepare("PRAGMA table_info(feedback)").all().map((c) => c.name);
  assert.deepEqual(cols, ["id", "helpful", "deciding", "parish", "zip", "slug", "created_at", "emailed"]);
});

test("the optional note can be left blank", async () => {
  const e = env();
  const res = await call(e, "POST", "submit", { ...BODY, deciding: "  " });
  assert.equal(res.status, 200);
  assert.equal(e.DB.raw.prepare("SELECT deciding FROM feedback").get().deciding, null);
});

test("a filled honeypot stores nothing and still answers ok", async () => {
  const e = env();
  const res = await call(e, "POST", "submit", { ...BODY, website: "https://spam.example" });
  assert.equal(res.status, 200);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM feedback").get().n, 0);
  assert.equal(e.EMAIL.sent.length, 0);
});

test("malformed requests are refused", async () => {
  const e = env();
  assert.equal((await call(e, "POST", "submit", { ...BODY, helpful: "maybe" })).status, 400);
  assert.equal((await call(e, "POST", "submit", { ...BODY, parish: "east baton rouge" })).status, 400);
  assert.equal((await call(e, "POST", "submit", { ...BODY, slug: "" })).status, 400);
  assert.equal((await call(e, "POST", "submit", "not json")).status, 400);
  assert.equal((await call(e, "POST", "submit", BODY, { "content-type": "text/plain" })).status, 415);
  assert.equal((await call(e, "GET", "submit")).status, 405);
  assert.equal((await call(e, "POST", "nope", BODY)).status, 404);
  assert.equal(parseFeedback({ ...BODY, deciding: "x".repeat(MAX_DECIDING + 40) }).deciding.length, MAX_DECIDING);
});

test("another site's pages are turned away", async () => {
  const res = await call(env(), "POST", "submit", BODY, { origin: "https://evil.example" });
  assert.equal(res.status, 403);
});

test("the rate limiter turns a burst away", async () => {
  const e = env({ RATE_LIMITER: fakeLimit({ allow: false }) });
  const res = await call(e, "POST", "submit", BODY, { "cf-connecting-ip": "203.0.113.9" });
  assert.equal(res.status, 429);
  assert.equal(e.RATE_LIMITER.keys[0], "203.0.113.9");
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM feedback").get().n, 0);
});

test("a day's cap stops a flood of stored responses", async () => {
  const e = env();
  const now = new Date("2026-12-31T15:00:00.000Z");
  const insert = e.DB.raw.prepare(
    "INSERT INTO feedback (helpful, parish, slug, created_at, emailed) VALUES ('yes', 'orleans', 'x', ?, 1)"
  );
  for (let i = 0; i < DAILY_CAP; i++) insert.run("2026-12-31T12:00:00.000Z");
  const res = await handle(
    new Request("https://nolaatlas.com/api/feedback/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(BODY),
    }),
    e,
    now
  );
  assert.equal(res.status, 429);
});

test("mail that failed is retried, and old rows are deleted", async () => {
  const e = env({ EMAIL: { send: async () => { throw new Error("not ready"); } } });
  await call(e, "POST", "submit", BODY);
  assert.equal(e.DB.raw.prepare("SELECT emailed FROM feedback").get().emailed, 0);
  e.EMAIL = fakeMail();
  e.DB.raw.prepare("UPDATE feedback SET created_at = ?").run("2025-01-01T00:00:00.000Z");
  const deleted = await sweep(e, new Date("2026-12-31T09:17:00.000Z"));
  assert.equal(deleted, 1);
  assert.equal(KEEP_DAYS, 400);
});

test("sweep retries unsent mail without deleting a fresh row", async () => {
  const e = env({ EMAIL: { send: async () => { throw new Error("not ready"); } } });
  await call(e, "POST", "submit", BODY);
  e.EMAIL = fakeMail();
  assert.equal(await sweep(e), 0);
  assert.equal(e.EMAIL.sent.length, 1);
  assert.equal(e.DB.raw.prepare("SELECT emailed FROM feedback").get().emailed, 1);
});
