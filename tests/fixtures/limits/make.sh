#!/bin/sh
# 큰 입력 한도 기준 (오류 문구에 쓴 숫자): libxml2 요소 중첩(기본·XML_PARSE_HUGE), Python tomllib 중첩, jsonschema 재귀 $ref → limits.json
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
docker run --rm -v "$HERE/ref.py":/ref.py:ro python:3.13-slim sh -c '
  pip install -q --disable-pip-version-check --root-user-action=ignore lxml==6.0.2 jsonschema==4.26.0 >/dev/null 2>&1 || { echo "pip install 실패 (네트워크?)" >&2; exit 1; }
  python3 -I /ref.py' > "$OUT/limits.json.tmp"
mv "$OUT/limits.json.tmp" "$OUT/limits.json"
