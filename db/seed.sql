-- Sample data so you can test the site end-to-end right away.
-- Run with: npx wrangler d1 execute pratclue-db --local --file=./db/seed.sql
-- Replace this with your real ~3.9M row xd-corpus import when ready
-- (see README.md -> "Importing your full dataset").

INSERT INTO clues (clue, slug, answer, answer_length, source, puzzle_date) VALUES
  ('Everywhere', 'everywhere', 'ALLOVERTHESHOP', 14, 'NYT', '2024-01-15'),
  ('Everywhere', 'everywhere', 'OMNIPRESENT', 11, 'NYT', '2023-11-02'),
  ('Everywhere', 'everywhere', 'ALLOVER', 7, 'LA Times', '2024-03-01'),
  ('Everywhere', 'everywhere', 'UBIQUITOUS', 10, 'NYT', '2022-06-20'),
  ('Capital of France', 'capital-of-france', 'PARIS', 5, 'NYT', '2024-02-10'),
  ('Opposite of "everywhere"', 'opposite-of-everywhere', 'NOWHERE', 7, 'NYT', '2023-08-05'),
  ('Solitary', 'solitary', 'ALONE', 5, 'LA Times', '2024-04-11'),
  ('Big Apple, briefly', 'big-apple-briefly', 'NYC', 3, 'NYT', '2024-05-01'),
  ('Feline pet', 'feline-pet', 'CAT', 3, 'NYT', '2024-05-02'),
  ('Canine pet', 'canine-pet', 'DOG', 3, 'NYT', '2024-05-03'),
  ('Tech news website', 'tech-news-website', 'CNET', 4, 'NYT', '2024-05-04'),
  ('Tech news website', 'tech-news-website', 'WIRED', 5, 'LA Times', '2024-05-05'),
  ('Puzzle grid unit', 'puzzle-grid-unit', 'SQUARE', 6, 'NYT', '2024-05-06'),
  ('Puzzle solver''s aid', 'puzzle-solvers-aid', 'HINT', 4, 'NYT', '2024-05-07'),
  ('Word before "puzzle" or "board"', 'word-before-puzzle-or-board', 'CROSS', 5, 'NYT', '2024-05-08');
