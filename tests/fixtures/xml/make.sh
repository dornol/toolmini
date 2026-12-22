#!/bin/sh
# /xml 기준: cases.json(우리 정렬·압축·JSON 변환·오류 위치)을 Python 3.13 의 lxml(libxml2)·xmltodict 로 확인 → ref.json, versions.txt
# cases.json 은 node_modules/.bin/jiti gen.mjs > cases.json 으로 만든다
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
docker run --rm -v "$HERE":/fx:ro -v "$OUT":/out -v toolmini-hashpip:/root/.cache/pip python:3.13-slim sh -c "
  pip install -q --root-user-action=ignore lxml==6.0.2 xmltodict==0.14.2 >/dev/null 2>&1
  python /fx/ref.py /fx/cases.json > /out/ref.json
  python -c 'import sys, lxml.etree as e, xmltodict; print(\"Python\", sys.version.split()[0], \"lxml\", e.__version__, \"libxml2\", \".\".join(map(str, e.LIBXML_VERSION)), \"xmltodict\", xmltodict.__version__)' > /out/versions.txt"
