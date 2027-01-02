# Feedback Worker

Optional "Did this help?" responses for the NOLA Atlas sites. The Worker lives on
`nolaatlas.com/api/feedback/*`, stores each row in D1 (`nolaatlas-feedback`), and emails
hello@nolaatlas.com. CI tests it; it is not deployed from CI.

Give every wrangler command `--config wrangler.toml`, run from this folder.

## JSON contract

`GET /api/feedback/health` → `{ "ok": true }`

`POST /api/feedback/submit` with `Content-Type: application/json`:

| Field | Required | Notes |
| --- | --- | --- |
| `helpful` | yes | `"yes"` or `"no"` |
| `deciding` | no | Free text, max 500 characters. "What were you deciding?" |
| `data_wish` | no | Free text, max 500 characters. "What data do you wish we had?" |
| `site` | no | `"atlas"` (default), `"flood"`, `"schools"`, or `"people"` |
| `page` | no | Path only, max 200 characters. A query string or hash is stripped |
| `parish` | atlas only | `"orleans"` or `"jefferson"`. Optional when `site` is not `atlas` |
| `slug` | atlas only | Report lookup, max 200 characters. Optional when `site` is not `atlas` |
| `zip` | no | Five digits |
| `website` | no | Honeypot. A filled value stores nothing and still answers `{ "ok": true }` |

The live property-report card may still post `{ helpful, deciding?, parish, zip?, slug, website? }`
with no `site`; that is stored as `atlas`.

Success: `{ "ok": true }`. Errors: `400` bad request, `403` origin, `405` method, `415` not JSON,
`429` rate limit or daily cap.

Allowed browser origins: `https://nolaatlas.com`, `https://www.nolaatlas.com`,
`https://flood.nolaatlas.com`, `https://schools.nolaatlas.com`, `https://people.nolaatlas.com`.
Cross-origin `GET /health` and `POST /submit` send CORS headers for those origins; `OPTIONS`
is the preflight. Other origins are refused.

The Worker never stores an email address, IP, or user agent. The IP is only the rate-limit key.
Responses older than 400 days are deleted.

## Embed snippet

Any NOLA Atlas site can show the same card with one tag. The script is served from this site
after a Pages deploy (`frontend/public/feedback-widget.js` → `https://nolaatlas.com/feedback-widget.js`).

```html
<script src="https://nolaatlas.com/feedback-widget.js" data-site="flood" defer></script>
```

`data-site` is `atlas`, `flood`, `schools`, or `people`. Optional attributes:

- `data-mount="#id"` — mount inside that element. Otherwise `#nola-feedback`, `[data-nola-feedback]`,
  or a node inserted before `<footer>` (or at the end of `<body>`).
- `data-endpoint` — API root, default `https://nolaatlas.com/api/feedback`.
- `data-parish`, `data-zip`, `data-slug` — property-report fields when `data-site="atlas"`.

The card stays hidden unless `GET /health` returns `{ok:true}`. It is dismissible and shown at
most once per page per device (`localStorage`). Yes/No, then optional "What were you deciding?"
and "What data do you wish we had?". If `window.gtag` exists and analytics consent allows
(Global Privacy Control off, not localhost), it fires `feedback_submit` with `helpful` and
`site` only.

## After merge (do not run from this PR)

Do not apply the migration or deploy from the pull request. After merge, from this folder:

```bash
npx wrangler d1 migrations apply nolaatlas-feedback --remote --config wrangler.toml
npx wrangler deploy --config wrangler.toml
```

Apply `0002` before the deploy: the new Worker writes `data_wish`, `site`, and `page`.
The live card keeps working either way; sister sites need the CORS headers from the new deploy.

To read recent rows:

```bash
npx wrangler d1 execute nolaatlas-feedback --remote --config wrangler.toml --command "SELECT created_at, helpful, site, page, parish, zip, slug, deciding, data_wish, emailed FROM feedback ORDER BY id DESC LIMIT 50"
```
