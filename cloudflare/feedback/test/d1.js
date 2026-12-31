// A stand-in for Cloudflare D1 in tests: node:sqlite behind D1's prepare().bind().first()/run()
// API, with the real migrations applied.
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export function fakeD1() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  return {
    raw: db,
    prepare(sql) {
      const stmt = db.prepare(sql);
      const bound = (args) => ({
        first: async () => stmt.get(...args) ?? null,
        run: async () => {
          const info = stmt.run(...args);
          return { meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
        },
        all: async () => ({ results: stmt.all(...args) }),
      });
      return { bind: (...args) => bound(args), ...bound([]) };
    },
  };
}

export function fakeMail() {
  const sent = [];
  return {
    sent,
    send: async (msg) => {
      sent.push(msg);
      return { messageId: `m${sent.length}` };
    },
  };
}

export function fakeLimit({ allow = true } = {}) {
  const keys = [];
  return {
    keys,
    limit: async ({ key }) => {
      keys.push(key);
      return { success: allow };
    },
  };
}
