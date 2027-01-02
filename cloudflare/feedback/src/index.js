// Feedback Worker entry for the NOLA Atlas sites. Named exports live in handler.js: Wrangler
// treats every export of this file as a handler, so constants stay out of it.

import { handle, sweep } from "./handler.js";

function json(body, status = 200) {
  return new Response(body == null ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch {
      return json({ error: "unavailable" }, 503);
    }
  },
  scheduled(_event, env, ctx) {
    ctx.waitUntil(sweep(env));
  },
};
