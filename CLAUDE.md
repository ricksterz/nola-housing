# NOLA Atlas (nola-housing)

Property and market data for New Orleans and Metairie: a Python ETL into DuckDB, a static
React site on GitHub Pages (nolaatlas.com), and a Cloudflare Worker for link previews. The
README covers layout, setup, data sources and refresh cadence; this file holds the rules that
aren't obvious from the code. Sister services: FloodLens (flood.nolaatlas.com, repo
ricksterz/floodlens), School Finder (schools.nolaatlas.com) and People (people.nolaatlas.com, repo
ricksterz/nola-people).

## Checks before pushing

```bash
.venv/bin/ruff check etl tests && .venv/bin/ruff format --check etl tests   # line length 110
.venv/bin/pytest -q
cd frontend && npx eslint . && npm test && VITE_STATIC_DATA=true npm run build
cd cloudflare/link-previews && npm test
```

Locally, five tests that need DuckDB's `spatial` extension fail when it can't be downloaded
(`test_floodlens` flags, three `test_load_flood` tests and one `test_load_zoning` test); CI runs
them. To see a page, export from a database (`NOLA_DB_PATH=... python -m etl.export_static`), build
with `VITE_STATIC_DATA=true`, run `python -m etl.prerender --dist frontend/dist`, and serve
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
- Jefferson GIS (`PAO_MAP_2025/72`) is the parcel inventory and geometry, but its owners and
  values lag the Assessor's listing at jpassessor.net. After the GIS pull, `jefferson_roll.overlay`
  searches that listing by street (and by subdivision when a lot has no site address) and writes
  the current owner and assessment. A changed owner is then read from the listing page. Never
  store the listing's mailing address. Search-result names that end in `&` are truncated; keep
  the GIS co-owner unless the listing page is fetched. Overlay requests to jpassessor.net wait
  `JEFFERSON_OVERLAY_MIN_INTERVAL_SECONDS` (1 s); GIS and the other assessor sources stay at 3 s.
  Jefferson parcel IDs can end in a letter (`0820020036` and `0820020036A` are different lots):
  keep that suffix from the Assessor search hit through `jefferson_roll`, and write an overlay
  row only onto the GIS parcel with the same full ID. The last overlay lives in `jefferson_roll`
  and is restored after the next GIS pull, so a monthly refresh only re-reads listings whose
  owner changed again.
- The data jobs install exact versions from `requirements-jobs.txt`; don't add unpinned
  `pip install` lines to workflows that can push, publish or deploy.
- Orleans owners come from the City's Property Information [Parcels] layer
  (`apps/property3/MapServer/15`, `etl/config.py` ASSESSOR_SOURCES). It also carries owners'
  mailing addresses: request named fields only (`out_fields`, paged by object ID), never `*`,
  or they land in the raw cache. A main source that stops answering fails the refresh (at once
  when its server says the service is gone), so a moved layer can't leave the site on an old
  pull unnoticed.
- Orleans zoning and local historic districts (`etl/load_zoning.py`, weekly, table `parcel_zoning`) come
  from the City's maps by lot center. Keep them out of `parcel_market.zoning`: that is the code on
  Jefferson's roll, and it groups parcels for the assessment comparison and decides what counts as a
  home. What each level of historic review covers is in `frontend/src/lib/zoning.js`: only Uptown,
  Carrollton, Mid-City and Parkview are described as demolition review only (the HDLC says so); don't
  extend that to the other partial-control districts. The dataset `hea7-kccz` looks newer but has no shapes.
- Orleans building facts (`etl/load_buildings.py`, weekly, table `parcel_building`): the City's building
  outlines by lot, and rooms and size from new-construction permits the City signed off. Don't add
  bedrooms from renovation permits: they differ from the same home's building permit about half the time
  (many list only the rooms being worked on). Never call a footprint living area, and never feed these
  into `building_area`, `year_built` or the value estimate. The outlines are undated (about 2020-21), so
  a lot demolished or built on since 2019 shows none.
- Open code-enforcement cases (`etl/load_case_details.py`, weekly, table `code_case_details`): what the
  City cited, unpaid fees and the next hearing, shown only for cases `code_cases` (the full case list)
  says are open. Never take open/closed from the "active pipeline" dataset (`8pqz-ftzc`): about half the
  cases it calls open are closed on the full list. Fees show only after a guilty finding (the pipeline
  keeps listing them after a dismissal). Always say the balance needs confirming with the City, never
  name a person, and never use cases to rank or score a place. The violations' free-text `description`
  is never requested.
- Street work and planning cases (`etl/load_city_projects.py`, weekly, tables `street_work` and
  `planning_cases`): exported as two citywide files (`street_work.json`, `planning_cases.json`) that the
  browser matches to an address (`lib/cityProjects.js`), so they add nothing per property and the address
  is sent nowhere. Never request `outreach_contact`, `lead_staff` or a case's `description` (people, and
  free text that names applicants). The City never closes many old cases: keep the two-year limit. Its
  meeting field also holds internal deadlines: show a hearing only for a case past intake, on that board's
  weekday. Never use either to rank or score a place.
