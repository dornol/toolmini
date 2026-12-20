#!/bin/sh
# 타임스탬프 기준: cases.json 을 Java 21 java.time(Ref.java)·Python datetime·zoneinfo(ref.py)로
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/fx:ro -v "$OUT":/out eclipse-temurin:21-jdk java /fx/Ref.java > "$OUT/versions.txt"
docker run --rm -v "$(pwd)":/fx:ro -v "$OUT":/out python:3.13-slim sh -c 'pip install -q --root-user-action=ignore tzdata >/dev/null 2>&1; python -I /fx/ref.py' >> "$OUT/versions.txt"
cat "$OUT/versions.txt"
