-- Feedback from every NOLA Atlas site, not only property reports. Existing rows stay
-- site = atlas. parish and slug stay as they were (required for a property report);
-- other sites may leave them empty. page is the path only, never a query string.
ALTER TABLE feedback ADD COLUMN data_wish TEXT;
ALTER TABLE feedback ADD COLUMN site TEXT NOT NULL DEFAULT 'atlas';
ALTER TABLE feedback ADD COLUMN page TEXT;
CREATE INDEX feedback_site ON feedback (site);