- Orleans City records (`etl/load_city_records.py`, weekly): permits, code-enforcement cases and
  short-term rental licenses from data.nola.gov, matched to parcels by tax bill, lot (GEOPIN) or
  address. Those datasets also carry owners', applicants', contractors' and STR operators' names,
  phones and emails, and free-text permit descriptions: request named fields only, never `*`, and
  never add those. A property page carries the latest ten of each kind; they add ~70–100 MB to the
  Pages site (1 GB limit), so watch its size before adding fields.

## Copy and display rules

- The promise, on the page (Home, README): "Type any New Orleans or Metairie address: see who
  owns it, how it floods, and which schools are near." The short form for the top bar, School
  Finder's header and preview images (prerender's home tagline, `og_images.TAGLINE`): "Who owns
  any address, how it floods, and which schools are near." Don't promise a monthly cost: the property
  report has no mortgage calculator (the ZIP Scorecard compares the cost of buying by ZIP).
- Page titles and meta descriptions lead with the words people search ("New Orleans property
  search", "who owns New Orleans", "home values by ZIP"): `frontend/src/lib/pageMeta.js` and
  `etl/prerender.py` carry the same strings (tests check both), so change them together, and
  `index.html`'s home title and description with them. They must stay true for both parishes:
  Orleans has no assessed values or yearly tax yet, so don't offer those for New Orleans, and never
  word a title so the site reads as the Assessor's own (it uses the Assessors' public records).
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
  go to FloodLens for its flood details, and About says so. An address report's links to School
  Finder and FloodLens carry its address (`?address=`, `lib/links.js`, `lib/schools.js`) so those
  sites can link back to the report; both send their analytics the page path only, never the query,
  and the Privacy Policy and About say so. Keep that answer true when anything new leaves the
  browser. The watchlist (`lib/watchlist.js`) stays in localStorage;
  its dashboard reads only the site's own files and counts a save, never what was saved. Its
  backup/share link carries the list after "#", so it never reaches a server or the analytics.
  Sync (`lib/sync.js`, opt-in) stores the list encrypted in the browser with keys derived from
  the sync code (HKDF; AES-GCM); the code itself is never sent. Keep it that way.
- Atlas Watch alerts (opt-in, `lib/alerts.js`, `src/sw.js`): the server stores only the browser's
  push address and when it last pushed; pushes are empty, and the service worker matches the public
  `changes.json` against the list copy in Cache Storage (`lib/alertStore.js`). Never send the list,
  its ZIPs or anything derived from it to the Worker, and never put content in a push.

## Terms, Privacy and the operator

- Cloudflare's bot protection (Precursor, under Security > Settings in the dashboard) runs on
  nolaatlas.com and sets `cf_clearance` and `__cf_ob`. The Privacy Policy's Bot protection section and
  About describe it: turning it off, or on for another site, means changing both.
- The Terms of Use and Privacy Policy text, and who operates the site, live in
  `frontend/src/data/legal.json`, read by the app (`lib/legal.js`) and `etl/prerender.py`
  (/terms/, /privacy/). Placeholders (`{operated_by}`, `{owner}`, `{parties}`, `{same_operator}`)
  are filled the same way in both (`legalFill`, `legal_fill`).
- The Terms and Privacy Policy cover all four sites: nolaatlas.com, School Finder
  (schools.nolaatlas.com), FloodLens (flood.nolaatlas.com) and People (people.nolaatlas.com). Each
  links to /terms/ and /privacy/ (People from the disclaimer in its `site/common.js`).
  A change to what any of them collects belongs in this Privacy Policy and in that site's own note.
- `legal.json` ships in the app's bundle, so it holds only public text: no internal notes, no
  planned company name. `operator` and `operator_full` stay null until the LLC is registered; then
  fill them in. `contact` (hello@nolaatlas.com, Cloudflare Email Routing to the operator's
  inbox) shows in the footer's Contact section and on /terms/ and /privacy/. Bump `updated` with any wording
  change. When the site starts sending or storing something new, update the Privacy Policy too.

## Feedback Worker

