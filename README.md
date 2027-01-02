# nola-housing

Multi-source property + market data ETL for **Jefferson Parish (Metairie / Old
Metairie)** and **Orleans Parish (New Orleans)**. It is the New Orleans–Metairie
counterpart of the Houston job in
[HoustonHousingApp](https://github.com/ricksterz/HoustonHousingApp) (HCAD +
Redfin + Zillow + FRED) and runs on the same framework: plain Python loaders,
one DuckDB table per source, `build_db` / `refresh_*` orchestrators, GitHub
Actions cron schedules, ruff in CI.

| Houston leg | New Orleans–Metairie leg | Lands in |
|---|---|---|
| HCAD bulk files | Jefferson Parish Assessor (jpassessor.net) + Orleans Parish Assessor (nolaassessor.com) | `assessor_parcels_raw` → `assessor_parcels`, `assessed_value_history` |
| Redfin ZIP tracker | Redfin county (FIPS 22051/22071), metro (CBSA 35380) and ZIP trackers | `redfin_market` |
| Zillow ZHVI (ZIP) | Zillow ZHVI + ZORI at metro / county / ZIP | `zillow_index` |
| FRED Houston series | `ATNHPIUS35380Q`, `ATNHPIUS22051A`, `ATNHPIUS22071A`, `MORTGAGE30US` (+ realtor.com MSA series) | `fred_series`, `macro_snapshot` |

All four join on normalized keys: `geo_level` ∈ {`zip`, `county`, `metro`} and
`geo_id` = 5-digit ZIP / parish FIPS / CBSA code (`etl/config.py`).

## Layout

```
etl/
  config.py              parishes, FIPS, CBSA, target ZIPs, FRED series, feed URLs, rate limits
  load_redfin.py         Redfin Data Center TSVs (public S3 bucket)      -> redfin_market
  load_zillow.py         Zillow Research CSVs, unpivoted                 -> zillow_index
  fred_client.py         FRED API client (same auth/cache pattern as Houston)
  load_fred.py           full series history + latest snapshot           -> fred_series, macro_snapshot
  load_assessor.py       assessor leg (bulk probe first, search UI fallback)
  geocode.py             zip/city from parcel lat/lng (Census ZCTA point-in-polygon)
  load_flood.py          FEMA NFHL flood zone per parcel                 -> parcel_flood
  load_costs.py          ACS property tax rate + NFIP flood cost by ZIP  -> zip_tax_rate, zip_flood_cost
  db_compact.py          reclaim DuckDB file space after a refresh (VACUUM doesn't)
  check_staleness.py     weekly: fail (and email) when any source is older than its threshold
  db_store.py            download / publish the database on the `data` release (not in git)
  build_floodlens_tracts.py  FloodLens's validated top-fifth tracts -> data/floodlens_tracts.geojson
  assessor/
    http.py              polite session: UA, robots.txt, rate limit, backoff, budget, raw landing
    bulk.py              ArcGIS REST + Socrata probes/fetchers
    search_ui.py         checkpointed batch pull of detail pages
    parse.py             stdlib HTML label/value + table extraction
    jefferson.py         jpassessor.net adapter (URL template + label aliases)
    orleans.py           nolaassessor.com adapter (tax bill number keyed)
  build_join.py          geo_dim, market_monthly, macro_index, parcel_market + Houston-compatible views
  build_db.py            full build (all legs + join)
  refresh_market_data.py monthly: Redfin + Zillow + FRED + ownership costs, rebuild join
  refresh_assessor.py    assessor leg on the parish calendars, rebuild join
  refresh_flood.py       monthly: FEMA flood zones, rebuild join
  load_address_points.py monthly: City address points -> lot, for addresses the roll files under another
  load_city_records.py   weekly: Orleans permits, code-enforcement cases, short-term rental licenses
  load_case_details.py   weekly: violations, unpaid fees and next hearing of open Orleans code-enforcement cases
  load_zoning.py         weekly: Orleans zoning and local historic district per parcel (needs DuckDB spatial)
  load_buildings.py      weekly: Orleans building footprints, and homes built since 2012 from their permits
  load_city_projects.py  weekly: Orleans street work by block, and recent planning cases (two citywide files)
  export_owners.py       owner pages, owner-name search and ownership stats
  export_schools.py      School Finder's school list -> data/schools.json (nearby schools in the report)
  prerender.py           after the site build: a real HTML page per tab and area, and sitemap.xml
  probe_assessor_bulk.py report which official bulk options answer
tests/                   fixture-backed tests for every loader, the assessor fallbacks and the join
cloudflare/link-previews/ Worker on nolaatlas.com/: link previews for property and owner lookups;
                         its cron keeps FloodLens (Render free plan) awake, 7 am to midnight
cloudflare/watchlist-sync/ Worker on nolaatlas.com/api/sync/: stores watchlists encrypted in the
                         browser (D1), for the opt-in sync code on /watchlist/
cloudflare/feedback/     Worker on nolaatlas.com/api/feedback/: optional "Did this help?"
                         responses from the NOLA Atlas sites, stored in D1 and emailed to hello@
.github/workflows/       ci.yml, security.yml, refresh-market-data.yml, refresh-assessor.yml,
                         refresh-flood.yml, refresh-addresses.yml, refresh-city-records.yml,
                         deploy-pages.yml,
                         check-staleness.yml
```

