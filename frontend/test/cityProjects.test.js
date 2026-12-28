import { test } from "node:test";
import assert from "node:assert/strict";
import { addressParts, distanceToLine, planningCases, streetWork } from "../src/lib/cityProjects.js";

const TODAY = "2026-12-28";
const same = (d) => d;
const HOME = { lat: 29.95, lng: -90.1, address: "315 S DUPRE ST" };
const north = (m) => 29.95 + m / 111195; // a latitude this many meters north of home
const block = (m, over = {}) => ({ project: 0, line: [[-90.101, north(m)], [-90.099, north(m)]], work: "Full Reconstruction", street: "S DUPRE ST", low: 300, high: 399, ...over });
const PLANNED = { name: "Dupre", phase: "Planned", start: "Oct–Dec 2027", finish: "Jul–Sep 2028", finish_by: "2028-09-30" };
const BUILDING = { name: "Milan", phase: "Construction", start: "2024-05-29", finish: "Apr–Jun 2026", finish_by: "2026-06-30" };
const works = (projects, blocks, home = HOME) => streetWork({ projects, blocks }, home, same, TODAY);

test("distance is to the line, not to its ends", () => {
  assert.ok(Math.abs(distanceToLine(HOME.lat, HOME.lng, block(100).line) - 100) < 1);
  assert.ok(distanceToLine(29.95, -90.1, [[-90.098, 29.95], [-90.097, 29.95]]) > 190);
});

test("addresses with ranges and letters", () => {
  assert.deepEqual(addressParts("4323-4325 THALIA ST"), { low: 4323, high: 4325, street: "THALIA ST" });
  assert.deepEqual(addressParts("315A S DUPRE ST, New Orleans"), { low: 315, high: 315, street: "S DUPRE ST" });
  assert.equal(addressParts("PALMYRA ST"), null);
  assert.equal(addressParts(null), null);
});

test("the address's own block leads, and says what work and when", () => {
  const [first, ...rest] = works([PLANNED], [block(60, { low: 400, high: 499 }), block(15, { pipes: ["sewer", "water"] })]);
  assert.equal(rest.length, 0);
  assert.equal(first.value, "Planned · Oct–Dec 2027 to Jul–Sep 2028");
  assert.equal(first.note, "This block (the 300 block of S Dupre St): full street reconstruction, with work on the sewer and water lines. 1 more block nearby.");
});

test("another block says how far, and a finish date that has passed is flagged", () => {
  const [w] = works([BUILDING], [block(60, { low: 400, high: 499 })]);
  assert.equal(w.value, "Under construction · listed finish Apr–Jun 2026");
  assert.match(w.note, /^The 400 block of S Dupre St, about 200 ft away: full street reconstruction\. That finish date has passed/);
});

test("this block first, then work under way; far blocks are left out", () => {
  const projects = [PLANNED, BUILDING, { name: "Far", phase: "Planned" }, { name: "Own", phase: "Planned" }];
  const other = { low: 900, high: 999 };
  const out = works(projects, [block(30, other), block(90, { ...other, project: 1 }), block(400, { project: 2 }), block(15, { project: 3 })]);
  assert.deepEqual(out.map((w) => w.label), ["Own", "Milan", "Dupre"]);
});

test("a plan whose dates have passed or were never set has no current dates", () => {
  const old = { ...PLANNED, start: "Jan–Mar 2023", finish: "Jan–Mar 2024", finish_by: "2024-03-31" };
  assert.equal(works([old], [block(15)])[0].value, "Planned · no current dates listed");
  assert.equal(works([{ name: "x", phase: "Planned" }], [block(15, { work: undefined })])[0].value, "Planned · no current dates listed");
});

const kase = (over) => ({ no: "ZD005-27", kinds: ["Conditional Use"], filed: "2026-11-11", open: true, addresses: ["915 NEWTON ST"], lat: north(90), lng: -90.1, ...over });
const plans = (...cases) => planningCases({ cases }, HOME, same, TODAY);

test("a planning case says what it is, where, its step and its hearing", () => {
  const [c] = plans(kase({ step: "Notify Property Owners", hearing: "2027-01-12", hearing_by: "City Planning Commission" }));
  assert.equal(c.label, "Case ZD005-27, filed 2026-11-11");
  assert.equal(c.value, "Conditional use · 915 Newton St, about 300 ft away");
  assert.equal(c.note, "Asks for a use the zoning allows only with City Council approval. Open. Latest step: Notify Property Owners. Hearing listed for 2027-01-12, City Planning Commission.");
});

test("this address first, then a coming hearing, then open, then closed", () => {
  const out = plans(
    kase({ no: "closed", open: false, filed: "2026-12-01" }),
    kase({ no: "open" }),
    kase({ no: "heard", hearing: "2026-12-01", filed: "2025-01-01" }),
    kase({ no: "hearing", hearing: "2027-01-12", filed: "2025-01-01" }),
    kase({ no: "own", open: false, addresses: ["1 A ST", "313-317 S DUPRE ST"], lat: north(400) }),
    kase({ no: "far", lat: north(400) }),
  );
  assert.deepEqual(out.map((c) => c.label.split(/[ ,]/)[1]), ["own", "hearing", "open", "heard", "closed"]);
  assert.match(out[0].value, /this address$/);
  assert.ok(!out[3].note.includes("Hearing"));
});

test("two kinds in one case, several addresses, and one we have no words for", () => {
  const [c] = plans(kase({ kinds: ["Zoning Change", "Conditional Use"], addresses: ["2001-2003 ROYAL ST", "1 A ST", "2 A ST"] }));
  assert.match(c.value, /^Zoning change and conditional use · 2001-2003 Royal St and 2 more, about/);
  assert.match(plans(kase({ kinds: ["Minor Map Adjustment"] }))[0].value, /^Minor Map Adjustment/);
});

test("the City's shorthand is spelled out, and a notice shows no step", () => {
  assert.match(plans(kase({ step: "BZA Hearing" }))[0].note, /Latest step: Board of Zoning Adjustments Hearing\.$/);
  assert.match(plans(kase({ kinds: ["NPP Notifications"], step: "NPP Generated" }))[0].note, /An application may follow\. Open\.$/);
});

test("nothing without data or a map point", () => {
  assert.deepEqual(streetWork(null, HOME), []);
  assert.deepEqual(planningCases({ as_of: null, cases: [] }, HOME), []);
  assert.deepEqual(planningCases({ cases: [kase({})] }, { lat: null, lng: null }), []);
});
