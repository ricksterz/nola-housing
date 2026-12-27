import { test } from "node:test";
import assert from "node:assert/strict";
import { citedText, openCases, openCasesNote } from "../src/lib/openCases.js";

const CASE = {
  no: "26-11927-MPM",
  filed: "2026-10-19",
  stage: "4 - Judgment",
  open: true,
  hearing: "2026-12-10",
  hearing_result: "Guilty",
  status_date: "2026-12-10",
  cited: ["sanitation", "roof"],
  unpaid: 1125,
  next_hearing: "2027-02-01",
};
const TODAY = "2026-12-22";
const show = (...cases) => openCases({ cases }, (d) => d, TODAY);

test("an open case says what was cited, what's unpaid and what's next", () => {
  const [c] = show(CASE, { ...CASE, no: "20-1", open: false });
  assert.equal(c.label, "Case 26-11927-MPM, filed 2026-10-19");
  assert.equal(c.value, "Stage: judgment · $1,125 listed as unpaid");
  assert.equal(c.note, "Cited for sanitation and roof. Hearing 2026-12-10: Guilty. Next hearing 2027-02-01. Last action 2026-12-10.");
});

test("closed cases and those with no open flag aren't called open", () => {
  assert.deepEqual(show({ ...CASE, open: false }, { ...CASE, open: undefined }), []);
  assert.deepEqual(openCases(undefined), []);
});

test("a hearing already past isn't announced, and missing details are left off", () => {
  assert.doesNotMatch(show({ ...CASE, next_hearing: "2026-12-01" })[0].note, /Next hearing/);
  const [bare] = show({ no: "12-5", open: true, stage: "2 - Title Research" });
  assert.equal(bare.label, "Case 12-5");
  assert.equal(bare.value, "Stage: title research");
  assert.equal(bare.note, "");
});

test("a long list of violations is cut, never to a single one more", () => {
  const names = (n) => Array.from({ length: n }, (_, i) => `v${i + 1}`);
  assert.equal(citedText(names(1)), "v1");
  assert.match(citedText(names(9)), /v8 and v9$/);
  assert.match(citedText(names(12)), /v8 and 4 more$/);
  assert.equal(citedText([]), null);
});

test("the note mentions fines only when some are listed, and always says to confirm", () => {
  const owed = openCasesNote({ cases: [CASE], as_of: TODAY });
  assert.match(owed, /tax bill as a lien/);
  const none = openCasesNote({ cases: [{ ...CASE, unpaid: undefined }], as_of: TODAY });
  assert.doesNotMatch(none, /lien/);
  assert.match(none, /Confirm the case and any balance with the City/);
});
