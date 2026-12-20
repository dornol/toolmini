#!/bin/sh
# /hash 기준: gen.mjs 의 입력을 Python 3.13 hashlib·hmac·zlib, pycryptodome 3.23, blake3 1.0.5, xxhash 3.5, openssl(SM3·Whirlpool)로 해시
# 사용: sh make.sh <입력 폴더(gen.mjs writeGen)> [출력 폴더(기본: 이 폴더)]
set -e
G=$(cd "$1" && pwd)
OUT=$(cd "${2:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$G":/g:ro -v "$(pwd)":/fx:ro -v "$OUT":/out -v toolmini-hashpip:/pip python:3.13-slim sh -c '
[ -d /pip/blake3 ] || pip install -q --root-user-action=ignore --target /pip pycryptodome==3.23.0 blake3==1.0.5 xxhash==3.5.0 >/dev/null 2>&1
python -I /fx/ref.py' > "$OUT/versions.txt"
cat "$OUT/versions.txt"
