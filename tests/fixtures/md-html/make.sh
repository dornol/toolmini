#!/bin/sh
# /md-to-pdf HTML 저장 기준: cases.json 의 제목을 github-slugger 2.0 으로 → ref-slug.json,
# docs/*.html(gen.mjs 가 만든 내보낸 문서)을 W3C Nu HTML Checker 로 검사 → ref-vnu.json (오류·경고 목록, 비어 있어야 함)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
cp "$HERE/cases.json" "$T/"
docker run --rm -v "$T":/t -v toolmini-npm:/root/.npm -w /t node:24-slim sh -c '
  npm init -y >/dev/null 2>&1; npm pkg set type=module; npm i -s --no-audit --no-fund github-slugger@2.0.0 >/dev/null 2>&1
  node -e "import(\"github-slugger\").then(({ default: S }) => { const s = new S(); const c = JSON.parse(require(\"fs\").readFileSync(\"cases.json\")); console.log(JSON.stringify(c.slugs.map(([h]) => [h, s.slug(h)]), null, 1)); })"' > "$OUT/ref-slug.json"
docker run --rm -v "$HERE/docs":/d:ro --entrypoint sh ghcr.io/validator/validator:latest -c 'java -jar /vnu.jar --format json --also-check-css /d/*.html 2>&1 | sed "s#file:/d/##g"' 2>/dev/null \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s.slice(s.indexOf("{")));console.log(JSON.stringify(j.messages.map(m=>({file:m.url,type:m.type,sub:m.subType,message:m.message})),null,1))})' > "$OUT/ref-vnu.json"
{ echo "github-slugger 2.0.0"; docker run --rm --entrypoint sh ghcr.io/validator/validator:latest -c 'java -jar /vnu.jar --version' 2>/dev/null | sed 's/^/vnu /'; } > "$OUT/versions.txt"
