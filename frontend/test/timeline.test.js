import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTimeline, byYear, timelineKinds } from "../src/lib/timeline.js";

const data = {
  parcel: { last_sale_date: "2019-06-01", last_sale_price: 250000 },
  city: {
    permits: [
      { no: "26-1", filed: "2026-03-04", type: "Renovation" },
      { no: "24-1", issued: "2024-05-07" }, // no filing date: dated by issue
    ],
    cases: [{ no: "22-1", filed: "2022-05-02" }, { no: "x" }], // undated: left out
    rentals: [{ no: "23-1", issued: "2024-04-01", applied: "2023-07-01" }],
    counts: { permits: 14, cases: 2, rentals: 1 },
  },
  changes: [{ date: "2026-03-04", field: "assessed", old: "20000", new: "21000", tax_year: 2026 }],
};

test("every dated record, newest first; a tie keeps a fixed kind order", () => {
  const items = buildTimeline(data);
  assert.deepEqual(
    items.map((i) => [i.date, i.kind]),
    [
      ["2026-03-04", "permit"],
      ["2026-03-04", "roll"],
      ["2024-05-07", "permit"],
      ["2024-04-01", "rental"],
      ["2022-05-02", "case"],
      ["2019-06-01", "sale"],
    ],
  );
  assert.equal(items[1].record.to, 21000); // roll changes are read back
  assert.deepEqual(buildTimeline(null), []);
});

test("a sale the roll changes already record isn't listed twice", () => {
  const items = buildTimeline({
    parcel: { last_sale_date: "2026-01-05", last_sale_price: 310000 },
    changes: [{ date: "2026-02-01", field: "sale", old: null, new: "2026-01-05|310000" }],
  });
  assert.deepEqual(items.map((i) => i.kind), ["roll"]);
});

test("kinds come with the City's counts beyond those carried", () => {
  const kinds = timelineKinds(buildTimeline(data), data.city);
  assert.deepEqual(
    kinds.map(({ kind, shown, more }) => [kind, shown, more]),
    [
      ["permit", 2, 12],
      ["case", 1, 1],
      ["rental", 1, 0],
      ["roll", 1, 0],
      ["sale", 1, 0],
    ],
  );
});

test("grouped by year", () => {
  assert.deepEqual(
    byYear(buildTimeline(data)).map((g) => [g.year, g.items.length]),
    [
      ["2026", 2],
      ["2024", 2],
      ["2022", 1],
      ["2019", 1],
    ],
  );
});
