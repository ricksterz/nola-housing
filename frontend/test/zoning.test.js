import { test } from "node:test";
import assert from "node:assert/strict";
import { articleUrl, historicReview, zoningStats } from "../src/lib/zoning.js";

test("zoning shows the code, its name and the ordinance article", () => {
  const [zone, historic] = zoningStats({
    zone: "HU-RD2",
    name: "Historic Urban Two-Family Residential District",
    article: 11,
    district: "Uptown",
    control: "Partial",
    body: "NOHDLC",
  });
  assert.equal(zone.value, "HU-RD2");
  assert.equal(zone.note, "Historic Urban Two-Family Residential District.");
  assert.equal(zone.link.href, "https://czo.nola.gov/article-11/");
  assert.equal(historic.value, "Uptown · partial control");
});

test("a parcel the City's maps don't cover gets no section", () => {
  assert.deepEqual(zoningStats(undefined), []);
  assert.equal(articleUrl(undefined), null);
  assert.equal(articleUrl("11/evil"), null);
});

test("each level of review says what it covers, and no more", () => {
  const full = historicReview({ district: "Bywater", control: "Full", body: "NOHDLC" });
  assert.match(full.note, /exterior changes that can be seen from the street/);
  const demolition = historicReview({ district: "Mid-City", control: "Partial", body: "NOHDLC" });
  assert.match(demolition.note, /reviews demolition here.*not other exterior work/);
  // Partial districts with their own rules: no claim that only demolition is reviewed.
  for (const district of ["Garden District", "Tremé", "Esplanade Ridge"]) {
    const other = historicReview({ district, control: "Partial", body: "NOHDLC" });
    assert.match(other.note, /reviews some work here/);
    assert.doesNotMatch(other.note, /not other exterior work/);
  }
  const quarter = historicReview({ district: "Vieux Carré", control: "Full", body: "VCC" });
  assert.match(quarter.note, /Vieux Carré Commission must approve all exterior work/);
});

test("outside a district it still mentions landmarks", () => {
  const none = historicReview({});
  assert.equal(none.value, "Not in one");
  assert.match(none.note, /landmark/);
});
