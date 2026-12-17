#!/usr/bin/env node
/**
 * Retrieval eval: Recall@10 and MRR@10 for keyword vs semantic vs hybrid.
 *
 * Usage (with `npm run dev` running):
 *   node scripts/eval.mjs                         # against http://localhost:4321
 *   node scripts/eval.mjs --base https://... --queries eval/queries.json
 *
 * Each query in eval/queries.json has { query, answer, type } where type is
 * exact | paraphrase | partial. A query counts as a hit at rank r if the r-th
 * returned row (1-based, row level, as returned by /api/search) has the expected
 * answer. Recall@10 = share of queries with a hit in the top 10; MRR@10 = mean of
 * 1/r over queries (0 if no hit in the top 10).
 */
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const BASE = flag('base', 'http://localhost:4321');
const QUERIES = flag('queries', 'eval/queries.json');
const K = 10;
const MODES = ['keyword', 'semantic', 'hybrid'];

const norm = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const queries = JSON.parse(readFileSync(QUERIES, 'utf8'));

async function run(mode, q) {
  const t0 = performance.now();
  const res = await fetch(`${BASE}/api/search?q=${encodeURIComponent(q.query)}&mode=${mode}&limit=${K}`);
  const ms = performance.now() - t0;
  if (!res.ok) throw new Error(`${mode} "${q.query}": HTTP ${res.status} ${await res.text()}`);
  const { results } = await res.json();
  const rank = results.slice(0, K).findIndex((r) => norm(r.answer) === norm(q.answer)) + 1; // 0 = miss
  return { rank, ms };
}

const rows = []; // { mode, type, rank, ms }
for (const q of queries) {
  for (const mode of MODES) {
    // sequential requests; latency is wall-clock from this machine (indicative only)
    const { rank, ms } = await run(mode, q);
    rows.push({ mode, type: q.type, rank, ms, query: q.query });
  }
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};
function metrics(subset) {
  const n = subset.length;
  const recall = subset.filter((r) => r.rank > 0).length / n;
  const mrr = subset.reduce((s, r) => s + (r.rank > 0 ? 1 / r.rank : 0), 0) / n;
  return { n, recall, mrr, p50: median(subset.map((r) => r.ms)) };
}

const types = ['all', ...new Set(queries.map((q) => q.type))];
const pad = (s, w) => String(s).padEnd(w);
console.log(`\n${queries.length} queries, K=${K}, base=${BASE}\n`);
console.log(`${pad('subset', 12)}${pad('mode', 10)}${pad('n', 5)}${pad('Recall@10', 11)}${pad('MRR@10', 9)}p50 ms`);
console.log('-'.repeat(54));
for (const t of types) {
  for (const mode of MODES) {
    const m = metrics(rows.filter((r) => r.mode === mode && (t === 'all' || r.type === t)));
    console.log(
      `${pad(t, 12)}${pad(mode, 10)}${pad(m.n, 5)}${pad(m.recall.toFixed(3), 11)}${pad(m.mrr.toFixed(3), 9)}${m.p50.toFixed(0)}`
    );
  }
  console.log('');
}

if (args.includes('--verbose')) {
  for (const q of queries) {
    const r = Object.fromEntries(MODES.map((m) => [m, rows.find((x) => x.mode === m && x.query === q.query).rank || '-']));
    console.log(`${pad(q.type, 11)} kw=${pad(r.keyword, 3)} sem=${pad(r.semantic, 3)} hyb=${pad(r.hybrid, 3)} ${q.query} -> ${q.answer}`);
  }
}
