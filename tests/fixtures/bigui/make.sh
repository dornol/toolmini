#!/bin/sh
# 큰 입력을 실제 Chromium 에서: /diff·/json(포맷·JSON Schema)·/csv·/xml·/yaml(TOML) 에 큰 글을 넣어 10초 안에 결과가 나오는지, 페이지 오류가 없는지 → results.json
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]   (사이트를 먼저 빌드한다)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
(cd "$ROOT" && npx vite build >/dev/null 2>&1)
cp "$HERE/run.mjs" "$T/"
docker run --rm --ipc=host -v "$T":/w -v "$ROOT/build":/site:ro -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 >/dev/null 2>&1
  node run.mjs /site /out/results.json
  chown '"$(id -u):$(id -g)"' /out/results.json'
