#!/bin/sh
# /md-to-pdf 의 「DOCX 저장」을 Chromium·Firefox·WebKit 에서 (browser.mjs) → <출력 폴더>/browser-<브라우저>.json
# 사이트를 빌드하고, mermaid 예제(mermaid.ts 의 EXAMPLES)를 문서에 넣는다. 판정은 check.mjs 의 checkBrowsers
# 사용: sh make-browser.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
(cd "$ROOT" && npx vite build >/dev/null 2>&1)
cat > "$T/ex.mjs" <<JS
import { EXAMPLES } from '$ROOT/src/lib/mermaid.ts';
import fs from 'node:fs';
fs.writeFileSync('$T/examples.json', JSON.stringify(EXAMPLES));
JS
"$ROOT/node_modules/.bin/jiti" "$T/ex.mjs"
cp "$HERE/browser.mjs" "$HERE/stub.mjs" "$T/"
docker run --rm --ipc=host -v "$T":/w -v "$ROOT/build":/site:ro -v "$OUT":/out -v toolmini-npm:/root/.npm -e DOCX_OUT -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 fflate@0.8.3 >/dev/null 2>&1
  for b in chromium firefox webkit; do node browser.mjs /site /out $b || echo "$b failed"; done
  chown '"$(id -u):$(id -g)"' /out/browser-*.json /out/*.docx 2>/dev/null || true'
