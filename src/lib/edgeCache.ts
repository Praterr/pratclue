/**
 * Serve a GET response from Cloudflare's edge cache (Workers Cache API), building and
 * storing it on a miss. Used for expensive, rarely-changing responses such as sitemaps,
 * so crawlers don't trigger D1 reads on every fetch.
 *
 * Note: the Cache API is a no-op on *.workers.dev subdomains; it takes effect once the
 * Worker is served from a custom domain. Cache-Control headers still apply everywhere.
 */
export async function withEdgeCache(
  request: Request,
  maxAgeSeconds: number,
  build: () => Promise<Response>
): Promise<Response> {
  const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const cacheControl = `public, max-age=${maxAgeSeconds}`;

  if (!cache || request.method !== 'GET') {
    const res = await build();
    if (res.ok) res.headers.set('Cache-Control', cacheControl);
    return res;
  }

  const key = new Request(request.url, { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return hit;

  const res = await build();
  if (res.ok) {
    res.headers.set('Cache-Control', cacheControl);
    await cache.put(key, res.clone());
  }
  return res;
}
