import { useEffect, useId, useState } from "react";
import { EVENTS, trackEvent } from "../lib/metrics";
import { alreadyAsked, feedbackAvailable, rememberAsked, submitFeedback } from "../lib/feedback";

/** A small optional card at the bottom of a property report. Hidden once this device has
 *  answered or dismissed it for this lookup, and hidden entirely until the Worker is up. */
export default function ReportFeedback({ slug, parish, zip }) {
  const titleId = useId();
  const noteId = useId();
  const wishId = useId();
  const honeyId = useId();
  const skip = !slug || alreadyAsked(slug);
  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState(skip ? "gone" : "ask"); // ask | note | thanks | gone
  const [helpful, setHelpful] = useState(null);
  const [deciding, setDeciding] = useState("");
  const [dataWish, setDataWish] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (skip) return undefined;
    let live = true;
    feedbackAvailable().then((ok) => {
      if (live && ok) setReady(true);
    });
    return () => {
      live = false;
    };
  }, [skip]);

  if (!ready || phase === "gone" || !slug) return null;

  function finish() {
    rememberAsked(slug);
    setPhase("thanks");
  }

  function dismiss() {
    rememberAsked(slug);
    setPhase("gone");
  }

  async function send(note, wish) {
    if (!helpful || busy) return;
    setBusy(true);
    setError(null);
    try {
      await submitFeedback({
        helpful,
        deciding: note,
        data_wish: wish,
        parish,
        zip,
        slug,
        page: typeof location !== "undefined" ? location.pathname : "",
        website,
      });
      trackEvent(EVENTS.feedbackSubmit, { params: { helpful, site: "atlas" } });
      finish();
    } catch {
      setError("Couldn't send that just now. The report is still here; try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="panel report-feedback no-print" aria-labelledby={titleId}>
      <div className="report-feedback-head">
        <h2 className="panel-title" id={titleId}>
          {phase === "thanks" ? "Thanks" : "Did this help?"}
        </h2>
        {phase !== "thanks" && (
          <button type="button" className="report-feedback-dismiss" onClick={dismiss} aria-label="Dismiss feedback">
            ×
          </button>
        )}
      </div>
      {phase === "ask" && (
        <div className="btn-row report-feedback-choices">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setHelpful("yes");
              setPhase("note");
            }}
          >
            Yes
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setHelpful("no");
              setPhase("note");
            }}
          >
            No
          </button>
        </div>
      )}
      {phase === "note" && (
        <form
          className="report-feedback-form"
          onSubmit={(e) => {
            e.preventDefault();
            send(deciding, dataWish);
          }}
        >
          <label className="report-feedback-label" htmlFor={noteId}>
            What were you deciding? <span>(optional)</span>
          </label>
          <textarea
            id={noteId}
            className="report-feedback-note"
            rows={3}
            maxLength={500}
            value={deciding}
            onChange={(e) => setDeciding(e.target.value)}
            disabled={busy}
          />
          <label className="report-feedback-label" htmlFor={wishId}>
            What data do you wish we had? <span>(optional)</span>
          </label>
          <textarea
            id={wishId}
            className="report-feedback-note"
            rows={3}
            maxLength={500}
            value={dataWish}
            onChange={(e) => setDataWish(e.target.value)}
            disabled={busy}
          />
          <div className="report-feedback-honey" aria-hidden="true">
            <label htmlFor={honeyId}>Website</label>
            <input
              id={honeyId}
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </div>
          {error && (
            <p className="stat-note" role="alert">
              {error}
            </p>
          )}
          <div className="btn-row report-feedback-choices">
            <button type="submit" className="btn-primary" disabled={busy}>
              Send
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => send("", "")}>
              Skip
            </button>
          </div>
        </form>
      )}
      {phase === "thanks" && <p className="stat-note">Thanks. That helps us improve the reports.</p>}
    </aside>
  );
}
