#!/bin/sh
# bytes.ts 기준: Java 21(Double·Float.toString, ByteBuffer, getBytes), Python 3.13(struct, repr(bytes), 우리 b'' 표기 eval)
# 사용: sh make.sh <작업 폴더: cases.json·texts.tsv·ours-python.json> [출력 폴더(기본: 이 폴더)]
set -e
W=$(cd "$1" && pwd)
OUT=$(cd "${2:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/fx:ro -v "$W":/w:ro -v "$OUT":/out eclipse-temurin:21-jdk java /fx/Ref.java > "$OUT/versions.txt"
docker run --rm -v "$(pwd)":/fx:ro -v "$W":/w:ro -v "$OUT":/out python:3.13-slim python -I /fx/ref.py >> "$OUT/versions.txt"
cat "$OUT/versions.txt"