## Setup

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # FRED_API_KEY, ASSESSOR_CONTACT
python -m etl.db_store pull # the current database (about 70 MB), from the `data` release
```

The database isn't in git. It's the `nola_housing.duckdb` asset on this repo's
[`data` release](https://github.com/ricksterz/nola-housing/releases/tag/data),
which the refresh workflows update; `pull --previous` fetches the copy it
replaced. Build one from scratch with `python -m etl.build_db` instead.

## Run

```bash
python -m etl.build_db                      # everything -> etl/nola_housing.duckdb
python -m etl.build_db --skip-assessor      # market legs only
python -m etl.refresh_market_data           # Redfin + Zillow + FRED, rebuild join
python -m etl.refresh_assessor --parish orleans --tax-year 2026
python -m etl.refresh_assessor --auto       # whichever parish is in its window today
python -m etl.probe_assessor_bulk           # which official bulk options answer?
python -m pytest -q && ruff check etl tests # what CI runs
```

Offline development: point the feeds at local files with
`REDFIN_{COUNTY,METRO,ZIP}_SOURCE`, `ZILLOW_SOURCE_DIR`; the fixtures under
`tests/fixtures/` work as-is:

```bash
REDFIN_COUNTY_SOURCE=tests/fixtures/county_market_tracker.tsv \
REDFIN_METRO_SOURCE=tests/fixtures/redfin_metro_market_tracker.tsv \
REDFIN_ZIP_SOURCE=tests/fixtures/zip_code_market_tracker.tsv \
ZILLOW_SOURCE_DIR=tests/fixtures/zillow \
python -m etl.build_db --db /tmp/smoke.duckdb --skip-assessor
```

## App (backend + frontend)

**NOLA Atlas** ([nolaatlas.com](https://nolaatlas.com)) is the New Orleans–Metairie counterpart of heightscomps.com, on the same stack (FastAPI
over DuckDB; Vite + React + recharts; static export for GitHub Pages) with a
wider feature set:

| View | What it shows |
|---|---|
| Home (`/`) | The address box first, under the promise "Type any New Orleans or Metairie address: see who owns it, how it floods, and which schools are near." Below it, six topic cards: Homes (the market tabs), Flood ([FloodLens](https://flood.nolaatlas.com/)), Schools ([School Finder](https://schools.nolaatlas.com/)), People ([People](https://people.nolaatlas.com/)), AI & Power and the 3D Atlas. Their pictures are inline SVG (`frontend/src/components/HomeScenes.jsx`, `PeopleScene.jsx`), except the 3D Atlas, a loop recorded from `/3d/`. |
| Market Overview (`/market/`) | One area at a time (metro, parish or any of 24 ZIPs): KPI tiles with YoY deltas and sparklines, then home value vs. sale price, rent, DOM, listings pipeline, inventory, months of supply, $/sqft and negotiation charts. Every chart has a table twin. |
| ZIP Scorecard | All ZIPs side by side: latest reading, YoY, heat-shaded cells (one-hue ramp for magnitude, blue/red for change), 24-month sparkline; sortable, filter by parish; click through to the overview. Plus gross rent yield (rent vs. buy) and monthly payment on the median sale at an adjustable rate. |
| Rank ZIPs | `/rank/`: the reader weighs six housing facts 0–5 (typical value, a year of tax + flood insurance on it as a share of the value, share of properties in FEMA A/V zones, 12-month value change, months of supply, gross rent yield) and the ZIPs are ranked in the browser (`frontend/src/lib/decide.js`): each criterion is a ZIP's standing among the ZIPs shown, the score their weighted average. No demographics, crime or school ratings (Fair Housing). Weights, parish and budget ride in the URL. |
| Compare | Overlay up to six areas on one metric, optionally indexed to 100, with small multiples. Colors are bound to the area, not its rank. |
| Macro | Metro vs. parish ZHVI/ZORI indexed; with FRED loaded: 30-yr mortgage rate, FHFA HPI (metro, Jefferson, Orleans) and realtor.com listing series. |
| Property Lookup | Section jump chips, then the Assessor market value and yearly tax + flood insurance up top (the rest of the valuation and the tax math fold under "Valuation breakdown"), the FEMA flood zone with FloodLens's facts for the spot read live (its 0–100 score, labeled as a model estimate validated only inside FEMA A zones; ground elevation, levee, storm surge, past claims in the tract; `frontend/src/lib/floodlens.js`), the nearest public and private schools from School Finder's list (`etl/export_schools.py`), the assessment check, nearby homes. |
| AI & Power (`/power/`) | A hand-kept, sourced tracker of AI data centers and the gas plants built for them in Louisiana: headline megawatts, a map of the sites, who regulates Orleans and Jefferson rates, a filterable decision log with a countdown to the next vote, and both sides of the bill question. Edit `frontend/src/data/power.json` (the app and `etl/prerender.py` both read it) and update its `checked` date (and `nextVote` once a vote is set or held, including the result). |

Charts follow the dataviz rules in this repo's tooling: no dual axes, a fixed
8-slot categorical palette validated for color-vision deficiency in both themes,
hairline grids, 2px lines, and a table view behind every chart.

```bash
# Backend (reads etl/nola_housing.duckdb)
pip install -r backend/requirements.txt
uvicorn backend.main:app --port 8000

