import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_DATA_WISH,
  MAX_DECIDING,
  alreadyAsked,
  feedbackAvailable,
  feedbackPayload,
  rememberAsked,
  submitFeedback,
} from "../src/lib/feedback.js";

function memory() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  };
}

test("a lookup is asked at most once on this device", () => {
  const store = memory();
  assert.equal(alreadyAsked("Magazine St", store), false);
  rememberAsked("Magazine St", store);
  assert.equal(alreadyAsked("magazine st", store), true);
  assert.equal(alreadyAsked("Esplanade Ave", store), false);
});

test("the payload keeps parish, ZIP and lookup, and caps the notes", () => {
  const body = feedbackPayload({
    helpful: "no",
    deciding: `  ${"x".repeat(MAX_DECIDING + 20)}  `,
    data_wish: `  ${"y".repeat(MAX_DATA_WISH + 20)}  `,
    parish: "jefferson",
    zip: "70005",
    slug: "  420 Bonnabel Blvd  ",
    page: "/property/?q=secret",
    website: "",
  });
  assert.deepEqual(body, {
    helpful: "no",
    deciding: "x".repeat(MAX_DECIDING),
    data_wish: "y".repeat(MAX_DATA_WISH),
    site: "atlas",
    page: "/property/",
    parish: "jefferson",
    zip: "70005",
    slug: "420 Bonnabel Blvd",
    website: "",
  });
  assert.equal(feedbackPayload({ helpful: "yes", parish: "orleans", zip: "7011", slug: "a" }).zip, "");
});

test("health is true only when the Worker answers ok", async () => {
  assert.equal(await feedbackAvailable(async () => ({ ok: true, json: async () => ({ ok: true }) })), true);
  assert.equal(await feedbackAvailable(async () => ({ ok: false, json: async () => ({ ok: true }) })), false);
  assert.equal(
    await feedbackAvailable(async () => {
      throw new Error("down");
    }),
    false
  );
});

test("submit posts JSON to the Worker and ignores a failed send", async () => {
  const calls = [];
  await submitFeedback(
    { helpful: "yes", deciding: "Buying", parish: "orleans", zip: "70115", slug: "Magazine St" },
    async (url, init) => {
      calls.push({ url, init });
      return { ok: true };
    }
  );
  assert.equal(calls[0].url, "/api/feedback/submit");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(JSON.parse(calls[0].init.body).slug, "Magazine St");
  await assert.rejects(
    () => submitFeedback({ helpful: "yes", parish: "orleans", slug: "x" }, async () => ({ ok: false })),
    /unavailable/
  );
});
