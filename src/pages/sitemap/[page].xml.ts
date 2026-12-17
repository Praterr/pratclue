import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { withEdgeCache } from '../../lib/edgeCache';

/**
 * Each child sitemap covers a fixed range of clues.id values. A range of 45,000 ids
 * yields at most 45,000 URLs (Google's cap is 50,000) and reads ~45k rows via the
 * primary key, instead of `ORDER BY slug LIMIT … OFFSET …`, whose deep pages read
 * millions of rows each.
 *
 * Slugs are de-duplicated within a page. Since rows are stored in clue order, a slug
 * is rarely split across ranges; ~1.4% of URLs appear in two files, which search
 * engines ignore.
 */
import { SITEMAP_ID_RANGE } from '../../lib/sitemap';

export const GET: APIRoute = ({ params, request }) =>
  withEdgeCache(request, 86400, async () => {
    const db = (env as unknown as Env).DB;
    const origin = new URL(request.url).origin;

    const pageNum = parseInt(params.page ?? '', 10);
    if (!Number.isFinite(pageNum) || pageNum < 1) {
      return new Response('Invalid sitemap page', { status: 400 });
    }

    const firstId = (pageNum - 1) * SITEMAP_ID_RANGE + 1;
    const lastId = pageNum * SITEMAP_ID_RANGE;

    const { results } = await db
      .prepare('SELECT slug FROM clues WHERE id BETWEEN ?1 AND ?2')
      .bind(firstId, lastId)
      .all<{ slug: string }>();

    if (!results || results.length === 0) {
      return new Response('Sitemap page not found', { status: 404 });
    }

    const slugs = [...new Set(results.map((r) => r.slug))];
    const urls = slugs.map((slug) => `  <url><loc>${origin}/clue/${slug}</loc></url>`).join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`;

    return new Response(xml, { headers: { 'Content-Type': 'application/xml' } });
  });
