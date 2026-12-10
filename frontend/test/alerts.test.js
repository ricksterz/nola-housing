import assert from "node:assert/strict";
import { test } from "node:test";
import { pushSupport } from "../src/lib/alerts.js";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const win = (nav, extra = {}) => ({ navigator: { userAgent: "", platform: "", maxTouchPoints: 0, ...nav }, matchMedia: () => ({ matches: false }), ...extra });

test("alerts are offered where the browser has push", () => {
  assert.equal(pushSupport(win({ serviceWorker: {} }, { PushManager: {}, Notification: {} })), "ok");
});

test("iPhone and iPad Safari outside the Home Screen are told to add it there", () => {
  assert.equal(pushSupport(win({ userAgent: IPHONE, serviceWorker: {} })), "ios-install");
  assert.equal(pushSupport(win({ platform: "MacIntel", maxTouchPoints: 5, serviceWorker: {} })), "ios-install"); // iPadOS
  assert.equal(pushSupport(win({ userAgent: IPHONE, standalone: true, serviceWorker: {} })), "unsupported");
});

test("other browsers without push see nothing", () => {
  assert.equal(pushSupport(win({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)" })), "unsupported");
  assert.equal(pushSupport(null), "unsupported");
});
