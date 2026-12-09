-- Томбола (/events/checkin/tombola/): наградите и печелившите на събитието, за да се виждат от всяко устройство.
CREATE TABLE IF NOT EXISTS tombola (
  event_slug TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);
