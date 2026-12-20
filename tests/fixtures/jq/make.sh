#!/bin/sh
# 화면이 보여 주는 jq 명령(cliCommand)을 실제 jq 1.7.1(debian:trixie-slim)·1.8.x(alpine:3.22) 에서 bash·zsh·dash 로 그대로 실행한다
# 사용: sh make.sh <출력 폴더> [cmds 폴더(기본: 이 폴더) — cmds.tsv 와 in/*.json 이 있는 곳]
set -e
OUT=$(cd "$1" && pwd)
SRC=$(cd "${2:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
FX=$(pwd)
W=$(mktemp -d)
cp -R "$SRC/cmds.tsv" "$SRC/in" "$W/"
chmod -R a+rX "$W"
docker run --rm -v "$FX":/fx:ro -v "$W":/w:ro -v "$OUT":/out debian:trixie-slim sh -c 'apt-get update -qq >/dev/null && apt-get install -y -qq jq zsh >/dev/null 2>&1; sh /fx/run.sh jq-1.7 bash zsh dash' > "$W/versions.txt"
docker run --rm -v "$FX":/fx:ro -v "$W":/w:ro -v "$OUT":/out alpine:3.22 sh -c 'apk add -q jq bash zsh dash >/dev/null; sh /fx/run.sh jq-1.8 bash zsh dash' >> "$W/versions.txt"
docker run --rm -v "$FX":/fx:ro -v "$OUT":/out node:22-slim node /fx/collect.mjs
cp "$W/versions.txt" "$OUT/versions.txt"
rm -rf "$W"
cat "$OUT/versions.txt"
