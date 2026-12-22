#!/bin/sh
# 여러 장 변환(image-convert.ts)을 Chromium·Firefox·WebKit 에서 돌리고 결과 파일을 Pillow 로 열어 본다 → results.json
# (투명 → JPG 배경, 알파 유지, 품질에 따른 크기·화질, EXIF 회전, 16비트·CMYK·GIF·BMP·ICO 읽기, 줄일 때 계단, 크기 없는 SVG)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
mkdir -p "$T/in" "$T/out"
node -e "
const ts = require('$ROOT/node_modules/typescript');
const src = require('fs').readFileSync('$ROOT/src/lib/image-convert.ts', 'utf8');
const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
require('fs').writeFileSync('$T/conv.js', '(() => { const exports = {}; ' + js + '\nwindow.ImageConvert = exports; })();');
"
cp "$HERE/inputs.py" "$HERE/analyze.py" "$HERE/run.mjs" "$HERE/cases.json" "$T/"
docker run --rm -v "$T":/w -v toolmini-hashpip:/root/.cache/pip python:3.13-slim sh -c 'pip install -q pillow==13.0.0 2>/dev/null; python3 -I /w/inputs.py /w/in'
docker run --rm --ipc=host -v "$T":/w -v toolmini-npm:/root/.npm -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 >/dev/null 2>&1
  node run.mjs conv.js in out'
docker run --rm -v "$T":/w -v toolmini-hashpip:/root/.cache/pip python:3.13-slim sh -c 'pip install -q pillow==13.0.0 2>/dev/null; python3 -I /w/analyze.py /w/in /w/out; python3 -c "import PIL; print(\"Pillow\", PIL.__version__)" > /w/out/pillow.txt'
cp "$T/out/results.json" "$OUT/"
{ cat "$T/out/pillow.txt"; echo "Playwright 1.66.1"; } > "$OUT/versions.txt"
