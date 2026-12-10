import assert from "node:assert/strict";
import { test } from "node:test";
import { applyPreview, previewFrom } from "../src/lib/preview.js";

test("glass is the default look", () => {
  assert.equal(previewFrom("", null), "glass");
  assert.equal(previewFrom("?q=1116+Vallette", null), "glass");
  assert.equal(previewFrom("?ui=whatever", null), "glass");
  assert.equal(previewFrom("", "something-old"), "glass");
});

test("?ui=classic switches to solid panels, the tab remembers it, ?ui=glass switches back", () => {
  assert.equal(previewFrom("?ui=classic", null), "classic");
  assert.equal(previewFrom("", "classic"), "classic");
  assert.equal(previewFrom("?ui=glass", "classic"), "glass");
});

function fakeWindow(search, stored) {
  const store = new Map(stored ? [["nola-ui-preview", stored]] : []);
  return {
    location: { search },
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    document: { documentElement: { dataset: {} } },
    store,
  };
}

test("the page gets data-ui=glass unless classic was asked for, and only a choice is remembered", () => {
  let w = fakeWindow("", null);
  assert.equal(applyPreview(w), "glass");
  assert.equal(w.document.documentElement.dataset.ui, "glass");
  assert.equal(w.store.size, 0);

  w = fakeWindow("?ui=classic", null);
  assert.equal(applyPreview(w), "classic");
  assert.equal(w.document.documentElement.dataset.ui, undefined);
  assert.equal(w.store.get("nola-ui-preview"), "classic");

  w = fakeWindow("", "classic");
  assert.equal(applyPreview(w), "classic");
  assert.equal(w.document.documentElement.dataset.ui, undefined);
});
