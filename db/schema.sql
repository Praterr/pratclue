-- Pratclue database schema
-- Run with: npx wrangler d1 execute pratclue-db --local --file=./db/schema.sql
-- (drop --local once you're pointed at the real remote D1 database)

DROP TABLE IF EXISTS clues;
CREATE TABLE clues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  clue TEXT NOT NULL,
  slug TEXT NOT NULL,    -- lowercase, hyphenated version of clue, used in /clue/[slug] URLs
  answer TEXT NOT NULL,
  answer_length INTEGER NOT NULL,
  source TEXT,           -- e.g. "NYT", "LA Times" (from the xd corpus metadata)
  puzzle_date TEXT       -- e.g. "2024-03-14", nullable if unknown
);

CREATE INDEX idx_clues_answer ON clues(answer);
CREATE INDEX idx_clues_answer_length ON clues(answer_length);
CREATE INDEX idx_clues_slug ON clues(slug);

-- FTS5 virtual table for fast full-text clue search.
-- content='clues' + content_rowid means it stays in sync with the base table
-- via triggers below, without duplicating storage.
DROP TABLE IF EXISTS clues_fts;
CREATE VIRTUAL TABLE clues_fts USING fts5(
  clue,
  content='clues',
  content_rowid='id'
);

-- Keep clues_fts in sync automatically on insert/update/delete.
CREATE TRIGGER clues_ai AFTER INSERT ON clues BEGIN
  INSERT INTO clues_fts(rowid, clue) VALUES (new.id, new.clue);
END;

CREATE TRIGGER clues_ad AFTER DELETE ON clues BEGIN
  INSERT INTO clues_fts(clues_fts, rowid, clue) VALUES ('delete', old.id, old.clue);
END;

CREATE TRIGGER clues_au AFTER UPDATE ON clues BEGIN
  INSERT INTO clues_fts(clues_fts, rowid, clue) VALUES ('delete', old.id, old.clue);
  INSERT INTO clues_fts(rowid, clue) VALUES (new.id, new.clue);
END;
