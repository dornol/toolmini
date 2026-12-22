#!/bin/sh
# image-ops.ts(이미지 편집: 자르기·회전·반전·가리기·모자이크·흐림·보정)를 Chromium·Firefox·WebKit 에서 돌려
# 캔버스를 쓰지 않는 기준 계산(ref.mjs)과 비교 → results.json, versions.txt
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
# 타입만 지워 브라우저용 스크립트로 (window.ImageOps)
node -e "
const ts = require('$ROOT/node_modules/typescript');
const src = require('fs').readFileSync('$ROOT/src/lib/image-ops.ts', 'utf8');
const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
require('fs').writeFileSync('$T/ops.js', '(() => { const exports = {}; ' + js + '\nwindow.ImageOps = exports; })();');
"
cp "$HERE/ref.mjs" "$HERE/run.mjs" "$T/"
docker run --rm --ipc=host -v "$T":/w -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 >/dev/null 2>&1
  node run.mjs ops.js /out/results.json'
node -e "
const r = JSON.parse(require('fs').readFileSync('$OUT/results.json', 'utf8'));
require('fs').writeFileSync('$OUT/versions.txt', 'Playwright 1.66.1\n' + Object.entries(r).map(([k, v]) => k + ' ' + v.version).join('\n') + '\n');
"
