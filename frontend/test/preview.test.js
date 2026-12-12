import assert from "node:assert/strict";
import { test } from "node:test";
import { applyPreview, previewFrom, wantsSolid } from "../src/lib/preview.js";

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

function fakeWindow(search, stored, matching = []) {
  const store = new Map(stored ? [["nola-ui-preview", stored]] : []);
  return {
    location: { search },
    matchMedia: (q) => ({ matches: matching.includes(q), addEventListener() {} }),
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

test("less transparency or more contrast keeps the solid panels; a setting the browser doesn't know doesn't", () => {
  let w = fakeWindow("", null, ["(prefers-reduced-transparency: reduce)"]);
  assert.equal(applyPreview(w), "glass");
  assert.equal(w.document.documentElement.dataset.ui, undefined);

  w = fakeWindow("?ui=glass", null, ["(prefers-contrast: more)"]);
  applyPreview(w);
  assert.equal(w.document.documentElement.dataset.ui, undefined);

  // Safari and Firefox: matchMedia answers false for prefers-reduced-transparency, so glass shows.
  w = fakeWindow("", null, []);
  applyPreview(w);
  assert.equal(w.document.documentElement.dataset.ui, "glass");
  assert.equal(wantsSolid({}), false);
  assert.equal(wantsSolid({ matchMedia: () => { throw new Error("old"); } }), false);
});
