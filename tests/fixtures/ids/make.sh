#!/bin/sh
# ids.ts 기준: Python 3.14 uuid·python-ulid 로 만든·해석한 ID, Java 21 UUID 의 해석, npm ulid(참조 구현) 의 decodeTime
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)] [우리가 만든 ID 파일(한 줄에 하나) — 있으면 그것도 해석]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
FX=$(pwd)
W=$(mktemp -d); chmod 755 "$W"
[ -n "$2" ] && cp "$2" "$W/ours.txt" && chmod 644 "$W/ours.txt"
OURS=${2:+/w/ours.txt}
docker run --rm -v "$FX":/fx:ro -v "$W":/w:ro -v "$OUT":/out python:3.14-slim sh -c "pip install -q --root-user-action=ignore python-ulid==3.1.0 typing_extensions >/dev/null 2>&1; python /fx/ref.py $OURS" > "$W/versions.txt"
docker run --rm -v "$FX":/fx:ro -v "$OUT":/out eclipse-temurin:21-jdk java /fx/Ref.java >> "$W/versions.txt"
docker run --rm -v "$FX":/fx:ro -v "$W":/w:ro -v "$OUT":/out -v toolmini-ulid:/u node:22-slim sh -c 'cd /u && [ -d node_modules/ulid ] || npm i -s ulid@3.0.1 >/dev/null 2>&1; node /fx/ulid.mjs' >> "$W/versions.txt"
[ -n "$2" ] || cp "$W/versions.txt" "$OUT/versions.txt"
rm -rf "$W"
