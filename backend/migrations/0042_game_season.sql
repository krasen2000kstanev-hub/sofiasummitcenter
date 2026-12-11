-- Играта като постоянно състезание: имейл за класирането за годината, бонус въпроси за лекцията и обратна връзка,
-- награди и реклама, които екипът пише от /events/checkin/igra/.
ALTER TABLE game_players ADD COLUMN email TEXT;

-- Бонус въпрос (1,5 точки): лекцията и обратна връзка. Открива се от екипа след лекцията.
CREATE TABLE IF NOT EXISTS game_bonus (
  event_slug TEXT NOT NULL,
  code TEXT NOT NULL,
  qid INTEGER NOT NULL,
  answer TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (event_slug, code, qid)
);

-- Настройки: ключ 'season' (награда за годината, реклама) и 'event:<slug>' (бонус въпросите отворени ли са, награди тази вечер).
CREATE TABLE IF NOT EXISTS game_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
