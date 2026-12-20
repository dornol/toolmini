#!/bin/sh
# color.ts 기준: colorjs.io 0.5.2 (node:22-slim). Chrome 비교는 단위 시험이 이 컴퓨터의 Chrome 으로 바로 한다
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/fx:ro -v "$OUT":/out -v toolmini-colorjs:/c node:22-slim sh -c 'cd /c && [ -d node_modules/colorjs.io ] || npm i -s colorjs.io@0.5.2 >/dev/null 2>&1; node /fx/ref.mjs' > "$OUT/versions.txt"
cat "$OUT/versions.txt"
