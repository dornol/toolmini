#!/bin/sh
# /text 목록 탭 기준: gen.mjs 의 목록을 Debian trixie 의 GNU coreutils(LC_ALL=C)로 sort·sort -f·-r·-V·-n·uniq -c·comm → ref.json
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]. 목록 파일은 node 로 쓴다 (ROOT 의 node_modules/.bin/jiti 필요)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
(cd "$ROOT" && node_modules/.bin/jiti -e "
const { LISTS } = await import('$HERE/gen.mjs');
const fs = await import('node:fs');
for (const [k, xs] of Object.entries(LISTS)) fs.writeFileSync('$T/' + k + '.txt', xs.map((x) => x + '\n').join(''));
") 2>/dev/null || (cd "$ROOT" && node --input-type=module -e "
import { LISTS } from '$HERE/gen.mjs';
import fs from 'node:fs';
for (const [k, xs] of Object.entries(LISTS)) fs.writeFileSync('$T/' + k + '.txt', xs.map((x) => x + '\n').join(''));
")
docker run --rm -v "$T":/t -e LC_ALL=C debian:trixie-slim sh -c '
  cd /t
  for k in words versions numbers ids idsB; do
    sort $k.txt > $k.text; sort -f $k.txt > $k.textF; sort -r $k.txt > $k.textR
    sort -V $k.txt > $k.natural; sort -n $k.txt > $k.number; sort -rn $k.txt > $k.numberR
    sort $k.txt | uniq -c | sort -k1,1nr -s > $k.counts
  done
  sort -u ids.txt > A; sort -u idsB.txt > B
  comm -12 A B > sets.both; comm -23 A B > sets.onlyA; comm -13 A B > sets.onlyB; sort -u A B > sets.union
  { comm -23 A B; comm -13 A B; } > sets.xor
  sort --version | head -1 > version'
python3 - "$T" "$OUT/ref.json" "$OUT/versions.txt" <<'PY'
import json, os, sys
t = sys.argv[1]
r = {}
lines = lambda f: open(os.path.join(t, f), encoding="utf-8", newline="\n").read().split("\n")[:-1]
for k in ("words", "versions", "numbers", "ids", "idsB"):
    r[k] = {m: lines(k + "." + m) for m in ("text", "textF", "textR", "natural", "number", "numberR")}
    r[k]["counts"] = [[int(l.lstrip().split(" ", 1)[0]), l.lstrip().split(" ", 1)[1] if " " in l.lstrip() else ""] for l in lines(k + ".counts")]
r["sets"] = {m: lines("sets." + m) for m in ("both", "onlyA", "onlyB", "union", "xor")}
json.dump(r, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
open(sys.argv[3], "w").write(open(os.path.join(t, "version")).read())
PY
