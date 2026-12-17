# Pratclue

A crossword clue search engine — Astro + Cloudflare Workers + D1 (SQLite with FTS5 full-text search).

## What's already working

- Full project scaffold (Astro + Cloudflare adapter)
- D1 schema with an FTS5 virtual table for fast clue search (`db/schema.sql`)
- Sample seed data so you can test immediately (`db/seed.sql`)
- Live search homepage (`src/pages/index.astro`) hitting `/api/search`
- SEO-friendly per-clue pages at `/clue/[slug]` (`src/pages/clue/[slug].astro`)
- Simple, minimal CSS (newspaper-ish theme, one accent color) in `src/layouts/Layout.astro`

This has been tested locally end to end: schema + FTS5 triggers, search API, and the
clue page all verified working against the sample data.

## Run it locally (no Cloudflare account needed yet)

```bash
npm install

# Apply the schema + sample data to a LOCAL D1 emulation (just a local SQLite file, no internet needed)
npx wrangler d1 execute pratclue-db --local --file=./db/schema.sql
npx wrangler d1 execute pratclue-db --local --file=./db/seed.sql

# Start the dev server
npm run dev
```

Visit http://localhost:4321 and search "everywhere" — you should see 5 sample answers.

## Buying the domain + deploying (do this part last, as planned)

1. **Buy the domain.** Cloudflare Registrar is cheapest (no markup on renewals),
   ~$9-10/yr for a `.com`. Any registrar works, but Cloudflare keeps DNS + hosting
   + domain all in one dashboard.

2. **Create the real D1 database** (this needs a Cloudflare account, free tier is fine):
   ```bash
   npx wrangler login
   npx wrangler d1 create pratclue-db
   ```
   Copy the `database_id` it prints, and paste it into `wrangler.toml` in place of
   `REPLACE_WITH_YOUR_D1_DATABASE_ID`.

3. **Load the schema and your real dataset** into the remote database:
   ```bash
   npx wrangler d1 execute pratclue-db --remote --file=./db/schema.sql
   npx wrangler d1 execute pratclue-db --remote --file=./db/your-real-data.sql
   ```
   (See "Importing your full dataset" below for how to generate that SQL file
   from the xd corpus.)

4. **Deploy the worker:**
   ```bash
   npm run build
   npx wrangler deploy
   ```

5. **Point your domain at it** — in the Cloudflare dashboard, go to your Worker's
   settings → Triggers → Custom Domains, and add the domain you bought. SSL is
   automatic.

## Importing your full dataset — already done for you

Your ~3.9M clue-answer pairs from the xd corpus are already converted and included
in this project at `db/xd_batches/` (157 gzipped SQL files, ~75MB total). No need
to write your own import script — it's ready to load.

**Test locally first** (recommended — confirms everything works before touching
your real Cloudflare account):
```bash
npx wrangler d1 execute pratclue-db --local --file=./db/schema.sql
./scripts/load_batches.sh --local
```
This was already tested end-to-end while building this project — search works
correctly against the real data (verified with millions of rows loaded).

**Load into your real (remote) D1 database once it's created:**
```bash
npx wrangler d1 execute pratclue-db --remote --file=./db/schema.sql
./scripts/load_batches.sh --remote
```

Note: loading all 157 batches takes a while since each is a separate network
request to Cloudflare. Consider running it with `nohup ./scripts/load_batches.sh --remote > import.log 2>&1 &`
so it keeps going in the background — check `import.log` for progress.

If you ever need to regenerate the batch files from the raw xd corpus (e.g. after
updating the corpus), the source script is at `scripts/import_xd_corpus.py`:
```bash
python3 scripts/import_xd_corpus.py path/to/deduped.tsv db/xd_batches/
```
It expects a TSV with columns `clue, answer, pubid, year` and handles deduplication
separately (see comments in the script) — the version already in this repo was
built from the full xd corpus deduplicated down from ~8M raw rows to ~3.92M unique
clue-answer pairs.

## Project structure

```
db/schema.sql          - table + FTS5 virtual table + sync triggers
db/seed.sql             - sample data for local testing
src/lib/clues.ts        - search + lookup query helpers
src/pages/index.astro   - homepage with live search box
src/pages/api/search.ts - JSON search API (GET /api/search?q=...)
src/pages/clue/[slug].astro - per-clue SEO landing page
src/layouts/Layout.astro    - shared layout + all CSS
wrangler.toml           - Cloudflare Worker config + D1 binding
```

## Semantic + hybrid search

`/api/search?q=...&mode=keyword|semantic|hybrid` (default `keyword`, the original FTS5/BM25 search).

- **semantic**: the query is embedded with Workers AI `@cf/baai/bge-small-en-v1.5` (384-dim) and matched
  against a Vectorize index (`pratclue-clues`, cosine) whose vector ids are D1 `clues.id`.
- **hybrid**: FTS5 top-50 and vector top-50 run in parallel and are merged with Reciprocal Rank Fusion (k=60).
- Only clues embedded by `scripts/embed.mjs` are reachable semantically (default: a seeded random
  sample of 12,000, which stays inside the Vectorize free tier of 5M stored dimensions).

Setup (one time; touches your Cloudflare account):

    npx wrangler login
    npx wrangler vectorize create pratclue-clues --dimensions=384 --metric=cosine

Embed (resumable; progress in `.embed-state/`, which is gitignored):

    npm run embed:dry          # pick sample + print token/Neuron/storage estimate, no Cloudflare calls
    npm run embed              # embed + upsert; safe to re-run, skips already-done ids

Eval (51 frozen queries in `eval/queries.json`: exact / paraphrase / partial):

    npm run dev                # in another terminal
    npm run eval -- --verbose

Note: Workers AI and Vectorize have no local emulation, so `npm run dev` connects to the real
services and needs `wrangler login`. Embeddings are built from the local D1 copy; before deploying,
check that remote row ids match (e.g. `npx wrangler d1 execute pratclue-db --remote --command "SELECT id, clue FROM clues WHERE id IN (1, 2000000, 3919169)"`).
