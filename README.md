# Pratclue

**Live: https://pratclue.npc7036.workers.dev**

A crossword clue search engine over **3,919,169 clue–answer pairs** (the xd crossword corpus,
deduplicated from ~8M rows). Built with Astro on Cloudflare Workers, D1 (SQLite + FTS5), Workers AI
and Vectorize.

You can search by keyword or by meaning. Keyword search runs FTS5/BM25, meaning search uses embeddings
in Vectorize, and hybrid mode merges both with Reciprocal Rank Fusion. Results can be filtered by answer
length or by a letter pattern such as `P?R?S`.

## Features

- **Three search modes**, switchable on the page and via `?mode=`:
  - `keyword` (default): SQLite FTS5 with BM25 ranking over all 3.9M clues.
  - `semantic`: the query is embedded with Workers AI `@cf/baai/bge-small-en-v1.5` (384-d) and
    matched by cosine similarity in a Vectorize index. This finds clues with different wording.
  - `hybrid`: keyword top-50 and vector top-50 run in parallel and are merged with
    **Reciprocal Rank Fusion** (k = 60).
- **Answer filters**: letter count, or a pattern with `?` for unknown letters (`P?R?S`). They work in
  all three modes.
- **Letter-box answers** in search results and on clue pages. Boxes shrink so long answers stay on
  one line on phones, and letters fixed by your pattern are shaded.
- **A page per clue** (`/clue/[slug]`) listing each answer once, most-used first, with the number of
  puzzles and the year range. Missing clues return a real 404, every page has a canonical URL, and
  pages send cache headers.
- **Sitemaps** split by row-id range: 88 files listing 3.0M clue URLs.

## Retrieval results

Hybrid retrieval raised Recall@10 from **0.63 → 0.84** over BM25. On paraphrased clues it went from
**0.00 → 0.53**.

| Mode | Recall@10 | MRR@10 | Median latency (production) |
|---|---|---|---|
| keyword (BM25) | 0.627 | 0.563 | 164 ms |
| semantic | 0.804 | 0.778 | 546 ms |
| **hybrid (RRF)** | **0.843** | 0.764 | 533 ms |

By query type (17 queries each):

| Queries | keyword | semantic | hybrid |
|---|---|---|---|
| exact clue | 1.000 | 1.000 | 1.000 |
| **paraphrased clue** | **0.000** | 0.412 | **0.529** |
| partial clue | 0.882 | 1.000 | 1.000 |

*Recall@10 per type.*

**How it was measured**

- **Query set:** `eval/queries.json` holds 51 queries: 17 exact clues, 17 hand-written paraphrases
  (same meaning, different words) and 17 partial clues. The source clues were drawn mechanically from
  the embedded sample with a seeded shuffle and a fixed filter, with no hand-picking. The paraphrases
  were written before any search was run, and nothing was tuned on this set.
