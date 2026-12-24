import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readThemeChoice, themeCookie } from "../src/lib/themeChoice.js";

test("the choice is read from the shared cookie, and nothing else counts as one", () => {
  assert.equal(readThemeChoice("_ga=1; atlas_theme=light"), "light");
  assert.equal(readThemeChoice("atlas_theme=dark; _ga=1"), "dark");
  for (const c of ["", "theme=light", "xatlas_theme=light", "atlas_theme=lightish", "atlas_theme=blue"]) {
    assert.equal(readThemeChoice(c), null, c);
  }
});

test("the cookie covers every nolaatlas.com site, and only those", () => {
  for (const host of ["nolaatlas.com", "people.nolaatlas.com"]) assert.match(themeCookie("light", host), /; Domain=nolaatlas\.com; Secure$/);
  for (const host of ["localhost", "example.github.io", "notnolaatlas.com"]) assert.doesNotMatch(themeCookie("light", host), /Domain/);
});

test("index.html starts with the saved choice, else the device's setting", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const from = html.indexOf("<script>") + "<script>".length;
  const script = html.slice(from, html.indexOf("</script>", from));
  const start = (cookie, device) => {
    const document = { cookie, documentElement: { dataset: {} } };
    const window = { matchMedia: (q) => ({ matches: q === `(prefers-color-scheme: ${device})` }) };
    new Function("document", "window", script)(document, window);
    return document.documentElement.dataset.theme;
  };
  assert.equal(start("", "dark"), "dark");
  assert.equal(start("", "light"), "light");
  assert.equal(start("_ga=1; atlas_theme=light", "dark"), "light");
  assert.equal(start("atlas_theme=dark", "light"), "dark");
});
