#!/bin/sh
# /json 스키마 탭 기준: Python jsonschema 4.25 가 cases.json(gen.mjs) 의 스키마를 받아들이는지, 검사 결과가 같은지 → ref.json
# 공식 JSON-Schema-Test-Suite 는 fetch.sh 가 suite/ 에 받는다 (커밋 고정, commit.txt)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
docker run --rm -v "$HERE":/fx:ro -v "$OUT":/out python:3.13-slim sh -c '
  pip install -q --disable-pip-version-check --root-user-action=ignore jsonschema==4.25.1 >/dev/null
  python /fx/ref.py /fx/cases.json > /out/ref.json
  python -c "import sys, jsonschema, importlib.metadata as m; print(\"Python\", sys.version.split()[0], \"jsonschema\", m.version(\"jsonschema\"))" > /out/versions.txt'
