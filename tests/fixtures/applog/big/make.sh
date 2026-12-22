#!/bin/sh
# 큰 합성 Spring Boot 3 로그(gen.py, 30만 건·이틀·트레이스 5만 개·예외 3가지)를 applog.ts 로 분석해 생성기가 아는 정답과 맞춘다
# → summary.json (로그는 크기 때문에 남기지 않음. 같은 씨드라 다시 만들면 같다)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
cp "$HERE/gen.py" "$T/"
docker run --rm -v "$T":/w python:3.13-slim python3 -I /w/gen.py /w/big.log /w/truth.json
node "$ROOT/node_modules/.bin/jiti" "$HERE/compare.mjs" "$T/big.log" "$T/truth.json" "$T/summary.json"
cp "$T/summary.json" "$OUT/"
