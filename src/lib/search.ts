import { matchesAnswerFilter, searchClues, type AnswerFilter, type ClueRow } from './clues';

/**
 * Semantic + hybrid retrieval for Pratclue.
 *
 * - keyword:  SQLite FTS5 BM25 over all ~3.9M clues (the original search, unchanged)
 * - semantic: embed the query with Workers AI, nearest-neighbour lookup in Vectorize
 *             (only clues that have been embedded by scripts/embed.mjs are reachable)
 * - hybrid:   run both in parallel, merge with Reciprocal Rank Fusion (k = 60)
 */

export const EMBED_MODEL = '@cf/baai/bge-small-en-v1.5'; // 384-dim, cosine
export const RRF_K = 60;
/** How many candidates each retriever contributes before fusion. */
const CANDIDATES = 50;
/**
 * Vectorize can't filter on the answer, so with a length/pattern filter we pull the
 * maximum neighbours it allows without metadata (100) and filter those rows. A filter
 * can therefore return fewer semantic hits than an unfiltered search.
 */
const FILTERED_TOPK = 100;

export type SearchMode = 'keyword' | 'semantic' | 'hybrid';

export function parseMode(raw: string | null | undefined): SearchMode {
  return raw === 'semantic' || raw === 'hybrid' ? raw : 'keyword';
}

export interface SearchEnv {
  DB: D1Database;
  AI?: Ai;
  VECTORIZE?: VectorizeIndex;
}

/** Embed one or more texts with the same model used at index time. */
export async function embedTexts(ai: Ai, texts: string[]): Promise<number[][]> {
  const out = (await ai.run(EMBED_MODEL, { text: texts })) as { data: number[][] };
  return out.data;
}

const ROW_COLUMNS = 'id, clue, slug, answer, answer_length, source, puzzle_date';

/** Fetch clue rows by id, returned in the same order as `ids`. */
async function getRowsByIds(db: D1Database, ids: number[]): Promise<ClueRow[]> {
  if (ids.length === 0) return [];
  const byId = new Map<number, ClueRow>();
  // D1 allows at most 100 bound parameters per statement.
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const { results } = await db
      .prepare(`SELECT ${ROW_COLUMNS} FROM clues WHERE id IN (${chunk.map(() => '?').join(',')})`)
      .bind(...chunk)
      .all<ClueRow>();
    for (const r of results ?? []) byId.set(r.id, r);
  }
  return ids.map((id) => byId.get(id)).filter((r): r is ClueRow => r !== undefined);
}

/** Vector search: returns row ids ranked by cosine similarity. */
async function vectorIds(env: SearchEnv, query: string, topK: number): Promise<number[]> {
  if (!env.AI || !env.VECTORIZE) throw new SemanticUnavailableError();
  const [vector] = await embedTexts(env.AI, [query]);
  const res = await env.VECTORIZE.query(vector, {
    topK, // <= 100 is allowed when values/metadata are not returned
    returnValues: false,
    returnMetadata: 'none',
  });
  return res.matches.map((m) => Number(m.id));
}

export class SemanticUnavailableError extends Error {
  constructor() {
    super('Semantic search is not configured (missing AI or VECTORIZE binding).');
  }
}

export async function semanticSearch(env: SearchEnv, query: string, limit = 30, filter?: AnswerFilter) {
  if (!filter) return getRowsByIds(env.DB, await vectorIds(env, query, limit));
  const rows = await getRowsByIds(env.DB, await vectorIds(env, query, FILTERED_TOPK));
  return rows.filter((r) => matchesAnswerFilter(r, filter)).slice(0, limit);
}

/**
 * Reciprocal Rank Fusion: score(d) = sum over lists of 1 / (k + rank_d), rank starting at 1.
 * Exported so the eval / tests can use exactly the same fusion.
 */
export function rrfFuse(lists: number[][], k = RRF_K): number[] {
  const scores = new Map<number, number>();
  for (const list of lists) {
    list.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + i + 1)));
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

export async function hybridSearch(env: SearchEnv, query: string, limit = 30, filter?: AnswerFilter) {
  const [kwRows, rawSemIds] = await Promise.all([
    searchClues(env.DB, query, CANDIDATES, filter),
    vectorIds(env, query, filter ? FILTERED_TOPK : CANDIDATES),
  ]);
  const known = new Map(kwRows.map((r) => [r.id, r]));

  let semIds = rawSemIds;
  if (filter) {
    // Need the rows to apply the answer filter to vector hits.
    const semRows = await getRowsByIds(env.DB, rawSemIds.filter((id) => !known.has(id)));
    for (const r of semRows) known.set(r.id, r);
    semIds = rawSemIds.filter((id) => known.has(id) && matchesAnswerFilter(known.get(id)!, filter));
  }
  const fused = rrfFuse([kwRows.map((r) => r.id), semIds]).slice(0, limit);

  // Keyword rows are already loaded; only fetch the vector-only hits from D1.
  const missing = fused.filter((id) => !known.has(id));
  for (const r of await getRowsByIds(env.DB, missing)) known.set(r.id, r);
  return fused.map((id) => known.get(id)).filter((r): r is ClueRow => r !== undefined);
}

export async function search(
  env: SearchEnv,
  query: string,
  mode: SearchMode,
  limit = 30,
  filter?: AnswerFilter
) {
  switch (mode) {
    case 'semantic':
      return semanticSearch(env, query, limit, filter);
    case 'hybrid':
      return hybridSearch(env, query, limit, filter);
    default:
      return searchClues(env.DB, query, limit, filter);
  }
}