# Frontend (dev, against the backend)
cd frontend && npm install && npm run dev

# Static site (GitHub Pages / previews): bake JSON, then build
python -m etl.export_static
python -m etl.export_schools   # optional: nearby schools; SCHOOLS_SOURCE=page.html works offline
cd frontend && VITE_STATIC_DATA=true npm run build   # Pages builds use VITE_BASE=./ (relative)
```

`etl/export_static.py` writes `frontend/public/data/` (meta, macro, scorecard,
compare, per-geography trends, per-parcel JSON). `deploy-pages.yml` runs it and
deploys after every push to `main` and after each successful data refresh; enable
Pages in **Settings → Pages → Source: GitHub Actions**.

API: `GET /api/market/trend?geo_level=zip&geo_id=70005`, `/api/market/compare`,
`/api/market/scorecard`, `/api/market/macro_index`, `/api/macro/snapshot`,
`/api/property/lookup?address=`, `/api/property/suggest?q=`, `/api/meta`.

## Output schema

Shared "parcel + market" schema (what the comps app reads):

| Table / view | Grain | Notes |
|---|---|---|
| `parcel_market` | one row per parcel | parcel ID, tax bill #, address, lat/lng, owner, legal, current values, `assessed_value_history` (list of `{tax_year, assessed_val, tot_mkt_val}`), latest ZIP Redfin comps + ZHVI/ZORI, parish HPI, metro HPI, 30-yr mortgage rate |
| `market_monthly` | (geo_level, geo_id, month) | Redfin + ZHVI + ZORI aligned; parish/CBSA parent keys |
| `macro_index` | date | FRED series pivoted to columns |
| `geo_dim` | (geo_level, geo_id) | ZIP → parish FIPS → CBSA roll-up |
| `assessor_parcels` | (parish, parcel_id) | latest record per parcel |
| `assessed_value_history` | (parish, parcel_id, tax_year) | accumulates across refreshes |
| `hcad_accounts` (view) | parcel | Houston column names over `assessor_parcels` |
| `zhvi_trend`, `zori_trend` (views) | (zip_code, month) | Houston shape |
| `redfin_market_zip` (view) | (zip_code, period) | Houston column set |

The compatibility views mean `backend/routers/market.py`, `property.py` and
`valuation.py` from the Houston app run against this database once
`HOUSING_DB_PATH` points at it and `VALID_ZIPS` is set to the ZIPs in
`etl/config.py` (there is no MLS/HAR leg here, so `mls_listings`-based
valuation needs a comps source or the Redfin `$/sqft` implied value in
`parcel_market.implied_value_redfin_psf`).

Raw source tables keep every column the join needs plus provenance:
`redfin_market`, `zillow_index`, `fred_series`, `assessor_parcels_raw`
(parsed columns + full JSON payload), `assessor_bulk_probes`.

## FloodLens tracts

`etl/data/floodlens_tracts.geojson` holds the census tracts FloodLens's NFIP backtest evaluated
inside FEMA A zones, with each tract's quintile, plus the claim rates and the pre-registered result
in its `floodlens` header. The site flags A-zone parcels in a top-fifth tract and gives no tract flag
in Zone X, where the same test was inconclusive.

The property report's flood card also shows FloodLens's 0–100 score, read live, under the FEMA zone.
Rules that must hold wherever it appears: it is always labeled as a model estimate (not a FEMA
determination or an insurance quote) validated only inside FEMA A zones; it is shown prominently only
in an A zone, and outside one it is a single small line that says the score is untested there; a partly covered score says what share of the model's inputs it
used; a score on FEMA's preliminary map says that map isn't in effect; and where FloodLens returns no
score (under 70% of its inputs) the card says so instead of showing one.
The card stays compact: the FEMA zone, then one row of short FloodLens tiles (the score tile only in
an A zone), with the full wording, sources and the score's caveats under "Details and sources".

The published layer stays on FloodLens **v4**: 337 tracts, 43 in the top fifth. Later scores
(v7) are only for FloodLens's drift log and must never be written here. The builder requires
`--scores-version v4` and checks `tract_scores.csv` against a pinned sha256 before exporting.

After FloodLens's monthly refresh (the 15th), rebuild the tracts file from a local FloodLens checkout
and commit it:

```bash
~/floodlens/venv/bin/python -m etl.build_floodlens_tracts --floodlens ~/floodlens --scores-version v4
```

The GitHub Actions workflow `rebuild-floodlens-tracts.yml` does the same rebuild from FloodLens's
private release tag `backtest-inputs`, asset `backtest-data.tar.gz` (a tar of `data/backtest`, so
`tract_scores.csv` is at `backtest/tract_scores.csv` inside it) and opens a pull request; merging
that PR is what updates the site. It skips the pull request when the only change is
`floodlens.generated` (the rebuild date). If branch `floodlens-tracts-rebuild` already exists, the
workflow fetches it, updates that branch, and reuses an open pull request when one is open. It
reads only `tract_scores.csv` (v4). It needs the `FLOODLENS_READ_TOKEN` secret (Contents: Read on
`ricksterz/floodlens`). The v4 sha256 pin is `V4_TRACT_SCORES_SHA256` in
`etl/build_floodlens_tracts.py`. Recompute it with:

```bash
python -m etl.build_floodlens_tracts --floodlens ~/floodlens --scores-version v4 --print-scores-sha256
```

## Refresh cadence

| Leg | Schedule | Workflow |
|---|---|---|
| Redfin, Zillow, FRED, ownership costs | monthly, 06:00 UTC on the 5th | `refresh-market-data.yml` |
| Orleans assessor | daily Jul 15 – Aug 20 (open-rolls window Jul 15 – Aug 15, plus final values) | `refresh-assessor.yml --auto` |
| Jefferson assessor | daily Aug 15 – Sep 30 (inspection Aug 15 – Sep 15, then certification), then monthly on the 18th. GIS supplies parcels and geometry; owners and assessments are overlaid from jpassessor.net because the GIS layer lags the roll. A run that publishes a partial overlay still deploys Pages, then continues. | `refresh-assessor.yml --auto`, `--parish jefferson` |
| Orleans permits, code-enforcement cases, short-term rental licenses, zoning and historic districts, building facts, street work, planning cases (data.nola.gov) | weekly, 08:40 UTC on Tuesdays | `refresh-city-records.yml` |
| FloodLens tract layer (v4 scores only) | monthly, 10:00 UTC on the 16th, or manual | `rebuild-floodlens-tracts.yml` (opens a PR) |

Every refresh workflow (these two and the monthly flood zone refresh on the
12th) downloads the database from the `data` release, updates it and publishes
it back through `etl/db_store.py`, which keeps the replaced copy as
`nola_housing.previous.duckdb` and refuses a file missing core tables or most
of its parcels. They share one concurrency group so only one changes the
database at a time. The Pages deploy and CI download it read-only. Secrets/vars: `FRED_API_KEY`,
`ASSESSOR_CONTACT` (secret), `FLOODLENS_READ_TOKEN` (secret; Contents: Read on
`ricksterz/floodlens`, for the tract-layer rebuild), `ASSESSOR_SEED_FILE`,
`ASSESSOR_MAX_REQUESTS_PER_RUN` (repository variables).

## Assessor leg: how it behaves

Neither parish has a confirmed bulk export. Per parish, every run:

1. **Probes official bulk options first** (`etl/config.py: ASSESSOR_SOURCES`):
   Jefferson's geoportal ArcGIS parcel layer; Orleans' data.nola.gov Socrata
   dataset and NOLA GIS parcel layer. A candidate is used when its fields map
   to a parcel ID plus owner / value / address. Results are logged to
   `assessor_bulk_probes`.
2. **Falls back to the public search UI** only if no probe answers. The pull
   identifies itself (`User-Agent` with `ASSESSOR_CONTACT`), obeys robots.txt,
   spaces requests `ASSESSOR_MIN_INTERVAL_SECONDS` apart (default 3 s; Jefferson's
   street overlay uses `JEFFERSON_OVERLAY_MIN_INTERVAL_SECONDS`, default 1 s), backs
   off on 429/5xx, stops at `ASSESSOR_MAX_REQUESTS_PER_RUN` (default 5000) and
   resumes next run from a checkpoint kept in the database and in `etl/raw/`.
   At the defaults a full parish (~170–180k parcels) via the search UI takes
   about five weeks of daily runs, which is why the workflow runs daily across
   each window. Seeds come from `ASSESSOR_SEED_FILE` (CSV: `parcel_id[,parish]`)
   and from parcel IDs already in the database.

Every response body is landed under `etl/raw/<parish>/` and the parsed label
pairs / value tables are stored as JSON in `assessor_parcels_raw.payload`, so
the normalized columns can be re-derived without another pull.

### First live run checklist (unverified against the live sites)

The development environment for this pipeline had no outbound access to the
assessor sites, Redfin's bucket, Zillow or FRED, so the following are
configured from public documentation and must be confirmed once on a machine
that can reach them:

- `python -m etl.probe_assessor_bulk` — confirm/adjust the ArcGIS layer URLs
  (`JEFFERSON_ARCGIS_PARCELS_URL`, `ORLEANS_ARCGIS_PARCELS_URL`) and the
  Socrata dataset id (`ORLEANS_SOCRATA_DATASET_ID`). Field-name aliases live in
  `etl/assessor/bulk.py: DEFAULT_FIELD_ALIASES`.
- Detail-page URL templates (`JEFFERSON_DETAIL_URL`, `ORLEANS_DETAIL_URL`) and
  the label aliases in `etl/assessor/jefferson.py` / `orleans.py`. Run one
  parcel with `--max-records 1`, open the landed HTML in `etl/raw/`, and add
  any label the page uses that is missing from the alias lists. Check each
  site's terms of use before scaling the pull.
- Redfin tracker object names (`*_market_tracker.tsv000.gz`) and the
  `region` spellings (`Jefferson Parish, LA`, `New Orleans, LA metro area`,
  `Zip Code: 70005`) in `etl/load_redfin.py`.
- Zillow file names in `etl/config.py: ZILLOW_FILES` and the metro
  `RegionName` (`New Orleans, LA`, RegionType `msa`).
- FRED realtor.com series ids for CBSA 35380 (the four required series are
  standard FRED ids).

## Data sources

- Jefferson Parish Assessor — https://www.jpassessor.net/
- Orleans Parish Assessor — https://nolaassessor.com/
- City of New Orleans open data (public domain) — permits https://data.nola.gov/d/rcm3-fn58, code-enforcement cases
  https://data.nola.gov/d/u6yx-v2tw, short-term rental licenses https://data.nola.gov/d/en36-xvxg. Named fields only:
  no owner, applicant, contractor or operator names or contact details, and no permit descriptions.
- City of New Orleans maps — zoning districts https://data.nola.gov/d/bizp-xi7c (public domain) and local historic
  districts https://data.nola.gov/d/vgpk-2scb (no license stated on the dataset; the City's open-data page says the
  portal's data is free to use and share)
- City of New Orleans open code-enforcement cases (public domain) — violations https://data.nola.gov/d/3ehi-je3s,
  unpaid fees and next hearings https://data.nola.gov/d/8pqz-ftzc
- City of New Orleans building footprints — https://data.nola.gov/d/prh5-qsuf (public domain)
- City of New Orleans street work and planning cases — road projects https://data.nola.gov/d/u5mk-y9z4, Sewerage &
  Water Board work https://data.nola.gov/d/bsnu-de3a, street centerlines https://data.nola.gov/d/22q2-dqpb, planning
  cases https://data.nola.gov/d/xxb5-5azv (no license stated on the datasets; the City's open-data page says the
  portal's data is free to use and share). Named fields only: no staff names and no case descriptions.
- Redfin Data Center — https://www.redfin.com/news/data-center/ (bucket `redfin-public-data`)
- Zillow Research — https://www.zillow.com/research/data/
- FRED — https://fred.stlouisfed.org/ (API key required)

