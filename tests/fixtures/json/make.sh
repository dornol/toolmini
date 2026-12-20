#!/bin/sh
# json.ts 기준: JSONTestSuite(y_) 를 Python json 이 읽은 결과(중복 키·숫자 원문 보존 정규형)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/fx:ro -v "$OUT":/out python:3.13-slim python /fx/ref.py > "$OUT/versions.txt"
cat "$OUT/versions.txt"