- `cloudflare/feedback` serves `nolaatlas.com/api/feedback/*`. A page shows "Did this help?"
  only when `/api/feedback/health` answers. A response stores yes/no, optional notes
  (`deciding`, `data_wish`), `site` (`atlas`, `flood`, `schools`, `people`), the page path,
  and on a property report parish, ZIP and the lookup; never an email address, IP or user
  agent. The notes are emailed to hello@ and never sent to Google Analytics (`feedback_submit`
  carries only `helpful` and `site`). Sister sites load `https://nolaatlas.com/feedback-widget.js`.
  CI tests the Worker but doesn't deploy it. After a schema change, apply the new migration
  remotely, then `wrangler deploy` (see the Worker's README).
- Give every wrangler command `--config wrangler.toml`, run from the Worker's folder.

## Watchlist sync Worker

- `cloudflare/watchlist-sync` serves `nolaatlas.com/api/sync/*` from a D1 database. Like the
  link-preview Worker, CI tests it but doesn't deploy it: first deploy needs `wrangler d1 create`,
  the database id in its `wrangler.toml`, `wrangler d1 migrations apply --remote`, then
  `wrangler deploy`. A schema change is a new file in `migrations/`.
- Give every wrangler command for a Worker `--config wrangler.toml`, run from the Worker's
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

## People (people.nolaatlas.com)

- Census figures by ZIP (population, age and sex, median household income) and an Insights page on
  how the population is changing, which also uses the Louisiana Department of Health's births per
  woman. The Terms name both sources: update them if People adds another. A static site with no build step, on GitHub Pages from
  `ricksterz/nola-people`, which refreshes its own data.
- An address report links to it ("Who lives in {ZIP}", `peopleLink` in `lib/links.js`) with only the
  ZIP: never the address, the owner or anything else from the page.
- It describes who lives in a ZIP, so its figures must never feed Rank ZIPs or any other score,
  order, filter or recommendation of places here (see the Rank ZIPs rule). Keep the link's wording
  neutral, never a selling point or a warning.
- It loads the same GA4 tag as this site (`G-ZZKZKM9JLG`) on `/` and `/insights/`: page views,
  and `open_insights` when an Insights link is clicked (`link: nav|teaser`). Global Privacy
  Control skips the tag. Google gets the path only; `?zip=` is stripped. Google signals and
  ad personalization stay off. Its other cookie is the theme choice it shares with this site
  (`atlas_theme` on nolaatlas.com, `lib/themeChoice.js`; set only by the theme button; until
  then both follow the device's setting). The Privacy Policy says so. Adding another analytics
  service or cookie there means changing the policy here first.
- Its loader (`etl/load_acs.py`) reads this repo: `ZIPS_BY_PARISH`, `PARISHES` and `ACS_TABLE_URL` in
  `etl/config.py`, and `ZIP_NAMES` in `backend/queries.py` as a literal dict. Renaming or moving them
  breaks its next refresh; a missing `ZIP_NAMES` raises no error and just shows "ZIP 70130" for names.
- Its card on the home page (`views/Home.jsx`) says only what the site holds, in neutral words. The picture
  (`components/PeopleScene.jsx`, a second line) is drawn: no real people, and none of the figures.
- It isn't in the main nav and doesn't carry the shared header: its bar is the wordmark (home) and
  its own two pages, People and Insights.

## Navigation across the three sites

- The main nav is Home · Address · Market · Schools · Flood (+ Saved). Schools and Flood, and
  every other link to School Finder or FloodLens, open in the same tab with no ↗ (↗ marks a link
  that leaves for someone else's site in a new tab).
- FloodLens's and School Finder's 2D pages carry this site's header: the serif "NOLA Atlas."
  wordmark (home) and the same pill tabs in the same order (Home · Address · Market · Schools ·
  Flood, the current site in gold), so every page has a way back here. School Finder's also has
  the short-form tagline and a theme toggle. Arriving with `?address=` from a report, each also
  shows "← Back to {address}", a link to that report. Change the labels in all three repos
  together.
- The three 3D pages (this site's `/3d/`, `flood.nolaatlas.com/3d`, `schools.nolaatlas.com/3d`)
  carry a thin glass bar instead, since they have no main nav: NOLA Atlas · Address · Market ·
  Schools · Flood, the current one in gold, each opening its 3D view. NOLA Atlas returns to this
  site's home; Address is `/3d/` (here it stays and focuses the address search); Market is
  `/3d/?layer=market` (here it switches layer without a reload); Schools and Flood are the sister
  sites' `/3d`. No separate Home item: the wordmark is home.
- School Finder's pages are generated in the private `ricksterz/scs` repo (`build_prototype --site`,
  `three_d.py`, `prototype/template*.html`, `ATLAS_BAR`) into `ricksterz/open-seats`. A header or
  bar change made only in open-seats is lost at the next rebuild: make it in scs and regenerate.
  open-seats' `scripts/build_seo.py` restores only the home page's title and meta tags, `robots.txt`,
  `sitemap.xml` and `/schools/`.
- The 3D Atlas (`/3d/`, view `atlas`; `/atlas/` is a static redirect to `/3d/`): its flood tracts are
  `etl/data/floodlens_tracts.geojson`, the backtest's ranking; FloodLens's `/3d` draws the same
  ranking from its own snapshot (`data/sources/validated_tracts.json`), so refresh both together.
  That published layer stays on FloodLens **v4** (337 tracts, 43 in the top fifth). Rebuilds go
  through `etl/build_floodlens_tracts.py --scores-version v4`, which checks the v4 `tract_scores.csv`
  sha256 before writing. The rebuild workflow opens a PR only when the layer changed beyond
  `floodlens.generated`. v7 scores are FloodLens's drift log only and must never be published here.
  No hand-drawn levee or canal lines on either: FEMA's NFHL levee layer or nothing.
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
