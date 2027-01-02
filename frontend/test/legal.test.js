// The site's Terms and Privacy text (data/legal.json): placeholders fill the same way as
// etl/prerender.py legal_fill (tests/test_prerender.py checks the same sentences there).
import assert from "node:assert/strict";
import { test } from "node:test";
import { legal, legalFill } from "../src/lib/legal.js";

const unregistered = { ...legal, operator: null, operator_full: null, contact: null };
// A made-up company: the real name stays out of the repo until it's registered and filled in.
const registered = { ...legal, operator: "Example Labs LLC", operator_full: "Example Labs LLC, a Louisiana limited liability company" };
const all = JSON.stringify([legal.terms, legal.privacy]);

test("until the LLC is registered, the pages name the site, not a company", () => {
  const text = legalFill(`${legal.terms.intro} {owner} {parties} {same_operator}`, unregistered);
  assert.match(text, /independent project based in Louisiana/);
  assert.doesNotMatch(text, /LLC/);
});

test("once registered, one change names the company everywhere", () => {
  const text = legalFill(`${legal.terms.intro} {parties}`, registered);
  assert.match(text, /is operated by Example Labs LLC, a Louisiana limited liability company/);
  assert.match(text, /Example Labs LLC and its members, managers and contributors/);
});

test("legal.json carries no internal notes (the app bundles it)", () => {
  for (const key of Object.keys(legal)) assert.doesNotMatch(key, /^_|when_registered/);
});

test("the terms and privacy policy cover School Finder, FloodLens and People", () => {
  for (const doc of [legal.terms, legal.privacy]) {
    assert.match(doc.intro, /schools\.nolaatlas\.com/);
    assert.match(doc.intro, /flood\.nolaatlas\.com/);
    assert.match(doc.intro, /people\.nolaatlas\.com/);
  }
});

test("the privacy policy describes property-report counts without the address", () => {
  const usage = legal.privacy.sections.find((s) => s.heading === "Usage counts").paragraphs.join(" ");
  assert.match(usage, /never receive the addresses, names or parcel numbers you search for/);
  assert.match(usage, /parish and ZIP/);
  assert.match(usage, /never the address/);
  assert.match(usage, /Sharing a report counts the share method/);
  const browser = legal.privacy.sections.find((s) => s.heading === "In your browser").paragraphs.join(" ");
  assert.match(browser, /last property-report lookup/);
  assert.match(browser, /without sending the address/);
});

test("the privacy policy describes People's Google Analytics", () => {
  const people = legal.privacy.sections.find((s) => s.heading === "People").paragraphs.join(" ");
  assert.doesNotMatch(people, /has no analytics/);
  assert.match(people, /same Google Analytics as the other sites/);
  assert.match(people, /Global Privacy Control/);
  assert.match(people, /page path only/);
  assert.match(people, /Insights link was opened/);
});

test("the privacy policy describes optional feedback on the NOLA Atlas sites", () => {
  const feedback = legal.privacy.sections.find((s) => s.heading === "Feedback").paragraphs.join(" ");
  assert.match(feedback, /whether a page helped/);
  assert.match(feedback, /what data you wish we had/);
  assert.match(feedback, /flood\.nolaatlas\.com/);
  assert.match(feedback, /schools\.nolaatlas\.com/);
  assert.match(feedback, /people\.nolaatlas\.com/);
  assert.match(feedback, /parish and ZIP/);
  assert.match(feedback, /hello@nolaatlas\.com/);
  assert.match(feedback, /never the notes/);
  assert.match(feedback, /400 days/);
  assert.doesNotMatch(feedback, /email address you/);
  const browser = legal.privacy.sections.find((s) => s.heading === "In your browser").paragraphs.join(" ");
  assert.match(browser, /feedback prompt/);
});

test("every placeholder in the text is one the fill knows", () => {
  for (const l of [unregistered, registered]) assert.doesNotMatch(legalFill(all, l), /\{[a-z_]+\}/);
});

test("the terms keep the clauses this site relies on", () => {
  const t = JSON.stringify(legal.terms).toLowerCase();
  for (const clause of [
    "not a consumer reporting agency",
    "not an official flood zone determination",
    "to the fullest extent permitted by law",
    "louisiana civil code article 2004",
    "fair housing act",
    "create any professional relationship",
    "(indemnify)",
    "the rest stays in effect",
  ]) assert.ok(t.includes(clause), clause);
});
