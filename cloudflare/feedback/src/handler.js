// Feedback for the NOLA Atlas sites (route nolaatlas.com/api/feedback/*, wrangler.toml).
// The browser posts yes/no, optional notes, which site and page, and for a property report
// the parish, ZIP and lookup. This Worker stores the row in D1 and emails it to
// hello@nolaatlas.com. It never stores an email address, an IP, or a user agent. A site
// shows the prompt only when /health answers.
//
//   GET  /api/feedback/health    {ok: true}
//   POST /api/feedback/submit    {helpful, deciding?, data_wish?, site?, page?, parish?, zip?, slug?, website?}
//
// The live property-report card still posts {helpful, deciding?, parish, zip?, slug, website?}
// with no site: that is treated as site "atlas".

export const MAX_BODY = 4 * 1024;
export const MAX_DECIDING = 500;
export const MAX_DATA_WISH = 500;
export const MAX_SLUG = 200;
export const MAX_PAGE = 200;
export const KEEP_DAYS = 400;
export const DAILY_CAP = 300;
const PARISHES = new Set(["orleans", "jefferson"]);
const HELPFUL = new Set(["yes", "no"]);
const SITES = new Set(["atlas", "flood", "schools", "people"]);
export const ORIGINS = new Set([
  "https://nolaatlas.com",
  "https://www.nolaatlas.com",
  "https://flood.nolaatlas.com",
  "https://schools.nolaatlas.com",
  "https://people.nolaatlas.com",
]);
const TO = "hello@nolaatlas.com";
const FROM = { email: "feedback@nolaatlas.com", name: "NOLA Atlas" };
const SITE_LABEL = { atlas: "NOLA Atlas", flood: "FloodLens", schools: "School Finder", people: "People" };

function corsHeaders(origin) {
  if (!origin || !ORIGINS.has(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

function json(body, status = 200, origin) {
  return new Response(body == null ? null : JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...corsHeaders(origin),
    },
  });
}

function cleanText(value, max) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max);
}

/** Path only: drop a query or hash if one was sent, and keep a leading slash. */
export function cleanPage(value) {
  if (typeof value !== "string") return "";
  let path = value.trim();
  if (!path) return "";
  try {
    if (/^[a-z][a-z0-9+.-]*:/i.test(path)) path = new URL(path).pathname;
  } catch {
    return "";
  }
  path = path.split("#")[0].split("?")[0];
  if (!path.startsWith("/")) path = `/${path}`;
  if (path.startsWith("//")) return "";
  return cleanText(path, MAX_PAGE);
}

async function readBody(request) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > MAX_BODY) return null;
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The posted fields, or null when they can't be a real response. */
export function parseFeedback(body) {
  if (!body || typeof body !== "object") return null;
  const helpful = typeof body.helpful === "string" ? body.helpful.trim().toLowerCase() : "";
  if (!HELPFUL.has(helpful)) return null;
  const siteRaw = typeof body.site === "string" ? body.site.trim().toLowerCase() : "";
  const site = siteRaw || "atlas";
  if (!SITES.has(site)) return null;
  const parish = typeof body.parish === "string" ? body.parish.trim().toLowerCase() : "";
  const slug = cleanText(body.slug, MAX_SLUG);
  if (site === "atlas") {
    if (!PARISHES.has(parish) || !slug) return null;
  } else if (parish && !PARISHES.has(parish)) {
    return null;
  }
  const zipRaw = typeof body.zip === "string" ? body.zip.trim() : body.zip == null ? "" : String(body.zip);
  const zip = /^\d{5}$/.test(zipRaw) ? zipRaw : "";
  const deciding = cleanText(body.deciding, MAX_DECIDING);
  const dataWish = cleanText(body.data_wish, MAX_DATA_WISH);
  const page = cleanPage(body.page);
  const website = typeof body.website === "string" ? body.website : "";
  return { helpful, parish, zip, slug, deciding, data_wish: dataWish, site, page, website };
}

function mailText(row) {
  const site = row.site || "atlas";
  const lines = [
    `Did this help? ${row.helpful}`,
    `Site: ${SITE_LABEL[site] || site} (${site})`,
    `Page: ${row.page || "(none)"}`,
    `Parish: ${row.parish || "(none)"}`,
    `ZIP: ${row.zip || "(none)"}`,
    `Report: ${row.slug || "(none)"}`,
  ];
  if (row.deciding) lines.push("", "What were you deciding?", row.deciding);
  if (row.data_wish) lines.push("", "What data do you wish we had?", row.data_wish);
  return lines.join("\n");
}

