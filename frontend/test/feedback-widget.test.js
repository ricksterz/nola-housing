import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const src = readFileSync(new URL("../public/feedback-widget.js", import.meta.url), "utf8");

test("the shared widget is a self-contained embed for the sister sites", () => {
  assert.match(src, /data-site/);
  assert.match(src, /What data do you wish we had\?/);
  assert.match(src, /What were you deciding\?/);
  assert.match(src, /\/health/);
  assert.match(src, /feedback_submit/);
  assert.match(src, /globalPrivacyControl/);
  assert.match(src, /nolaatlas\.com\/api\/feedback/);
  assert.match(src, /localStorage/);
  assert.doesNotMatch(src, /location\.search/);
});
