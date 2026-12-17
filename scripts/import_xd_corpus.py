#!/usr/bin/env python3
"""
Convert the deduplicated xd-corpus TSV (clue, answer, pubid, year) into
batched SQL INSERT files matching Pratclue's `clues` table schema.

Usage:
    python3 import_xd_corpus.py deduped.tsv output_dir/

Produces output_dir/batch_0001.sql, batch_0002.sql, ... each with a bounded
number of rows (D1 has per-statement / per-request size limits, so batching
avoids failures on a single giant file).
"""
import csv
import os
import re
import sys

BATCH_SIZE = 500          # rows per single INSERT statement (D1 rejects larger ones: SQLITE_TOOBIG)
STATEMENTS_PER_FILE = 50  # INSERT statements per .sql file -> 25,000 rows/file, fewer files to run

# Map xd corpus publication codes to readable source names.
PUB_NAMES = {
    "nyt": "NYT",
    "lat": "LA Times",
    "nw": "New Yorker",
    "up": "Universal",
    "usa": "USA Today",
    "cs": "Crossword Syndicate",
    "wsj": "WSJ",
    "cht": "Chronicle",
    "atc": "Atlantic",
    "bg": "Boston Globe",
    "pi": "Pittsburgh",
    "nys": "NY Sun",
    "wap": "Washington Post",
    "beq": "BEQ",
    "pk": "Puzzle Kit",
    "tny": "The New Yorker",
    "club": "Crossword Club",
    "mj": "Matt Jones",
    "che": "Chronicle Ed",
    "avc": "AV Club",
}


def slugify(clue: str) -> str:
    slug = clue.lower()
    slug = re.sub(r"[^a-z0-9]+", "-", slug)
    slug = slug.strip("-")
    return slug or "clue"


def sql_escape(value: str) -> str:
    return value.replace("'", "''")


def main():
    if len(sys.argv) != 3:
        print(f"Usage: {sys.argv[0]} <deduped.tsv> <output_dir>")
        sys.exit(1)

    src_path, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)

    batch_num = 0
    row_count = 0        # rows in the current INSERT statement
    stmt_count = 0       # statements written to the current file
    total_rows = 0
    out_file = None

    def open_new_file():
        nonlocal batch_num, out_file, stmt_count
        if out_file:
            out_file.close()
        batch_num += 1
        stmt_count = 0
        path = os.path.join(out_dir, f"batch_{batch_num:05d}.sql")
        out_file = open(path, "w", encoding="utf-8")

    def start_new_statement():
        nonlocal row_count
        if row_count > 0:
            out_file.write(";\n")
        row_count = 0
        out_file.write("INSERT INTO clues (clue, slug, answer, answer_length, source, puzzle_date) VALUES\n")

    with open(src_path, newline="", encoding="utf-8") as f:
        reader = csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE)
        open_new_file()
        start_new_statement()
        for row in reader:
            if len(row) != 4:
                continue
            clue, answer, pubid, year = row
            clue = clue.strip()
            answer = answer.strip()
            if not clue or not answer:
                continue

            if row_count >= BATCH_SIZE:
                stmt_count += 1
                if stmt_count >= STATEMENTS_PER_FILE:
                    out_file.write(";\n")
                    open_new_file()
                    row_count = 0
                    out_file.write(
                        "INSERT INTO clues (clue, slug, answer, answer_length, source, puzzle_date) VALUES\n"
                    )
                else:
                    start_new_statement()

            slug = slugify(clue)
            source = PUB_NAMES.get(pubid, pubid.upper() if pubid else None)
            source_sql = f"'{sql_escape(source)}'" if source else "NULL"
            date_sql = f"'{sql_escape(year)}'" if year and year != "0" else "NULL"

            line = (
                f"('{sql_escape(clue)}', '{sql_escape(slug)}', "
                f"'{sql_escape(answer)}', {len(answer)}, {source_sql}, {date_sql})"
            )

            if row_count > 0:
                out_file.write(",\n")
            out_file.write(line)

            row_count += 1
            total_rows += 1

    if out_file:
        out_file.write(";\n")
        out_file.close()

    print(f"Wrote {total_rows} rows across {batch_num} batch files in {out_dir}/")


if __name__ == "__main__":
    main()
