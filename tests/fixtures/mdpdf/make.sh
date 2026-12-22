#!/bin/sh
# Markdown → PDF 를 실제 Chromium 에서: md·그림을 올리고 mermaid 예제(mermaid.ts 의 EXAMPLES)를 모두 그린 뒤
# 「HTML 저장」 결과를 PDF 로 인쇄 → results.json
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]   (사이트를 먼저 빌드한다: npm run build)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
(cd "$ROOT" && npx vite build >/dev/null 2>&1)
cat > "$T/ex.mjs" <<JS
import { EXAMPLES } from '$ROOT/src/lib/mermaid.ts';
import fs from 'node:fs';
fs.writeFileSync('$T/examples.json', JSON.stringify(EXAMPLES));
JS
"$ROOT/node_modules/.bin/jiti" "$T/ex.mjs"
cp "$HERE/run.mjs" "$T/"
docker run --rm --ipc=host -v "$T":/w -v "$ROOT/build":/site:ro -v "$OUT":/out -v toolmini-npm:/root/.npm -e PDF_OUT -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 >/dev/null 2>&1
  PDF_OUT=${PDF_OUT:-} node run.mjs /site /out/results.json
  chown '"$(id -u):$(id -g)"' /out/results.json'
