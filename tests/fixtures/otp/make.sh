#!/bin/sh
# /otp 기준: oathtool(oath-toolkit, Debian) 과 pyotp 가 cases.json(gen.mjs) 의 비밀키·시각으로 낸 코드, pyotp 가 읽은 otpauth 주소 → ref.json
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
docker run --rm -v "$HERE":/fx:ro -v "$OUT":/out python:3.13-slim sh -c '
  apt-get update -qq >/dev/null && apt-get install -y -qq oathtool >/dev/null 2>&1
  pip install -q --disable-pip-version-check --root-user-action=ignore pyotp==2.9.0 >/dev/null
  python /fx/ref.py /fx/cases.json > /out/ref.json
  { oathtool --version | head -1; python -c "import importlib.metadata as m; print(\"pyotp\", m.version(\"pyotp\"))"; } > /out/versions.txt'
