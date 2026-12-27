import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_RECENT, parseRecent, readRecent, rememberSearch } from "../src/lib/recentSearches.js";

function memory() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  };
}

test("a stored list reads back clean: junk, unknown kinds and repeats are dropped", () => {
  const stored = JSON.stringify({
    v: 1,
    items: [
      { kind: "q", id: "420 Bonnabel Blvd", label: "420 Bonnabel Blvd, Metairie" },
      { kind: "owner", id: "nope" },
      { kind: "q", id: "" },
      { kind: "q", id: "420 Bonnabel Blvd" },
      { kind: "street", id: "magazine-st", label: "Magazine St" },
    ],
  });
  assert.deepEqual(
    parseRecent(stored).map((it) => it.id),
    ["420 Bonnabel Blvd", "magazine-st"]
  );
});

test("remembering a lookup puts it first and never grows past the limit", () => {
  const store = memory();
  rememberSearch({ kind: "street", id: "magazine-st", label: "Magazine St" }, store);
  rememberSearch({ kind: "q", id: "1 Main St", label: "1 Main St" }, store);
  rememberSearch({ kind: "street", id: "magazine-st", label: "Magazine St" }, store);
  assert.deepEqual(
    readRecent(store).map((it) => it.id),
    ["magazine-st", "1 Main St"]
  );
  for (let i = 0; i < MAX_RECENT + 3; i++) rememberSearch({ kind: "q", id: `${i} Oak St` }, store);
  assert.equal(readRecent(store).length, MAX_RECENT);
  assert.equal(readRecent(store)[0].id, `${MAX_RECENT + 2} Oak St`);
});

test("a blocked store still returns a list and does not throw", () => {
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(readRecent(blocked), []);
  assert.equal(rememberSearch({ kind: "q", id: "1 Main St" }, blocked)[0].id, "1 Main St");
});
