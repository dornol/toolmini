#!/bin/sh
# time.ts 기준: Python 3.14 zoneinfo(tzdata 패키지)·Java 21 ZonedDateTime. cases.json 이 없으면 Python 이 실제 전환 시각을 찾아 만든다
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
FX=$(pwd)
docker run --rm -v "$FX":/fx:ro -v "$OUT":/out python:3.14-slim sh -c 'pip install -q --root-user-action=ignore tzdata==2025.3 >/dev/null 2>&1; python /fx/ref.py' > "$OUT/versions.txt"
C=/fx/cases.json; [ -f cases.json ] || C=/out/cases.json
docker run --rm -v "$FX":/fx:ro -v "$OUT":/out eclipse-temurin:21-jdk java /fx/Ref.java $C /out/ref-java.json >> "$OUT/versions.txt"
cat "$OUT/versions.txt"
