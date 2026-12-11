// Cloudflare Worker on nolaatlas.com/property/* and /ownership/* (wrangler.toml): fills the
// link-preview tags of property and owner lookups, which share their tab's pre-built HTML, with
// that property's or owner's details. See meta.js. Its cron trigger also keeps FloodLens awake
// (keepawake.js). Deploy: `npx wrangler deploy --config wrangler.toml` in this folder.

import { pingFloodLens } from "./keepawake.js";
import { previewFor } from "./meta.js";

const CACHE_SECONDS = 3600;

async function getJson(origin, path) {
  const res = await fetch(new URL(path, origin), { cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true } });
  if (!res.ok) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function setContent(meta) {
  return { element: (el) => el.setAttribute("content", meta) };
}

export default {
  scheduled(event, env, ctx) {
    ctx.waitUntil(pingFloodLens());
  },

  async fetch(request) {
    const res = await fetch(request);
    const url = new URL(request.url);
    if (request.method !== "GET" || !url.search || !(res.headers.get("content-type") || "").includes("text/html")) {
      return res;
    }
    let preview = null;
    try {
      preview = await previewFor(url, (path) => getJson(url.origin, path));
    } catch {
      preview = null; // a lookup problem must never break the page
    }
    if (!preview) return res;
    const shared = url.href;
    return new HTMLRewriter()
      .on("title", { element: (el) => el.setInnerContent(preview.title) })
      .on('meta[name="description"]', setContent(preview.description))
      .on('meta[property="og:title"]', setContent(preview.title))
      .on('meta[property="og:description"]', setContent(preview.description))
      .on('meta[property="og:url"]', setContent(shared))
      .on('meta[property="og:image"]', setContent(preview.image))
      .on('meta[property="og:image:alt"]', setContent(preview.imageAlt))
      .on('meta[name="twitter:title"]', setContent(preview.title))
      .on('meta[name="twitter:description"]', setContent(preview.description))
      .on('meta[name="twitter:image"]', setContent(preview.image))
      .transform(res);
  },
};
