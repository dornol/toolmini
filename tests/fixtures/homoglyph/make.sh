#!/bin/sh
# homoglyph.ts 기준: Unicode 17.0 confusables.txt(TR39)·Scripts.txt 를 받아 Python 으로 한 글자 → ASCII 영문자 대응을 뽑는다
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
W=$(mktemp -d)
curl -fsS https://www.unicode.org/Public/17.0.0/security/confusables.txt -o "$W/confusables.txt"
curl -fsS https://www.unicode.org/Public/17.0.0/ucd/Scripts.txt -o "$W/Scripts.txt"
docker run --rm -v "$(pwd)":/fx:ro -v "$W":/w:ro -v "$OUT":/out python:3.13-slim python -I /fx/ref.py > "$OUT/versions.txt"
rm -rf "$W"
cat "$OUT/versions.txt"