- **Hit rule:** a query counts as a hit at rank *r* if the *r*-th result row has the expected answer.
  MRR@10 averages 1/*r*, scoring 0 for misses.
- **Where:** accuracy is identical on local dev and production. Latency is the median wall-clock time
  measured from a laptop in India against the deployed Worker, so it includes network time.
- **Reproduce:** `npm run eval -- --verbose` (add `--base <url>` to test a deployment).

**Caveats**

- Semantic search covers a **12,000-clue seeded random sample**, sized to the Vectorize free tier,
  while keyword search covers all 3.9M clues. Searching a smaller pool helps semantic score
  perfectly on exact and partial clues.
- Fusion improved recall but slightly lowered MRR compared with semantic alone (0.764 vs 0.778).
- Paraphrase recall is still modest, partly because the matching clue often isn't in the 12k sample.

## Architecture

```
browser ──► Astro SSR on Cloudflare Workers
              │
              ├─ /api/search?q=&mode=&len=&pattern=
              │     keyword  ─► D1: clues_fts MATCH … ORDER BY rank (BM25)
              │     semantic ─► Workers AI embed ─► Vectorize topK ─► D1 rows by id
              │     hybrid   ─► both in parallel ─► RRF (k=60)
              │
              ├─ /clue/[slug]           ─► D1 by slug, answers grouped in the page
              └─ /sitemap.xml, /sitemap/[n].xml ─► D1 by id range
```

- `clues` table with an FTS5 external-content index (`clues_fts`) kept in sync by triggers
  (`db/schema.sql`).
- Vector ids are D1 `clues.id`, so results are joined back to the rows by primary key.
- The answer filter in keyword mode uses `+c.answer_length` on purpose. With the length index,
  SQLite scanned about 870k rows; without it, the query walks FTS matches in rank order and stops
  early, at a few hundred rows read.

## API

```
GET /api/search?q=<clue>&mode=keyword|semantic|hybrid&limit=1..50&len=<n>&pattern=<P?R?S>
```

The response is `{ mode, filter, results: [{ id, clue, slug, answer, answer_length, source, puzzle_date }] }`.
An unknown `mode` falls back to `keyword`, and a pattern overrides `len`.

## Run it locally

```bash
npm install
npx wrangler login                     # needed: Workers AI + Vectorize have no local emulation

# Local D1 with sample data (fast)
npx wrangler d1 execute pratclue-db --local --file=./db/schema.sql
npx wrangler d1 execute pratclue-db --local --file=./db/seed.sql

npm run dev                            # http://localhost:4321
```

To load the **full dataset locally**, use 157 gzipped batches in `db/xd_batches/`, ~75 MB. This takes
about an hour because the FTS index is updated on every insert:

```bash
npx wrangler d1 execute pratclue-db --local --file=./db/schema.sql
./scripts/load_batches.sh --local      # or: ./scripts/load_batches.ps1 -Mode --local
```

To regenerate the batches from the raw xd corpus, use `scripts/import_xd_corpus.py`. It takes a TSV
with columns `clue, answer, pubid, year`.

## Semantic index (one-time setup)

```bash
npx wrangler vectorize create pratclue-clues --dimensions=384 --metric=cosine
npm run embed:dry     # draw the sample, estimate tokens / Neurons / stored dims; no Cloudflare calls
npm run embed         # embed + upsert; resumable, skips ids already done (.embed-state/, gitignored)
```

The default of 12,000 clues × 384 dims is about 4.6M stored dimensions, under the Vectorize free tier
of 5M. Embedding it took about 170 Workers AI Neurons; the free tier allows 10,000 a day. Use
`--limit N` for more, but past ~13k you need Workers Paid.

## Deploy

```bash
npm run build
npx wrangler deploy
```

To use a custom domain, add it under Worker settings → Domains & Routes in the Cloudflare dashboard.
The Workers Cache API used for sitemaps (`src/lib/edgeCache.ts`) only takes effect on a custom
domain; it does nothing on `*.workers.dev`.

### Free-tier note: D1 reads

The D1 free tier allows **5M rows read per day** (reset at midnight UTC), and one full scan of this
table reads 3.9M. Avoid `COUNT(*)` and other aggregates against `--remote`. Spot-check live data with
primary-key lookups (`WHERE id IN (…)`), and run aggregates on a local copy.

## Project structure

```
db/schema.sql                    table + FTS5 index + sync triggers
db/seed.sql                      sample data for local testing
db/xd_batches/                   full dataset, 157 gzipped SQL batches
src/lib/clues.ts                 keyword search, answer filter, clue lookup
src/lib/search.ts                semantic + hybrid search, RRF fusion
src/lib/edgeCache.ts             Workers Cache API helper
src/lib/sitemap.ts               sitemap page size
src/pages/index.astro            search page: mode toggle, filters, letter-box results
src/pages/api/search.ts          JSON search API
src/pages/clue/[slug].astro      per-clue page, answers grouped
src/pages/sitemap.xml.ts         sitemap index
src/pages/sitemap/[page].xml.ts  child sitemaps by id range
src/layouts/Layout.astro         shared layout + CSS
scripts/embed.mjs                resumable embedding pipeline
scripts/eval.mjs                 Recall@10 / MRR@10 eval
eval/queries.json                51-query eval set
wrangler.toml                    Worker config: D1, Workers AI, Vectorize bindings
```
