#!/bin/sh
# <생성 폴더>/*.mmd 를 mermaid-cli 로 SVG 로 그린다. mermaid 는 이 프로젝트가 쓰는 판(node_modules/mermaid)으로 바꿔 넣는다.
# 결과: <출력>/render.tsv (이름, ok·오류 첫 줄, 그린 SVG 에서 뽑은 엔티티 수·관계선 JSON — svg.mjs)
# 사용: sh render.sh <생성 폴더> <출력 폴더>
set -e
GEN=$(cd "$1" && pwd)
OUT=$(cd "$2" && pwd)
cd "$(dirname "$0")"
VER=$(node -p "require('../../../node_modules/mermaid/package.json').version")
docker run --rm -u root -e HOME=/home/mermaidcli -v "$(pwd)":/fx:ro -v "$GEN":/g:ro -v "$OUT":/out -v toolmini-mermaid-$VER:/home/mermaidcli/mm --entrypoint sh minlag/mermaid-cli:latest -c "
set -e
cd /home/mermaidcli
[ -f mm/node_modules/mermaid/package.json ] || (cd mm && echo {} > package.json && npm i -s --no-audit --no-fund mermaid@$VER >/dev/null 2>&1)
rm -rf node_modules/mermaid && cp -r mm/node_modules/mermaid node_modules/mermaid
for d in mm/node_modules/*; do n=\$(basename \$d); [ -e node_modules/\$n ] || cp -r \$d node_modules/\$n; done
echo '{\"executablePath\":\"/usr/bin/chromium-browser\",\"args\":[\"--no-sandbox\"]}' > /tmp/p.json
: > /out/render.tsv
for f in /g/*.mmd; do
  n=\$(basename \$f .mmd)
  if node node_modules/@mermaid-js/mermaid-cli/src/cli.js -q -p /tmp/p.json -i \$f -o /tmp/\$n.svg > /tmp/err 2>&1; then
    printf '%s\tok\t%s\n' \$n \"\$(node /fx/svg.mjs /tmp/\$n.svg)\" >> /out/render.tsv
  else
    printf '%s\t%s\n' \$n \"\$(grep -m1 -i error /tmp/err)\" >> /out/render.tsv
  fi
done
echo mermaid \$(node -p \"require('./node_modules/mermaid/package.json').version\") > /out/mermaid-version.txt
"
