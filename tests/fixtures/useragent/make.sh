#!/bin/sh
# /accesslog User-Agent 요약 기준: Python ua-parser 1.0 (uap-core 정규식) 가 uas.txt 를 읽은 결과 → ref.json
# uas.txt 는 브라우저·봇·HTTP 라이브러리가 보내는 흔한 공개 User-Agent 문자열 (사람이 쓴 로그에서 가져오지 않음)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
docker run --rm -v "$HERE":/fx:ro -v "$OUT":/out python:3.13-slim sh -c '
  pip install -q --disable-pip-version-check --root-user-action=ignore ua-parser==1.0.2 ua-parser-builtins==202610 >/dev/null
  python /fx/ref.py /fx/uas.txt > /out/ref.json
  python -c "import importlib.metadata as m; print(\"ua-parser\", m.version(\"ua-parser\"), \"ua-parser-builtins(uap-core)\", m.version(\"ua-parser-builtins\"))" > /out/versions.txt'
