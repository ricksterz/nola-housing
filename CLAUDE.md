# NOLA Atlas (nola-housing)

Property and market data for New Orleans and Metairie: a Python ETL into DuckDB, a static
React site on GitHub Pages (nolaatlas.com), and a Cloudflare Worker for link previews. The
README covers layout, setup, data sources and refresh cadence; this file holds the rules that
aren't obvious from the code. Sister services: FloodLens (flood.nolaatlas.com, repo
ricksterz/floodlens) and School Finder (schools.nolaatlas.com).

## Checks before pushing

```bash
.venv/bin/ruff check etl tests && .venv/bin/ruff format --check etl tests   # line length 110
.venv/bin/pytest -q
cd frontend && npx eslint . && npm test && VITE_STATIC_DATA=true npm run build
cd cloudflare/link-previews && npm test
```

Locally, four tests that need DuckDB's `spatial` extension fail when it can't be downloaded
(`test_floodlens` flags and three `test_load_flood` tests); CI runs them. To see a page, export
from a database (`NOLA_DB_PATH=... python -m etl.export_static`), build with
`VITE_STATIC_DATA=true`, run `python -m etl.prerender --dist frontend/dist`, and serve
`frontend/dist`.

## The published database

- It is the `nola_housing.duckdb` asset on the `data` release, not in git
  (`python -m etl.db_store pull`). Only the refresh workflows publish it.
- Derived tables must match the code. `db_store.publish` refuses, and `export_static` (CI and
  the Pages deploy) fails, when `parcel_market` lacks a column in `REQUIRED_COLUMNS`. After a
  change to the assessor tables or the join, add the new column there.
- Any path that runs `load_assessor.build_derived` must also rebuild the join
  (`build_join.build`) before the workflow publishes, or the site shows stale columns.
- `parcel_changes` is the only record of what moved between refreshes (owner, sale, assessed,
  market, exemptions, flood zone; `etl/changes.py`). `build_derived` and `assign_zones` append to it
  by comparing against the tables they replace, so it exists only in the published database: never
  drop or rebuild it, and never add owners' mailing addresses to its fields.
- `data/changes.json` (`changes.Feed`) is Atlas Watch's site-wide feed: [lookup, field, date, zip]
  for the last 120 days, where `lookup` is what the watchlist stores for a property. No owner names
  or values; the browser matches it against the saved list (`lib/watch.js`), so nothing about the
  list is sent anywhere.
- Jefferson's `HOMESTEADV` is every exemption combined: it maps to `exempt_val`, not
  `homestead_exempt_val`.
- The data jobs install exact versions from `requirements-jobs.txt`; don't add unpinned
  `pip install` lines to workflows that can push, publish or deploy.
- Orleans owners come from the City's TaxParcel layer (`etl/config.py` ASSESSOR_SOURCES). It
  also carries owners' mailing addresses: request named fields only (`out_fields`, paged by
  object ID because offset paging rejects named fields), never `*`, or they land in the raw
  cache. A main source that stops answering fails the refresh (at once when its server says the
  service is gone), so a moved layer can't leave the site on an old pull unnoticed.
- Orleans City records (`etl/load_city_records.py`, weekly): permits, code-enforcement cases and
  short-term rental licenses from data.nola.gov, matched to parcels by tax bill, lot (GEOPIN) or
  address. Those datasets also carry owners', applicants', contractors' and STR operators' names,
  phones and emails, and free-text permit descriptions: request named fields only, never `*`, and
  never add those. A property page carries the latest ten of each kind; they add ~70–100 MB to the
  Pages site (1 GB limit), so watch its size before adding fields.

## Copy and display rules

- The promise, wherever it appears (index.html, Home, prerender, og_images, README): "Type
  any New Orleans or Metairie address: see who owns it, how it floods, and which schools are
  near." The short form for the top bar and preview images: "Who owns any address, how it
  floods, and which schools are near." Don't promise a monthly cost: the property report has
  no mortgage calculator (the ZIP Scorecard compares the cost of buying by ZIP).
- Rank ZIPs (`/rank/`, `lib/decide.js`) ranks only on facts about the homes, their cost, the market
  and FEMA's flood map. Never add a criterion about who lives in a ZIP (race, color, religion, sex,
  disability, family status, national origin, income) or crime or school ratings, which stand in for
  them: ranking places by those is steering under the Fair Housing Act. Its score compares ZIPs; never
  call it a grade for a neighborhood. The flood-zone share is `costs.json` `zones` (`queries.ownership_costs`).
