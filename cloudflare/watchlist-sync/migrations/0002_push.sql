-- Atlas Watch alerts (src/push.js). One row per browser that turned alerts on: only its push
-- address, a URL issued by the browser's push service. Nothing about the saved list: the browser
-- matches the site's public changes feed against its own list when a push wakes it.
--   sent_for  the feed's `updated` date this browser was last woken for (or had seen when it
--             subscribed), so it isn't woken twice for the same changes
--   sent_at   when it was last woken, so it is woken at most once a week
CREATE TABLE push_subs (
  endpoint TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  sent_for TEXT,
  sent_at TEXT
);
CREATE INDEX push_subs_sent_at ON push_subs (sent_at);
