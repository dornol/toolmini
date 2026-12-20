#!/bin/sh
# ip.ts 기준값: cases.json 을 Python 3.13·3.14 ipaddress 로 계산한 결과 (ref-3.13.json, ref-3.14.json)
# 사용: sh tests/fixtures/ip/make.sh [출력 폴더]
set -e
cd "$(dirname "$0")"
OUT=$(cd "${1:-.}" && pwd)
for v in 3.13 3.14; do
  docker run --rm -v "$(pwd)":/s:ro python:$v-slim python -I /s/ref.py /s/cases.json > "$OUT/ref-$v.json"
done
