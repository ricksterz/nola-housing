import assert from "node:assert/strict";
import test from "node:test";
import { expandUnitGroups, filedAs } from "../src/lib/building.js";

test("a searched alias keeps its street beside the roll's address", () => {
  assert.deepEqual(filedAs("1300 Perdido St, New Orleans, LA 70113", "1227 Poydras St"), {
    asked: "1300 Perdido St",
    filed: "1227 Poydras St",
  });
  assert.equal(filedAs("1227 Poydras St", "1227 Poydras St, New Orleans, LA 70113"), null);
  assert.equal(filedAs("", "1227 Poydras St"), null);
});

test("a short unit list, or a single owner, starts expanded", () => {
  assert.equal(expandUnitGroups(1, 3), true);
  assert.equal(expandUnitGroups(1, 40), true);
  assert.equal(expandUnitGroups(4, 8), true);
  assert.equal(expandUnitGroups(4, 9), false);
});
