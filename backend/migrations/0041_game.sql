-- Игра за запознанства на събитията (/events/bulgarian-hr-network/igra/, POST /api/game).
-- Играчът влиза с име и кода от билета, получава таен въпрос и отговаря.
CREATE TABLE IF NOT EXISTS game_players (
  event_slug TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  question INTEGER NOT NULL,
  answer TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (event_slug, code)
);

-- Едно запознанство: играч (code) е научил тайния отговор на друг (other).
-- Точки: 1 за верен отговор + 2 за снимка + 3 за одобрен пост = до 6.
CREATE TABLE IF NOT EXISTS game_meets (
  event_slug TEXT NOT NULL,
  code TEXT NOT NULL,
  other TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  answer_ok INTEGER NOT NULL DEFAULT 0,
  photo TEXT,
  post_url TEXT,
  post_status TEXT NOT NULL DEFAULT 'none' CHECK (post_status IN ('none','pending','approved','rejected')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (event_slug, code, other)
);
CREATE INDEX IF NOT EXISTS idx_game_meets_post ON game_meets(event_slug, post_status);
