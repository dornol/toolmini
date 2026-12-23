#!/bin/sh
# 웹 자산(SVG 줄이기·data URI·파비콘·메타 읽기)을 Chromium·Firefox·WebKit 에서 (gen.mjs 가 만든 것을 browser.mjs 가) → <출력 폴더>/browser-<브라우저>.json
# 빌드한 사이트의 /web 화면도 (page.mjs) → <출력 폴더>/page-<브라우저>.json
# 판정은 check.mjs (tests/unit/webasset.test.mjs, Docker 시험 webasset)
# 사용: sh make-browser.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
"$ROOT/node_modules/.bin/jiti" "$HERE/gen.mjs" "$T"
(cd "$ROOT" && npx vite build >/dev/null 2>&1)
cp "$HERE/browser.mjs" "$HERE/page.mjs" "$T/"
docker run --rm --ipc=host -v "$T":/w -v "$ROOT/build":/site:ro -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 >/dev/null 2>&1
  for b in chromium firefox webkit; do node browser.mjs inputs.json /out $b || echo "$b failed"; node page.mjs inputs.json /site /out $b || echo "$b page failed"; done
  chown '"$(id -u):$(id -g)"' /out/browser-*.json /out/page-*.json 2>/dev/null || true'
