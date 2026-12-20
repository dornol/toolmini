#!/bin/sh
# gen.mjs 가 만든 사례를 debian:trixie-slim 의 GNU diff·patch·git 으로 확인한다 (check.sh)
# 사용: sh run.sh <생성 폴더> <출력 폴더>
set -e
GEN=$(cd "$1" && pwd)
OUT=$(cd "$2" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$GEN":/g:ro -v "$OUT":/out -v "$(pwd)":/fx:ro debian:trixie-slim bash /fx/check.sh
