-- Чекиране на входа за всички събития (страница /events/checkin/, POST /api/checkin).
ALTER TABLE attendees ADD COLUMN checked_in_by TEXT;
ALTER TABLE attendees ADD COLUMN table_no INTEGER;
-- Подредба на залата за всяко събитие: брой маси и места на маса (0 = без ограничение). Настройва се от /events/checkin/#hall.
ALTER TABLE events ADD COLUMN tables INTEGER NOT NULL DEFAULT 6;
ALTER TABLE events ADD COLUMN seats INTEGER NOT NULL DEFAULT 0;

-- Грешни ПИН-ове: след 30 за 10 минути чекирането спира, за да не се налучква ПИН-ът.
CREATE TABLE IF NOT EXISTS checkin_fails (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  count INTEGER NOT NULL,
  reset_at TEXT NOT NULL
);
