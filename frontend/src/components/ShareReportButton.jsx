import { useEffect, useRef, useState } from "react";
import { copyText } from "../lib/clipboard";
import { shareEventParams } from "../lib/lookupStats";
import { EVENTS, trackEvent } from "../lib/metrics";

function reportUrl(address) {
  // Under /property/, where the link-preview Worker gives shared links this property's preview.
  return `${window.location.origin}/property/?q=${encodeURIComponent(address)}`;
}

function canNativeShare() {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

/** Share a property report: the system share sheet when the browser has one, otherwise copy the link. */
export default function ShareReportButton({ address }) {
  const native = canNativeShare();
  const [state, setState] = useState("idle");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  function flash(next) {
    setState(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  }

  async function onShare() {
    const url = reportUrl(address);
    if (canNativeShare()) {
      try {
        await navigator.share({ title: "Property report · NOLA Atlas", url });
        trackEvent(EVENTS.share, { params: shareEventParams("web_share") });
        return;
      } catch (err) {
        if (err?.name === "AbortError") return;
        /* share sheet unavailable: copy the link instead */
      }
    }
    const ok = await copyText(url);
    if (!ok) {
      flash("failed");
      return;
    }
    flash("copied");
    trackEvent(EVENTS.copyLink);
    trackEvent(EVENTS.share, { params: shareEventParams("copy_link") });
  }

  const idle = native ? "Share" : "Copy link";
  const label = state === "copied" ? "Link copied ✓" : state === "failed" ? "Couldn't copy" : idle;

  return (
    <button type="button" className="btn" onClick={onShare} aria-live="polite">
      {label}
    </button>
  );
}
