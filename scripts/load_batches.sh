#!/usr/bin/env bash
# Loads every batch_*.sql.gz file (the full xd-corpus dataset, ~3.9M rows)
# into your D1 database, in order.
#
# Run this AFTER you've created the real D1 database and updated
# database_id in wrangler.toml (see README.md).
#
# Usage:
#   ./scripts/load_batches.sh --local   (test against local D1 emulation first)
#   ./scripts/load_batches.sh --remote  (load into your real Cloudflare D1)

set -e

MODE="${1:---local}"
BATCH_DIR="$(cd "$(dirname "$0")/../db/xd_batches" && pwd)"
TMP_FILE="$(mktemp /tmp/pratclue_batch_XXXX.sql)"

if [ ! -d "$BATCH_DIR" ]; then
  echo "No batch files found at $BATCH_DIR"
  exit 1
fi

count=$(ls "$BATCH_DIR"/batch_*.sql.gz 2>/dev/null | wc -l)
echo "Found $count batch files. Loading with mode $MODE ..."

i=0
for f in "$BATCH_DIR"/batch_*.sql.gz; do
  i=$((i + 1))
  echo "[$i/$count] $f"
  gunzip -c "$f" > "$TMP_FILE"
  npx wrangler d1 execute pratclue-db "$MODE" --file="$TMP_FILE"
done

rm -f "$TMP_FILE"
echo "Done. Loaded $count batch files (~3.9M clue-answer pairs)."
