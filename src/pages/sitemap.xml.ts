import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { withEdgeCache } from '../lib/edgeCache';
import { SITEMAP_ID_RANGE } from '../lib/sitemap';

// Child sitemaps are split by clues.id range (see sitemap/[page].xml.ts), so the page
// count only needs max(id): a 1-row primary-key lookup instead of the previous
// COUNT(DISTINCT slug), which read all ~3.9M rows on every request.
export const GET: APIRoute = ({ request }) =>
  withEdgeCache(request, 86400, async () => {
    const db = (env as unknown as Env).DB;
    const origin = new URL(request.url).origin;

    const row = await db.prepare('SELECT max(id) AS maxId FROM clues').first<{ maxId: number | null }>();
    const pageCount = Math.max(1, Math.ceil((row?.maxId ?? 0) / SITEMAP_ID_RANGE));

    const entries = Array.from(
      { length: pageCount },
      (_, i) => `  <sitemap><loc>${origin}/sitemap/${i + 1}.xml</loc></sitemap>`
    ).join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</sitemapindex>`;

    return new Response(xml, { headers: { 'Content-Type': 'application/xml' } });
  });
