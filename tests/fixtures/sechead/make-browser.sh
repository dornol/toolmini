#!/bin/sh
# 보안 헤더를 Chromium·Firefox·WebKit 에 실제로 걸어 본다 (browser.mjs, 사례는 cases.mjs) → <출력 폴더>/browser-<브라우저>.json
# 판정은 check.mjs (tests/unit/sechead.test.mjs, Docker 시험 sechead)
# 사용: sh make-browser.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
cp "$HERE/browser.mjs" "$HERE/cases.mjs" "$T/"
docker run --rm --ipc=host -v "$T":/w -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 >/dev/null 2>&1
  for b in chromium firefox webkit; do node browser.mjs /out $b || echo "$b failed"; done
  chown '"$(id -u):$(id -g)"' /out/browser-*.json 2>/dev/null || true'
