// Property-report feedback for nolaatlas.com (route nolaatlas.com/api/feedback/*, wrangler.toml).
// The browser posts yes/no, an optional note, the parish, the ZIP and the report lookup. This
// Worker stores the row in D1 and emails it to hello@nolaatlas.com. It never stores an email
// address, an IP, or a user agent. The site shows the prompt only when /health answers.
//
//   GET  /api/feedback/health    {ok: true}
//   POST /api/feedback/submit    {helpful, deciding?, parish, zip?, slug, website?}

export const MAX_BODY = 4 * 1024;
export const MAX_DECIDING = 500;
export const MAX_SLUG = 200;
export const KEEP_DAYS = 400;
export const DAILY_CAP = 300;
const PARISHES = new Set(["orleans", "jefferson"]);
const HELPFUL = new Set(["yes", "no"]);
const ORIGINS = new Set(["https://nolaatlas.com", "https://www.nolaatlas.com"]);
const TO = "hello@nolaatlas.com";
const FROM = { email: "feedback@nolaatlas.com", name: "NOLA Atlas" };

function json(body, status = 200) {
  return new Response(body == null ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

function cleanText(value, max) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max);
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
  const parish = typeof body.parish === "string" ? body.parish.trim().toLowerCase() : "";
  if (!PARISHES.has(parish)) return null;
  const slug = cleanText(body.slug, MAX_SLUG);
  if (!slug) return null;
  const zipRaw = typeof body.zip === "string" ? body.zip.trim() : body.zip == null ? "" : String(body.zip);
  const zip = /^\d{5}$/.test(zipRaw) ? zipRaw : "";
  const deciding = cleanText(body.deciding, MAX_DECIDING);
  const website = typeof body.website === "string" ? body.website : "";
  return { helpful, parish, zip, slug, deciding, website };
}

function mailText(row) {
  const lines = [
    `Did this help? ${row.helpful}`,
    `Parish: ${row.parish}`,
    `ZIP: ${row.zip || "(none)"}`,
    `Report: ${row.slug}`,
  ];
  if (row.deciding) lines.push("", "What were you deciding?", row.deciding);
  return lines.join("\n");
}

async function sendMail(env, row) {
  if (!env.EMAIL?.send) return false;
  try {
    await env.EMAIL.send({
      to: TO,
      from: FROM,
      subject: `Property report feedback: ${row.helpful}`,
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
  if (origin && !ORIGINS.has(origin)) return json({ error: "forbidden" }, 403);
  if (path === "health" && request.method === "GET") return json({ ok: true });
  if (path !== "submit") return json({ error: "not found" }, 404);
  if (request.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!(request.headers.get("content-type") || "").startsWith("application/json")) return json({ error: "json only" }, 415);
  if (await rateLimited(request, env)) return json({ error: "slow down" }, 429);
  const parsed = parseFeedback(await readBody(request));
  if (!parsed) return json({ error: "bad request" }, 400);
  // A filled honeypot is a bot. Answer as if it worked, and store nothing.
  if (parsed.website.trim()) return json({ ok: true });
  if (await overDailyCap(env.DB, now)) return json({ error: "slow down" }, 429);
  const created = now.toISOString();
  const inserted = await env.DB.prepare(
    "INSERT INTO feedback (helpful, deciding, parish, zip, slug, created_at, emailed) VALUES (?, ?, ?, ?, ?, ?, 0)"
  )
    .bind(parsed.helpful, parsed.deciding || null, parsed.parish, parsed.zip || null, parsed.slug, created)
    .run();
  const id = inserted.meta?.last_row_id;
  if (await sendMail(env, parsed) && id != null) await markEmailed(env.DB, id);
  return json({ ok: true });
}

/** Retry mail that didn't send, then drop responses older than KEEP_DAYS. */
export async function sweep(env, now = new Date()) {
  if (env.EMAIL?.send) {
    const pending = await env.DB.prepare(
      "SELECT id, helpful, deciding, parish, zip, slug FROM feedback WHERE emailed = 0 ORDER BY id LIMIT 20"
    ).all();
    for (const row of pending.results || []) {
      if (await sendMail(env, { ...row, deciding: row.deciding || "", zip: row.zip || "" })) await markEmailed(env.DB, row.id);
    }
  }
  const cutoff = new Date(now.getTime() - KEEP_DAYS * 86400000).toISOString();
  const r = await env.DB.prepare("DELETE FROM feedback WHERE created_at < ?").bind(cutoff).run();
  return r.meta.changes;
}
