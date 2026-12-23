#!/bin/sh
# npm nanoid 5 의 customRandom 에 cases.mjs 의 바이트 열을 넣어 만든 ID → ref.json, 버전 → versions.txt
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
cp "$HERE/cases.mjs" "$HERE/ref.mjs" "$T/"
docker run --rm -v "$T":/w -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w node:24-slim sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund nanoid@5.1.6 >/dev/null 2>&1
  node ref.mjs
  chown '"$(id -u):$(id -g)"' /out/ref.json /out/versions.txt'
