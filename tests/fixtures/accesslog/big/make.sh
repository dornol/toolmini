#!/bin/sh
# 큰 합성 nginx 로그(gen.py, 50만 줄·사흘·이틀 넘게 매초 오는 모니터링 IP)를 accesslog.ts·Python(ref.py)·GoAccess 1.9 로 각각 세어 맞춘다
# → summary.json (로그와 중간 결과는 크기 때문에 남기지 않음. 같은 씨드라 다시 만들면 같다)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
cp "$HERE/gen.py" "$HERE/ref.py" "$T/"
docker run --rm -v "$T":/w python:3.13-slim sh -c 'python3 -I /w/gen.py /w/big.log && python3 -I /w/ref.py /w/big.log /w/ref.json'
node "$ROOT/node_modules/.bin/jiti" "$HERE/ours.mjs" "$T/big.log" "$T/ours.json"
docker run --rm -v "$T":/w alpine:3.22 sh -c 'apk add -q goaccess >/dev/null 2>&1
  goaccess /w/big.log --log-format="%h %^[%d:%t %^] \"%r\" %s %b \"%R\" \"%u\" %T %^" --date-format=%d/%b/%Y --time-format=%T --no-global-config --ignore-panel=GEO_LOCATION -o /w/goaccess.json >/dev/null 2>&1
  goaccess --version | head -1 > /w/goaccess-version.txt'
node "$HERE/compare.mjs" "$T"
cp "$T/summary.json" "$OUT/"
cp "$T/goaccess-version.txt" "$OUT/versions.txt"
