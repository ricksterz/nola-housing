import assert from "node:assert/strict";
import { test } from "node:test";
import { activeRental, cityKinds, hearingLabel, stageLabel } from "../src/lib/cityRecords.js";

test("case stages lose their number", () => {
  assert.equal(stageLabel("6 - Case Closed"), "Case closed");
  assert.equal(stageLabel("X - Processing"), "Processing");
  assert.equal(stageLabel("4 - Judgment"), "Judgment");
  assert.equal(stageLabel(null), null);
});

test("hearing results read plainly; pending ones aren't reported", () => {
  assert.equal(hearingLabel("Found Guilty"), "Guilty");
  assert.equal(hearingLabel("Guilty: Public Nuisance Blight"), "Guilty: Public Nuisance Blight");
  assert.equal(hearingLabel("Result Pending"), null);
  assert.equal(hearingLabel("Reset"), null);
  assert.equal(hearingLabel(""), null);
});

test("kinds with records, with the count beyond those shown", () => {
  const city = { permits: [{ no: "a" }, { no: "b" }], cases: [], rentals: [{ no: "r" }], counts: { permits: 14, rentals: 1 } };
  assert.deepEqual(
    cityKinds(city).map(({ kind, total, more }) => [kind, total, more]),
    [
      ["permits", 14, 12],
      ["rentals", 1, 0],
    ],
  );
  assert.deepEqual(cityKinds(null), []);
});

test("a rental license is active only when issued and not expired", () => {
  const today = "2026-12-11";
  assert.equal(activeRental({ rentals: [{ status: "Issued", expires: "2027-03-01" }] }, today), true);
  assert.equal(activeRental({ rentals: [{ status: "Issued", expires: "2026-01-01" }] }, today), false);
  assert.equal(activeRental({ rentals: [{ status: "Expired", expires: "2027-03-01" }] }, today), false);
  assert.equal(activeRental({}, today), false);
});
