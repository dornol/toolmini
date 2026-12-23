#!/bin/sh
# 홈 화면 파일 넣기 → 추천 → 도구 화면을 Chromium·Firefox·WebKit 에서 (browser.mjs, 사례는 cases.mjs) → <출력 폴더>/browser-<브라우저>.json
# 판정은 check.mjs 의 checkBrowsers (tests/unit/filedetect.test.mjs, Docker 시험 filedrop)
# 사용: sh make-browser.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
(cd "$ROOT" && npx vite build >/dev/null 2>&1)
(cd "$ROOT" && node_modules/.bin/jiti "$HERE/cases.mjs" "$T/cases")
cp "$HERE/browser.mjs" "$T/"
docker run --rm --ipc=host -v "$T":/w -v "$ROOT/build":/site:ro -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 >/dev/null 2>&1
  for b in chromium firefox webkit; do node browser.mjs /site /w/cases /out $b || echo "$b failed"; done
  chown '"$(id -u):$(id -g)"' /out/browser-*.json 2>/dev/null || true'
