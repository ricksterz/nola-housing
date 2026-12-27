import { useEffect, useMemo, useState } from "react";
import { getOwnershipCosts } from "../api";
import {
  CRITERIA,
  MAX_WEIGHT,
  PRESETS,
  formatValue,
  rankZips,
  standouts,
  weightsFromParam,
  weightsToParam,
  zipRows,
} from "../lib/decide";
import PageHeading from "../components/PageHeading";
import { SCHOOLS_URL } from "../lib/links";

const BY_KEY = Object.fromEntries(CRITERIA.map((c) => [c.key, c]));
const PARISHES = [
  ["all", "All ZIPs"],
  ["jefferson", "Metairie · Jefferson"],
  ["orleans", "New Orleans · Orleans"],
];
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

// Rank ZIPs (lib/decide.js): the reader's weights, the ZIPs re-ranked as they change. The weights,
// parish and budget live in the URL (?w=4-4-4-1-2-0&parish=&max=), so a ranking can be shared; the
// analytics see only the view's name (lib/metrics.js), never the query.
export default function Rank({ ctx }) {
  const { scorecard, navigate, url } = ctx;
  const [costs, setCosts] = useState(null);
  useEffect(() => {
    getOwnershipCosts().then(setCosts);
  }, []);

  const weights = useMemo(() => weightsFromParam(url.w), [url.w]);
  const parish = PARISHES.some(([p]) => p === url.parish) ? url.parish : "all";
  const budget = Number(url.max) > 0 ? Number(url.max) : null;
  const set = (patch) => navigate(patch, { replace: true });
  const setWeight = (key, value) => set({ w: weightsToParam({ ...weights, [key]: value }) });
  const preset = PRESETS.find((p) => CRITERIA.every((c) => (p.weights[c.key] || 0) === weights[c.key]))?.key;

  const ranked = useMemo(() => {
    if (!scorecard || !costs) return null;
    const zips = zipRows(scorecard, costs).filter((z) => parish === "all" || z.parish === parish);
    return rankZips(zips, weights);
  }, [scorecard, costs, parish, weights]);

  const weighted = CRITERIA.filter((c) => weights[c.key] > 0);
  const within = ranked?.filter((r) => !budget || r.values.price == null || r.values.price <= budget) || [];
  const over = ranked?.filter((r) => budget && r.values.price != null && r.values.price > budget) || [];

  return (
    <div className="rank">
      <PageHeading>Rank ZIPs</PageHeading>
      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">What matters to you</h2>
            <div className="panel-subtitle">
              Weigh each from 0 (leave it out) to {MAX_WEIGHT} (matters most). The ZIPs re-rank as you go, in your browser:
              nothing you choose is sent anywhere.
            </div>
          </div>
        </div>
        <div className="btn-row">
          <span className="field">Start from</span>
          <div className="seg" role="group" aria-label="Start from">
            {PRESETS.map((p) => (
              <button key={p.key} type="button" className={`seg-btn${preset === p.key ? " is-active" : ""}`} aria-pressed={preset === p.key} onClick={() => set({ w: weightsToParam(p.weights) })}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <div className="rank-weights">
          {CRITERIA.map((c) => (
            <div key={c.key} className={`rank-weight${weights[c.key] ? "" : " is-off"}`}>
              <label htmlFor={`w-${c.key}`} className="rank-weight-label">
                <span>{c.label}</span>
                <span className="rank-weight-value" aria-hidden="true">
                  {weights[c.key] || "off"}
                </span>
              </label>
              <input
                id={`w-${c.key}`}
                type="range"
                min="0"
                max={MAX_WEIGHT}
                step="1"
                value={weights[c.key]}
                aria-valuetext={weights[c.key] ? `${weights[c.key]} of ${MAX_WEIGHT}` : "left out"}
                aria-describedby={`d-${c.key}`}
                onChange={(e) => setWeight(c.key, Number(e.target.value))}
              />
              <p id={`d-${c.key}`} className="rank-detail">
                {c.detail}
              </p>
            </div>
          ))}
        </div>
        <div className="btn-row rank-filters">
          <div className="seg" role="group" aria-label="Parish">
            {PARISHES.map(([id, label]) => (
              <button key={id} type="button" className={`seg-btn${parish === id ? " is-active" : ""}`} aria-pressed={parish === id} onClick={() => set({ parish: id === "all" ? null : id })}>
                {label}
              </button>
            ))}
          </div>
          <label className="field">
            Typical home value up to $
            <input
              className="num-input num-input--wide"
              type="number"
              min="0"
              step="25000"
              inputMode="numeric"
              placeholder="any"
              value={budget ?? ""}
              onChange={(e) => set({ max: Number(e.target.value) > 0 ? String(Math.round(Number(e.target.value))) : null })}
            />
          </label>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">ZIPs ranked on what you weighed</h2>
            <div className="panel-subtitle">
              The score (0–100) is where a ZIP stands among these on your criteria: 100 would be best on every one. It
              compares ZIPs; it isn&apos;t a grade for a neighborhood or a house.
            </div>
          </div>
        </div>
        {!ranked ? (
          <div className="loading">Loading…</div>
        ) : !weighted.length ? (
          <p className="rank-empty">Weigh at least one criterion above to rank the ZIPs.</p>
        ) : (
          <>
            <RankList results={within} start={0} weights={weights} navigate={navigate} />
            {over.length > 0 && (
              <>
                <h3 className="rank-over-title">Over your budget (typical home value above ${budget.toLocaleString("en-US")})</h3>
                <RankList results={over} start={within.length} weights={weights} navigate={navigate} dim />
              </>
            )}
          </>
        )}
      </div>

      <div className="panel rank-method">
        <h2 className="panel-title">How this works</h2>
        <p>
          On each criterion, a ZIP gets 0–100 by where it stands among the ZIPs shown (best 100, worst 0), so one
          extreme ZIP can&apos;t flatten the rest. Its score is the average of those, weighted by your choices. A figure
          a ZIP doesn&apos;t have counts as the middle (50) and is marked.
        </p>
        <p>
          Sources: Zillow (typical home value and its 12-month change, rent), Redfin (months of supply), the Census
          Bureau&apos;s American Community Survey (property tax rates), FEMA&apos;s flood insurance policies (median
          premium) and FEMA&apos;s flood map (share of properties in a high-risk A or V zone). A ZIP-wide figure is not
          a quote or an appraisal for any one home.
        </p>
        <p>
          <strong>What it leaves out, on purpose:</strong> anything about who lives in a ZIP, and crime and school
          ratings. Those stand in for race, religion, national origin, disability or family status, and ranking places
          by them is the kind of steering the Fair Housing Act forbids. To see which schools are near an address, use{" "}
          <a href={SCHOOLS_URL}>School Finder</a>.
        </p>
        <p>General information only, not financial, legal or real estate advice.</p>
      </div>
    </div>
  );
}

function RankList({ results, start, weights, navigate, dim = false }) {
  const shown = CRITERIA.filter((c) => weights[c.key] > 0).sort((a, b) => weights[b.key] - weights[a.key]);
  return (
    <ol className={`rank-list${dim ? " is-dim" : ""}`} start={start + 1}>
      {results.map((r, i) => {
        const { strong, weak } = standouts(r, weights);
        return (
          <li key={r.zip} className="rank-item">
            <span className="rank-n" aria-hidden="true">
              {start + i + 1}
            </span>
            <div className="rank-main">
              <div className="rank-head">
                <button type="button" className="rank-zip" onClick={() => navigate({ view: "overview", geo: `zip:${r.zip}`, w: null, parish: null, max: null })}>
                  {r.zip} · {r.name}
                </button>
                <span className="rank-score">
                  {r.score ?? "—"}
                  <span className="sr-only"> out of 100</span>
                </span>
              </div>
              <div className="rank-bar" aria-hidden="true">
                <span style={{ width: `${r.score ?? 0}%` }} />
              </div>
              {(strong.length > 0 || weak.length > 0) && (
                <p className="rank-why">
                  {strong.length > 0 && <>Stands out on {strong.map((k) => lower(BY_KEY[k].label)).join(", ")}. </>}
                  {weak.length > 0 && <>Behind on {weak.map((k) => lower(BY_KEY[k].label)).join(", ")}.</>}
                </p>
              )}
              <ul className="rank-facts">
                {shown.map((c) => (
                  <li key={c.key} className={r.missing.includes(c.key) ? "is-missing" : undefined}>
                    <span className="rank-fact-label">{c.short}</span> {formatValue(c.format, r.values[c.key], r)}
                  </li>
                ))}
              </ul>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
