-- Display names are editable and cannot establish ownership of earlier uploads.
ALTER TABLE emotes ADD COLUMN created_by TEXT REFERENCES accounts(id);

CREATE INDEX IF NOT EXISTS emotes_created_by_date ON emotes(created_by, created_at DESC, id);
CREATE INDEX IF NOT EXISTS saved_emotes_user_date ON saved_emotes(user_id, saved_at DESC, emote_id);
