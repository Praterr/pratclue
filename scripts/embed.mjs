#!/usr/bin/env node
/**
 * Embed a random sample of clues with Workers AI and upsert them into Vectorize,
 * keyed by the D1 row id. Resumable: ids already upserted are recorded in
 * .embed-state/done.txt and skipped on the next run.
 *
 * Usage:
 *   node scripts/embed.mjs --dry-run              # pick the sample + estimate cost, no Cloudflare calls
 *   node scripts/embed.mjs                        # embed (default 12,000 clues)
 *   node scripts/embed.mjs --limit 20000 --seed 42 --batch 100
 *
 * Reads clues from the LOCAL D1 database (.wrangler/state). Workers AI and Vectorize are
 * reached through wrangler's remote bindings, so you must be logged in (`npx wrangler login`)
 * and the index must exist:
 *   npx wrangler vectorize create pratclue-clues --dimensions=384 --metric=cosine
 *
 * Cost notes (Cloudflare docs, checked 2026-12-16):
 *   - bge-small-en-v1.5: 1841 Neurons per 1M input tokens; free tier = 10,000 Neurons/day.
 *   - Vectorize free tier: 5M stored vector dimensions -> ~13,000 vectors at 384 dims.
 *     The default --limit of 12,000 (4.6M dims) stays inside it.
 */
import { getPlatformProxy } from 'wrangler';
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';

const EMBED_MODEL = '@cf/baai/bge-small-en-v1.5'; // must match src/lib/search.ts
const DIMS = 384;
const FREE_STORED_DIMS = 5_000_000;

const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const LIMIT = parseInt(flag('limit', '12000'), 10);
const SEED = parseInt(flag('seed', '42'), 10);
const BATCH = parseInt(flag('batch', '100'), 10);
const DRY = args.includes('--dry-run');

const STATE = '.embed-state';
const SAMPLE_FILE = `${STATE}/sample-seed${SEED}-n${LIMIT}.json`;
const DONE_FILE = `${STATE}/done.txt`;
mkdirSync(STATE, { recursive: true });

// Seeded PRNG (mulberry32) so the same sample is drawn on every run.
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function fetchRows(db, ids) {
  const rows = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const { results } = await db
      .prepare(`SELECT id, clue FROM clues WHERE id IN (${chunk.map(() => '?').join(',')})`)
      .bind(...chunk)
      .all();
    rows.push(...results);
  }
  return rows;
}

/** Uniform random sample of existing row ids (no clue-frequency or search-log data exists). */
async function drawSample(db) {
  if (existsSync(SAMPLE_FILE)) return JSON.parse(readFileSync(SAMPLE_FILE, 'utf8'));
  const { max } = await db.prepare('SELECT max(id) AS max FROM clues').first();
  if (!max) throw new Error('Local D1 has no clues. Load data first (scripts/load_batches.ps1 -Mode --local).');
  const rand = mulberry32(SEED);
  const chosen = new Set();
  const rows = [];
  // Draw ids in a fixed order and keep them in draw order (independent of SQL result order),
  // skipping ids that don't exist (gaps), until we have LIMIT rows.
  while (rows.length < LIMIT) {
    const want = [];
    while (want.length < LIMIT - rows.length) {
      const id = 1 + Math.floor(rand() * max);
      if (!chosen.has(id)) { chosen.add(id); want.push(id); }
    }
    const byId = new Map((await fetchRows(db, want)).map((r) => [r.id, r]));
    for (const id of want) if (byId.has(id)) rows.push(byId.get(id));
  }
  rows.sort((a, b) => a.id - b.id);
  writeFileSync(SAMPLE_FILE, JSON.stringify(rows));
  return rows;
}

const { env, dispose } = await getPlatformProxy({ remoteBindings: !DRY });
try {
  const sample = await drawSample(env.DB);
  const done = new Set(
    existsSync(DONE_FILE) ? readFileSync(DONE_FILE, 'utf8').split('\n').filter(Boolean).map(Number) : []
  );
  const todo = sample.filter((r) => !done.has(r.id));

  // Rough token estimate: ~1 token per 4 chars + [CLS]/[SEP].
  const estTokens = todo.reduce((s, r) => s + Math.ceil(r.clue.length / 4) + 2, 0);
  console.log(`sample: ${sample.length} clues (seed ${SEED}); already embedded: ${sample.length - todo.length}; to do: ${todo.length}`);
  console.log(`estimate: ~${estTokens.toLocaleString()} input tokens ≈ ${Math.ceil((estTokens / 1e6) * 1841)} Neurons (free: 10,000/day)`);
  const stored = (done.size + todo.length) * DIMS;
  console.log(`stored dims after run: ${stored.toLocaleString()} (free tier: ${FREE_STORED_DIMS.toLocaleString()})`);
  if (stored > FREE_STORED_DIMS) console.warn('WARNING: this exceeds the Vectorize free tier for stored dimensions.');
  if (DRY) process.exit(0);
  if (!env.AI || !env.VECTORIZE) throw new Error('AI / VECTORIZE bindings missing — check wrangler.toml and `npx wrangler login`.');

  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    let attempt = 0;
    for (;;) {
      try {
        const { data } = await env.AI.run(EMBED_MODEL, { text: batch.map((r) => r.clue) });
        await env.VECTORIZE.upsert(batch.map((r, j) => ({ id: String(r.id), values: data[j] })));
        break;
      } catch (err) {
        if (++attempt > 4) throw err;
        const wait = 2000 * 2 ** attempt;
        console.warn(`batch ${i / BATCH} failed (${err.message}); retrying in ${wait / 1000}s`);
        await new Promise((r) => setTimeout(r, wait));
      }
    }
    appendFileSync(DONE_FILE, batch.map((r) => r.id).join('\n') + '\n');
    console.log(`upserted ${Math.min(i + BATCH, todo.length)}/${todo.length}`);
  }
  console.log('done. Vectorize indexes upserts asynchronously; allow ~1 min before querying.');
} finally {
  await dispose();
}
