import assert from "node:assert/strict";
import { test } from "node:test";
import { previewFrom } from "../src/lib/preview.js";

test("the glass preview is off unless asked for", () => {
  assert.equal(previewFrom("", null), null);
  assert.equal(previewFrom("?q=1116+Vallette", null), null);
  assert.equal(previewFrom("?ui=whatever", null), null);
});

test("?ui=glass turns it on, the tab remembers it, ?ui=classic turns it off", () => {
  assert.equal(previewFrom("?ui=glass", null), "glass");
  assert.equal(previewFrom("", "glass"), "glass");
  assert.equal(previewFrom("?ui=classic", "glass"), null);
  assert.equal(previewFrom("", "something-old"), null);
});