async function sendMail(env, row) {
  if (!env.EMAIL?.send) return false;
  const site = row.site || "atlas";
  const label = SITE_LABEL[site] || site;
  try {
    await env.EMAIL.send({
      to: TO,
      from: FROM,
      subject: site === "atlas" ? `Property report feedback: ${row.helpful}` : `${label} feedback: ${row.helpful}`,
      text: mailText(row),
    });
    return true;
  } catch {
    return false;
  }
}

async function markEmailed(db, id) {
  await db.prepare("UPDATE feedback SET emailed = 1 WHERE id = ?").bind(id).run();
}

async function overDailyCap(db, now) {
  const day = now.toISOString().slice(0, 10);
  const row = await db.prepare("SELECT COUNT(*) AS n FROM feedback WHERE created_at >= ?").bind(`${day}T00:00:00.000Z`).first();
  return Number(row?.n || 0) >= DAILY_CAP;
}

async function rateLimited(request, env) {
  if (!env.RATE_LIMITER?.limit) return false;
  // Cloudflare already sees the connecting IP; it is the rate-limit key only, never stored.
  const key = request.headers.get("cf-connecting-ip") || "local";
  const { success } = await env.RATE_LIMITER.limit({ key });
  return !success;
}

export async function handle(request, env, now = new Date()) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/feedback\/?/, "");
  const origin = request.headers.get("origin");
  if (origin && !ORIGINS.has(origin)) return json({ error: "forbidden" }, 403, origin);
  if (request.method === "OPTIONS") {
    if (!origin || !ORIGINS.has(origin)) return json({ error: "forbidden" }, 403, origin);
    return new Response(null, { status: 204, headers: { ...corsHeaders(origin), "cache-control": "no-store" } });
  }
  if (path === "health" && request.method === "GET") return json({ ok: true }, 200, origin);
  if (path !== "submit") return json({ error: "not found" }, 404, origin);
  if (request.method !== "POST") return json({ error: "method not allowed" }, 405, origin);
  if (!(request.headers.get("content-type") || "").startsWith("application/json")) return json({ error: "json only" }, 415, origin);
  if (await rateLimited(request, env)) return json({ error: "slow down" }, 429, origin);
  const parsed = parseFeedback(await readBody(request));
  if (!parsed) return json({ error: "bad request" }, 400, origin);
  // A filled honeypot is a bot. Answer as if it worked, and store nothing.
  if (parsed.website.trim()) return json({ ok: true }, 200, origin);
  if (await overDailyCap(env.DB, now)) return json({ error: "slow down" }, 429, origin);
  const created = now.toISOString();
  // parish and slug are NOT NULL on the live table: other sites store an empty string.
  const inserted = await env.DB.prepare(
    "INSERT INTO feedback (helpful, deciding, data_wish, parish, zip, slug, site, page, created_at, emailed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)"
  )
    .bind(
      parsed.helpful,
      parsed.deciding || null,
      parsed.data_wish || null,
      parsed.parish || "",
      parsed.zip || null,
      parsed.slug || "",
      parsed.site,
      parsed.page || null,
      created
    )
    .run();
  const id = inserted.meta?.last_row_id;
  if ((await sendMail(env, parsed)) && id != null) await markEmailed(env.DB, id);
  return json({ ok: true }, 200, origin);
}

/** Retry mail that didn't send, then drop responses older than KEEP_DAYS. */
export async function sweep(env, now = new Date()) {
  if (env.EMAIL?.send) {
    const pending = await env.DB.prepare(
      "SELECT id, helpful, deciding, data_wish, parish, zip, slug, site, page FROM feedback WHERE emailed = 0 ORDER BY id LIMIT 20"
    ).all();
    for (const row of pending.results || []) {
      if (
        await sendMail(env, {
          ...row,
          deciding: row.deciding || "",
          data_wish: row.data_wish || "",
          zip: row.zip || "",
          site: row.site || "atlas",
          page: row.page || "",
        })
      ) {
        await markEmailed(env.DB, row.id);
      }
    }
  }
  const cutoff = new Date(now.getTime() - KEEP_DAYS * 86400000).toISOString();
  const r = await env.DB.prepare("DELETE FROM feedback WHERE created_at < ?").bind(cutoff).run();
  return r.meta.changes;
}
