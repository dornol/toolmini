#!/bin/sh
# text.ts 기준: es-hangul 2.4.0·change-case 5.4.4 (node:22-slim), Python 3.13 unicodedata, Unicode 17 GraphemeBreakTest
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/fx:ro -v "$OUT":/out -v toolmini-texthangul:/c node:22-slim sh -c 'cd /c && [ -d node_modules/es-hangul ] || npm i -s es-hangul@2.4.0 change-case@5.4.4 >/dev/null 2>&1; node /fx/ref.mjs' > "$OUT/versions.txt"
docker run --rm -v "$(pwd)":/fx:ro -v "$OUT":/out python:3.13-slim python -I /fx/ref.py >> "$OUT/versions.txt"
[ -f "$OUT/GraphemeBreakTest.txt" ] || curl -fsS https://www.unicode.org/Public/17.0.0/ucd/auxiliary/GraphemeBreakTest.txt -o "$OUT/GraphemeBreakTest.txt"
head -1 "$OUT/GraphemeBreakTest.txt" | sed 's/^# //' >> "$OUT/versions.txt"
cat "$OUT/versions.txt"
