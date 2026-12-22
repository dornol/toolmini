#!/bin/sh
# openapi-diff.ts 를 oasdiff 와 맞추는 기준: gen.mjs 의 명세 쌍(OpenAPI 3.0 과 그것을 3.1 로 옮긴 것)을
# oasdiff v1.46.0 changelog 로 비교해 oasdiff-30.json·oasdiff-31.json (쌍 이름 → 변경 목록)과 versions.txt 를 만든다.
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../../.." && pwd)
G=$(mktemp -d)
trap 'rm -rf "$G" 2>/dev/null || :' EXIT
node -e "import('$HERE/gen.mjs').then((m) => { m.writeGen('$G/30'); m.writeGen('$G/31', m.to31); })"
docker run --rm --entrypoint sh -v "$G":/g:ro -v "$OUT":/out tufin/oasdiff:v1.46.0 -c '
for v in 30 31; do
  f=/out/oasdiff-$v.json; first=1
  echo "{" > $f
  for a in /g/$v/*.a.json; do
    n=$(basename "$a" .a.json)
    [ $first = 1 ] || echo "," >> $f
    first=0
    printf "\"%s\": " "$n" >> $f
    oasdiff changelog "$a" "/g/$v/$n.b.json" --format json >> $f
  done
  echo "}" >> $f
done
echo "oasdiff $(oasdiff --version | sed "s/^oasdiff version //") (tufin/oasdiff:v1.46.0)" > /out/versions.txt'
# 보기 좋게 다시 쓴다 (id·level·operation·path 만)
node -e "
const fs = require('fs');
for (const v of ['30', '31']) {
	const f = '$OUT/oasdiff-' + v + '.json';
	const d = JSON.parse(fs.readFileSync(f, 'utf8'));
	const o = {};
	for (const k of Object.keys(d).sort()) o[k] = (d[k] ?? []).map((c) => ({ id: c.id, level: c.level, operation: c.operation, path: c.path })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
	fs.writeFileSync(f, JSON.stringify(o, null, 1) + '\n');
}"
