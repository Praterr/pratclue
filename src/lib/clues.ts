export interface ClueRow {
  id: number;
  clue: string;
  slug: string;
  answer: string;
  answer_length: number;
  source: string | null;
  puzzle_date: string | null;
}

/** Real clues are short; extra words only add FTS work (an 80-word query took ~3s). */
const MAX_QUERY_WORDS = 12;

/** Escape a raw user query for safe use inside an FTS5 MATCH expression. */
function toFtsQuery(raw: string): string {
  // Wrap each word in quotes and join with AND-implicit space,
  // and append a wildcard so partial words still match ("everyw" -> "everywhere").
  const words = raw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_QUERY_WORDS)
    .map((w) => `"${w.replace(/"/g, '""')}"*`);
  return words.join(' ');
}

/**
 * Optional constraint on the answer: letter count and/or a pattern such as "P?R?S"
 * ("?" = any one letter). A pattern implies its own length.
 */
export interface AnswerFilter {
  length?: number;
  /** SQLite GLOB pattern over the uppercase answer, e.g. "P?R?S". */
  glob?: string;
}

/** Parse ?len= and ?pattern= (letters/digits plus ? . or _ as wildcards). Returns undefined if no filter. */
export function parseAnswerFilter(len: string | null, pattern: string | null): AnswerFilter | undefined {
  const pat = (pattern ?? '').toUpperCase().replace(/[\s-]/g, '').replace(/[._*]/g, '?');
  if (pat && /^[A-Z0-9?]{1,40}$/.test(pat)) {
    return { length: pat.length, glob: /[A-Z0-9]/.test(pat) ? pat : undefined };
  }
  const n = parseInt(len ?? '', 10);
  if (Number.isFinite(n) && n >= 1 && n <= 75) return { length: n };
  return undefined;
}

/** Same rule as the SQL filter, for rows that come back from vector search. */
export function matchesAnswerFilter(row: ClueRow, filter?: AnswerFilter): boolean {
  if (!filter) return true;
  if (filter.length && row.answer_length !== filter.length) return false;
  if (filter.glob) {
    const answer = row.answer.toUpperCase();
    for (let i = 0; i < filter.glob.length; i++) {
      if (filter.glob[i] !== '?' && filter.glob[i] !== answer[i]) return false;
    }
  }
  return true;
}

/** Full-text search over clues, grouped by matching clue text. */
export async function searchClues(db: D1Database, query: string, limit = 30, filter?: AnswerFilter) {
  const ftsQuery = toFtsQuery(query);
  if (!ftsQuery) return [];

  const binds: unknown[] = [ftsQuery, limit];
  let where = '';
  // "+" stops SQLite from using idx_clues_answer_length here: with the index it scans every
  // answer of that length (~870k rows read); without it, it walks FTS matches in rank
  // order and stops at `limit` hits (typically a few hundred rows read).
  if (filter?.length) {
    binds.push(filter.length);
    where += ` AND +c.answer_length = ?${binds.length}`;
  }
  if (filter?.glob) {
    binds.push(filter.glob);
    where += ` AND upper(c.answer) GLOB ?${binds.length}`;
  }

  const { results } = await db
    .prepare(
      `SELECT c.id, c.clue, c.slug, c.answer, c.answer_length, c.source, c.puzzle_date
       FROM clues_fts
       JOIN clues c ON c.id = clues_fts.rowid
       WHERE clues_fts MATCH ?1${where}
       ORDER BY rank
       LIMIT ?2`
    )
    .bind(...binds)
    .all<ClueRow>();

  return results ?? [];
}

/** All recorded answers for a clue, looked up by its slug (used on /clue/[slug] pages). */
export async function getAnswersForSlug(db: D1Database, slug: string) {
  const { results } = await db
    .prepare(
      `SELECT id, clue, slug, answer, answer_length, source, puzzle_date
       FROM clues
       WHERE slug = ?1
       ORDER BY answer_length ASC`
    )
    .bind(slug)
    .all<ClueRow>();

  return results ?? [];
}

/** URL-safe slug for a clue. Use this when importing data to fill the `slug` column. */
export function slugifyClue(clue: string): string {
  return clue
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}
