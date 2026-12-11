import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSale, readChange } from "../src/lib/changes.js";

test("sales read back with or without a date", () => {
  assert.deepEqual(parseSale("2026-01-05|310000"), { date: "2026-01-05", price: 310000 });
  assert.deepEqual(parseSale("|150000"), { date: null, price: 150000 });
  assert.equal(parseSale(null), null);
});

test("money changes carry their move", () => {
  const c = readChange({ date: "2026-12-01", field: "assessed", old: "20000", new: "21000", tax_year: 2026 });
  assert.equal(c.from, 20000);
  assert.equal(c.to, 21000);
  assert.equal(c.pct, 5);
  assert.equal(c.label, "Assessed value");
  assert.equal(readChange({ date: "2026-12-01", field: "mailing", old: "a", new: "b" }), null);
});

test("a redacted owner change keeps the change without names", () => {
  const c = readChange({ date: "2026-12-01", field: "owner", old: null, new: null });
  assert.equal(c.from, null);
  assert.equal(c.to, null);
});
