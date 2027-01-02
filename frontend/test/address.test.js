import assert from "node:assert/strict";
import test from "node:test";
import {
  indexAddressEquals,
  indexAddressStartsWith,
  parseAddress,
  stripPlaceSuffix,
  uspsStyle,
} from "../src/lib/address.js";

test("parseAddress keeps the street and drops city, state and ZIP with or without commas", () => {
  assert.deepEqual(parseAddress("1300 Perdido St, New Orleans, LA 70112"), {
    street: "1300 PERDIDO ST",
    unit: null,
  });
  assert.deepEqual(parseAddress("1300 Perdido St New Orleans LA 70112"), {
    street: "1300 PERDIDO ST",
    unit: null,
  });
  assert.deepEqual(parseAddress("1300 Perdido St New Orleans LA 70112-1234"), {
    street: "1300 PERDIDO ST",
    unit: null,
  });
  assert.deepEqual(parseAddress("1300 Perdido Street New Orleans"), {
    street: "1300 PERDIDO ST",
    unit: null,
  });
  assert.deepEqual(parseAddress("130 Andrea Avenue River Ridge"), {
    street: "130 ANDREA AVE",
    unit: null,
  });
  assert.deepEqual(parseAddress("100 Stevens Pl Harahan LA"), {
    street: "100 STEVENS PL",
    unit: null,
  });
  assert.deepEqual(parseAddress("1300 Perdido St; New Orleans"), {
    street: "1300 PERDIDO ST",
    unit: null,
  });
  assert.deepEqual(parseAddress("1300 Perdido St, New Orleans, LA 70112, USA"), {
    street: "1300 PERDIDO ST",
    unit: null,
  });
});

test("parseAddress leaves a Kenner or Chalmette suffix on, so those lookups stay a miss", () => {
  assert.equal(parseAddress("800 W Esplanade Ave Kenner LA").street, "800 W ESPLANADE AVE KENNER");
  assert.equal(parseAddress("200 W Judge Perez Dr Chalmette").street, "200 W JUDGE PEREZ DR CHALMETTE");
});

test("parseAddress still reads units, spelled-out types, directions and ordinals", () => {
  assert.deepEqual(parseAddress("2201 Houma Blvd Apt 308"), { street: "2201 HOUMA BLVD", unit: "308" });
  assert.deepEqual(parseAddress("2201 Houma Blvd #308"), { street: "2201 HOUMA BLVD", unit: "308" });
  assert.deepEqual(parseAddress("2201 Houma Blvd Unit 308, Metairie, LA 70001"), {
    street: "2201 HOUMA BLVD",
    unit: "308",
  });
  assert.deepEqual(parseAddress("417 South Solomon Street"), { street: "417 S SOLOMON ST", unit: null });
  assert.deepEqual(parseAddress("1530 Saint Charles Avenue"), { street: "1530 ST CHARLES AVE", unit: null });
  assert.deepEqual(parseAddress("130 Tenth St"), { street: "130 10TH ST", unit: null });
  assert.deepEqual(parseAddress("#1300 Perdido St"), { street: "1300 PERDIDO ST", unit: null });
});

test("stripPlaceSuffix does not eat a street named Metairie or a bare city query", () => {
  assert.equal(stripPlaceSuffix("2401 METAIRIE RD"), "2401 METAIRIE RD");
  assert.equal(stripPlaceSuffix("NEW ORLEANS"), "NEW ORLEANS");
  assert.equal(stripPlaceSuffix("METAIRIE"), "METAIRIE");
  assert.equal(uspsStyle("417 SOUTH SOLOMON STREET"), "417 S SOLOMON ST");
});

test("index matching accepts the roll's spelled-out form after the query is abbreviated", () => {
  assert.equal(indexAddressEquals("130 EAST POINT CT", "130 E POINT CT"), true);
  assert.equal(indexAddressEquals("101 HORSESHOE BEND", "101 HORSESHOE BND"), true);
  assert.equal(indexAddressEquals("10 OAK ALLEY", "10 OAK ALY"), true);
  assert.equal(indexAddressEquals("180 FOURTH ST", "180 4TH ST"), true);
  assert.equal(indexAddressStartsWith("130 EAST POINT CT", "130 E POINT"), true);
  assert.equal(indexAddressEquals("1300 PERDIDO ST", "1300 PERDIDO ST"), true);
  assert.equal(indexAddressEquals("1300 PERDIDO ST", "1300 POYDRAS ST"), false);
});
