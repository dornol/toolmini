#!/bin/sh
# /yaml TOML 기준: Python 3.13 tomllib 가 cases.json(gen.mjs) 의 우리가 쓴 TOML·읽은 문서·망가진 문서를 읽은 결과 → ref.json
# 공식 toml-test 1.0 시험 모음은 fetch.sh 가 suite/ 에 받는다 (커밋 고정, commit.txt)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
docker run --rm -v "$HERE":/fx:ro -v "$OUT":/out python:3.13-slim sh -c '
  python /fx/ref.py /fx/cases.json > /out/ref.json
  python -c "import sys; print(\"Python\", sys.version.split()[0], \"tomllib (TOML 1.0)\")" > /out/versions.txt'
