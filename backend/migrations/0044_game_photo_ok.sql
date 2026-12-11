-- Играта: съгласие снимките с човека да се показват на големия екран в залата.
ALTER TABLE game_players ADD COLUMN photo_ok INTEGER NOT NULL DEFAULT 0;
