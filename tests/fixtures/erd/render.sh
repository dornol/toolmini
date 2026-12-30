#!/bin/sh
# <생성 폴더>/*.mmd 를 mermaid 13 에 들어 있는 명령(mermaid render --format svg)으로 SVG 로 그린다.
# mermaid 는 이 프로젝트가 쓰는 판(node_modules/mermaid)과 같은 판을 컨테이너에 받아 쓴다 (13 은 브라우저 없이 글꼴 표로 크기를 잰다).
# 결과: <출력>/render.tsv (이름, ok·오류 첫 줄, 그린 SVG 에서 뽑은 엔티티 수·관계선 JSON — svg.mjs)
# 사용: sh render.sh <생성 폴더> <출력 폴더>
set -e
GEN=$(cd "$1" && pwd)
OUT=$(cd "$2" && pwd)
cd "$(dirname "$0")"
VER=$(node -p "require('../../../node_modules/mermaid/package.json').version")
docker run --rm -v "$(pwd)/svg.mjs":/fx/svg.mjs:ro -v "$GEN":/g:ro -v "$OUT":/out -v toolmini-mermaid-$VER:/mm node:22-slim sh -c "
set -e
[ -f /mm/node_modules/mermaid/package.json ] || (cd /mm && echo {} > package.json && npm i -s --no-audit --no-fund mermaid@$VER >/dev/null 2>&1)
: > /out/render.tsv
for f in /g/*.mmd; do
  n=\$(basename \$f .mmd)
  if /mm/node_modules/.bin/mermaid render \$f --format svg > /tmp/\$n.svg 2> /tmp/err; then
    printf '%s\tok\t%s\n' \$n \"\$(node /fx/svg.mjs /tmp/\$n.svg)\" >> /out/render.tsv
  else
    printf '%s\t%s\n' \$n \"\$(head -n1 /tmp/err)\" >> /out/render.tsv
  fi
done
echo mermaid \$(node -p \"require('/mm/node_modules/mermaid/package.json').version\") > /out/mermaid-version.txt
chown -R $(id -u):$(id -g) /out
"
