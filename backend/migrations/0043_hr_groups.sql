-- Записване на няколко души наведнъж за Bulgarian HR Network (до 5 билета, едно плащане).
-- Купувачът е в AWS записването; тук са допълнителните хора (име, позиция, имейл), за да получи всеки свой билет.
CREATE TABLE IF NOT EXISTS hr_groups (
  id TEXT PRIMARY KEY,
  buyer_email TEXT NOT NULL,
  buyer_name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  attendees TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hr_groups_email ON hr_groups(buyer_email, created_at);

-- Играта: личният имейл на играча е задължителен; съгласие за покани за следващи събития (GDPR).
ALTER TABLE game_players ADD COLUMN invite_ok INTEGER NOT NULL DEFAULT 0;
