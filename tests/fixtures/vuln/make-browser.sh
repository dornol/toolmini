#!/bin/sh
# /vuln(취약점 검사)을 Chromium·Firefox·WebKit 에서 (browser.mjs) → <출력 폴더>/browser-<브라우저>.json
# 합성 자료로 답하는 실행(fake)과 실제 OSV·KEV·EPSS·endoflife.date 에 묻는 실행(live: 인터넷 필요). 판정은 check.mjs 의 checkBrowsers
# 사용: sh make-browser.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
(cd "$ROOT" && npx vite build >/dev/null 2>&1)
cp "$HERE/browser.mjs" "$HERE/fake.mjs" "$T/"
docker run --rm --ipc=host -v "$T":/w -v "$ROOT/build":/site:ro -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 fflate@0.8.3 >/dev/null 2>&1
  for b in chromium firefox webkit; do node browser.mjs /site /out $b || echo "$b failed"; done
  chown '"$(id -u):$(id -g)"' /out/browser-*.json 2>/dev/null || true'
