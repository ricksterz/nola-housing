import { test } from "node:test";
import assert from "node:assert/strict";
import { buildingFacts, buildingSource } from "../src/lib/buildingFacts.js";

const labels = (s) => buildingFacts(s).map((x) => x.label);

test("a home built since 2012 shows its permit's rooms and size, dated", () => {
  const facts = buildingFacts(
    {
      footprint: 1599,
      home: { permit: "14-30705-NEWC", finished: "2015-06-09", beds: 3, baths: 2.5, sqft: 1712 },
      as_of: "2026-12-22",
    },
    (d) => `on ${d}`
  );
  assert.deepEqual(
    facts.map((f) => f.value),
    ["on 2015-06-09", "3", "2.5", "1,712 sq ft", "≈ 1,599 sq ft"]
  );
  assert.match(facts[0].note, /14-30705-NEWC/);
  assert.match(facts[3].note, /not measured/);
});

test("a footprint is never offered as living area, and says what else is on the lot", () => {
  const [one] = buildingFacts({ footprint: 1831 });
  assert.equal(one.label, "Building footprint");
  assert.match(one.note, /Not living area/);
  assert.doesNotMatch(one.note, /other structure/);
  const [two] = buildingFacts({ footprint: 1831, others: 1 });
  assert.equal(two.label, "Largest building's footprint");
  assert.match(two.note, /1 other structure on the lot/);
  assert.match(buildingFacts({ footprint: 1831, others: 2 })[0].note, /2 other structures/);
});

test("a two-family permit says its rooms cover both units", () => {
  const facts = buildingFacts({ home: { permit: "X", finished: "2022-12-07", two_family: true, beds: 6 } });
  assert.match(facts[1].note, /both units together/);
});

test("figures the permit leaves out are left off, and no data means no section", () => {
  assert.deepEqual(labels({ home: { permit: "X", finished: "2022-12-07" } }), ["New home signed off"]);
  assert.deepEqual(buildingFacts(undefined), []);
  assert.deepEqual(buildingFacts({ as_of: "2026-12-22" }), []);
});

test("the source line names only what the section used", () => {
  assert.doesNotMatch(buildingSource({ footprint: 1831, as_of: "2026-12-22" }), /permit/);
  assert.doesNotMatch(buildingSource({ home: {}, as_of: "2026-12-22" }), /outline/);
  assert.match(buildingSource({ home: {}, footprint: 1, as_of: "2026-12-22" }), /permits and building outlines.*2026-12-22/);
});
