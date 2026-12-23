#!/bin/sh
# 큰 입력칸(BigText)·이모지 격자 키보드를 Chromium·Firefox·WebKit 에서 (page.mjs) → <출력 폴더>/widgets-<브라우저>.json
# 판정은 tests/unit/widgets.test.mjs (Docker 시험 widgets)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
(cd "$ROOT" && npx vite build >/dev/null 2>&1)
cp "$HERE/page.mjs" "$T/"
docker run --rm --ipc=host -v "$T":/w -v "$ROOT/build":/site:ro -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 >/dev/null 2>&1
  for b in chromium firefox webkit; do node page.mjs /site /out $b || echo "$b failed"; done
  chown '"$(id -u):$(id -g)"' /out/widgets-*.json 2>/dev/null || true'
