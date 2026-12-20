#!/bin/sh
# /mojibake 기준: gen.mjs 의 문장을 Python 3.13 코덱(ref.py)과 Java 21 String(bytes, charset)(Ref.java)으로 깨뜨린다
# 사용: sh make.sh <lines.json 이 든 폴더> [출력 폴더(기본: 이 폴더)]
set -e
G=$(cd "$1" && pwd)
OUT=$(cd "${2:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$G":/g:ro -v "$(pwd)":/fx:ro -v "$OUT":/out python:3.13-slim python -I /fx/ref.py > "$OUT/versions.txt"
docker run --rm -v "$G":/g:ro -v "$(pwd)":/fx:ro -v "$OUT":/out eclipse-temurin:21-jdk java /fx/Ref.java >> "$OUT/versions.txt"
cat "$OUT/versions.txt"
