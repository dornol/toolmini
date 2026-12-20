#!/bin/sh
# crypt.ts 기준값: Debian trixie 의 openssl passwd·htpasswd·libxcrypt crypt(3) 와 Python bcrypt·argon2-cffi·passlib·hashlib 로 만든 해시 (ref.json)
# 사용: sh tests/fixtures/crypt/make.sh [출력 폴더]
set -e
cd "$(dirname "$0")"
OUT=$(cd "${1:-.}" && pwd)
printf 'FROM python:3.13-slim-trixie\nRUN apt-get update -qq && apt-get install -y -qq openssl apache2-utils gcc libcrypt-dev >/dev/null && pip install -q --root-user-action=ignore bcrypt==4.3.0 argon2-cffi==25.1.0 passlib==1.7.4 crypt-r\n' | docker build -q -t toolmini-cryptref - >/dev/null
docker run --rm -i -v "$(pwd)/ref.py":/ref.py:ro toolmini-cryptref python -I /ref.py make > "$OUT/ref.json"
