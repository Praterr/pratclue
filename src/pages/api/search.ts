import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { parseMode, search, SemanticUnavailableError, type SearchEnv } from '../../lib/search';
import { parseAnswerFilter } from '../../lib/clues';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/**
 * GET /api/search?q=...&mode=keyword|semantic|hybrid&limit=N&len=5&pattern=P?R?S
 * mode defaults to keyword (the original FTS5 behaviour). len / pattern filter the
 * answers (pattern wildcards: ? . _). A clue query is still required.
 */
export const GET: APIRoute = async ({ url }) => {
  const query = url.searchParams.get('q')?.trim() ?? '';
  const mode = parseMode(url.searchParams.get('mode'));
  const limitParam = parseInt(url.searchParams.get('limit') ?? '', 10);
  const limit = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), 50) : 30;

  const filter = parseAnswerFilter(url.searchParams.get('len'), url.searchParams.get('pattern'));

  if (!query) return json({ mode, filter, results: [] });

  try {
    const results = await search(env as unknown as SearchEnv, query, mode, limit, filter);
    return json({ mode, filter, results });
  } catch (err) {
    if (err instanceof SemanticUnavailableError) return json({ mode, error: err.message, results: [] }, 503);
    console.error('search failed', mode, err);
    return json({ mode, error: 'Search failed', results: [] }, 500);
  }
};