- Owner names, subdivisions and legal descriptions are shown in title case through
  `frontend/src/lib/names.js` (`titleCase`, `subdivisionName`); `etl/export_owners.py
  display_name` follows the same rules. Initials and company forms stay in capitals.
- Jefferson land, building and assessed values are assessed amounts (10% of the Assessor's
  market value for a home, 15% for a commercial building). Label them as assessed; show the
  ≈ market value (× 10) only for homes (`assessorMarket`).
- The yearly cost line is property tax (assessed minus exemptions, times the ZIP's rate per
  assessed dollar: ACS `full_rate` ÷ 10%) plus the ZIP's median NFIP premium for the parcel's
  zone class. Show it only where the data exists; Orleans has no assessed values yet.
- FloodLens's 0–100 score: always labeled a model estimate, validated only inside FEMA A
  zones. Prominent only in an A zone; elsewhere one small line saying it is untested there.
  State partial input coverage and a preliminary map when they apply (README "FloodLens
  tracts").
- Privacy: searches are never sent to the analytics services. A property's map point does
  go to FloodLens for its flood details, and About says so. Keep that answer true when
  anything new leaves the browser. The watchlist (`lib/watchlist.js`) stays in localStorage;
  its dashboard reads only the site's own files and counts a save, never what was saved. Its
  backup/share link carries the list after "#", so it never reaches a server or the analytics.
  Sync (`lib/sync.js`, opt-in) stores the list encrypted in the browser with keys derived from
  the sync code (HKDF; AES-GCM); the code itself is never sent. Keep it that way.
- Atlas Watch alerts (opt-in, `lib/alerts.js`, `src/sw.js`): the server stores only the browser's
  push address and when it last pushed; pushes are empty, and the service worker matches the public
  `changes.json` against the list copy in Cache Storage (`lib/alertStore.js`). Never send the list,
  its ZIPs or anything derived from it to the Worker, and never put content in a push.

## Terms, Privacy and the operator

- The Terms of Use and Privacy Policy text, and who operates the site, live in
  `frontend/src/data/legal.json`, read by the app (`lib/legal.js`) and `etl/prerender.py`
  (/terms/, /privacy/). Placeholders (`{operated_by}`, `{owner}`, `{parties}`, `{same_operator}`)
  are filled the same way in both (`legalFill`, `legal_fill`).
- The Terms and Privacy Policy cover all three sites: nolaatlas.com, School Finder
  (schools.nolaatlas.com) and FloodLens (flood.nolaatlas.com), which link to /terms/ and /privacy/.
  A change to what any of them collects belongs in this Privacy Policy and in that site's own note.
- `legal.json` ships in the app's bundle, so it holds only public text: no internal notes, no
  planned company name. `operator` and `operator_full` stay null until the LLC is registered; then
  fill them in. `contact` (hello@nolaatlas.com, Cloudflare Email Routing to the operator's
  inbox) shows in the footer's Contact section and on /terms/ and /privacy/. Bump `updated` with any wording
  change. When the site starts sending or storing something new, update the Privacy Policy too.

## Watchlist sync Worker

- `cloudflare/watchlist-sync` serves `nolaatlas.com/api/sync/*` from a D1 database. Like the
  link-preview Worker, CI tests it but doesn't deploy it: first deploy needs `wrangler d1 create`,
  the database id in its `wrangler.toml`, `wrangler d1 migrations apply --remote`, then
  `wrangler deploy`. A schema change is a new file in `migrations/`.
- Give every wrangler command for either Worker `--config wrangler.toml`, run from the Worker's
  folder. Wrangler looks for `wrangler.json` and `wrangler.jsonc` in every parent folder before it
  looks for `wrangler.toml`, so a stray one in the home folder silently wins: the secret then goes
  to a new, empty Worker and the deploy uploads that folder instead.
- The site shows the Sync panel only when `/api/sync/health` answers, so the site works the
  same while the Worker is down or not deployed.
- It also sends Atlas Watch's weekly pushes (`src/push.js`, table `push_subs`): an hourly cron wakes
  up to 40 due browsers a run (the free plan allows 50 subrequests), and only the browsers' own push
  services are accepted as addresses. Signing needs the `VAPID_PRIVATE_JWK` secret
  (`node scripts/vapid-key.mjs | npx wrangler secret put VAPID_PRIVATE_JWK --config wrangler.toml`,
  once: a new key signs everyone out of alerts). Without it `/api/sync/push/key` answers 404 and the
  site offers no alerts.
- `/sw.js` is built by a second Vite pass (`vite.sw.config.js`, part of `npm run build`) as one
  classic script, so it imports nothing at run time.

## FloodLens from this site

- `frontend/src/lib/links.js` `FLOODLENS_URL` (flood.nolaatlas.com) is both the link target
  and the API base for the flood card's live lookups. FloodLens's CORS allows nolaatlas.com.
- FloodLens runs on Render's free plan and sleeps after 15 idle minutes. The keep-awake ping
  (the Worker cron in `cloudflare/link-previews/src/keepawake.js`, 7 am to midnight Central so
  the account's 750 free hours stretch to its other free services) calls the onrender.com
  address on purpose, so it works whatever happens to the custom domain's DNS. GitHub
  Actions schedules proved unreliable for this (a 5-minute cron never fired).
- The link-preview Worker is not deployed by CI: run `npx wrangler deploy --config wrangler.toml` in
  `cloudflare/link-previews` after changing it.

## Navigation across the three sites

- The main nav is Home · Address · Market · Schools · Flood (+ Saved). Schools and Flood, and
  every other link to School Finder or FloodLens, open in the same tab with no ↗ (↗ marks a link
  that leaves for someone else's site in a new tab).
- FloodLens and School Finder each carry a thin NOLA Atlas bar at the top with the same labels
  and order (NOLA Atlas · Address · Market · Schools · Flood, the current site highlighted), so
  every page has a way back here. Change the labels in all three repos together.
- The full-screen 3D Atlas (`/3d/`, view `atlas`; `/atlas/` still opens it) carries the same bar, since it has no main nav. On that page the items open the 3D views: NOLA Atlas returns home, Address stays on `/3d/` and focuses the address search, Market is `/3d/?layer=market` (no reload when already there), Flood is `https://flood.nolaatlas.com/3d`, and Schools is `https://schools.nolaatlas.com/3d`. The 2D pages' bar is unchanged. Its flood
  tracts are `etl/data/floodlens_tracts.geojson`, the backtest's ranking; FloodLens's `/3d` draws
  the same ranking from its own snapshot (`data/sources/validated_tracts.json`), so refresh both
  together. No hand-drawn levee or canal lines on either: FEMA's NFHL levee layer or nothing.
- The 3D Atlas reads only this site's own files: the ZIP outlines (`etl/data/zip_boundaries.geojson`)
  with `scorecard.json` for its Market layer, the address search and `props/` for a searched
  property, and the `near/` cells for parcel dots (assessed value; Orleans grey). Flood and Market
  are exclusive layers. Its cards link to the full pages; owner names follow the title-case and
  "not proof of ownership" rules, and assessed values are labeled assessed.

## Accessibility

Text colors meet WCAG AA (4.5:1) on every surface in both themes; check new color tokens
before using them for text. Map controls are glass by default on every map (the 3D Atlas: `atlas/atlas-glass.css`; the property,
owner and AI & Power maps: `glass.css`), scoped
under `<html data-ui="glass">`, which `lib/preview.js` sets unless the tab asked for `?ui=classic`):
keep the tint at 70% or more so text holds 4.5:1 over a busy map, and keep the solid fallbacks for
`prefers-reduced-transparency` and `prefers-contrast: more` (checked with `matchMedia` in `lib/preview.js`,
never as a CSS media query: Safari doesn't know `prefers-reduced-transparency`, and a query naming an
unknown feature counts as false, which hid the glass on every iPhone) and browsers without `backdrop-filter`. Panel titles are `h2` under the page's `h1`; scrollable tables
are focusable regions with a label; anything clickable is a button or link (rows get a
button in their first cell). Respect `prefers-reduced-motion`.

## Pull requests

One PR per item, opened as a draft. Ask before merging, before changing Render, DNS or
Cloudflare settings, and before any bulk pull from an assessor site.
