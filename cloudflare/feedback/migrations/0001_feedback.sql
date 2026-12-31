-- One row per property-report feedback response. No email address, IP, or user agent:
-- parish, ZIP and the report lookup are enough to know which report it was about.
CREATE TABLE feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  helpful TEXT NOT NULL,
  deciding TEXT,
  parish TEXT NOT NULL,
  zip TEXT,
  slug TEXT NOT NULL,
  created_at TEXT NOT NULL,
  emailed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX feedback_created_at ON feedback (created_at);
CREATE INDEX feedback_emailed ON feedback (emailed);
