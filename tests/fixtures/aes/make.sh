#!/bin/sh
# aes.ts 기준 결과를 실제 구현으로 만든다: OpenSSL 1.1.1(ubuntu:20.04)·3.x(debian:trixie-slim) enc, Java 21 Cipher, Python cryptography, CryptoJS 4.2
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)] [cmds.sh: 두 openssl 컨테이너에서 /out/<이름>-cmd 안에서 실행할 명령]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
CMDS=${2:+$(cd "$(dirname "$2")" && pwd)/$(basename "$2")}
cd "$(dirname "$0")"
FX=$(pwd)
W=$(mktemp -d)
[ -n "$CMDS" ] && cp "$CMDS" "$W/cmds.sh"
chmod 755 "$W"
docker run --rm -v "$FX":/fx:ro -v "$W":/w -v "$OUT":/out -v toolmini-cjs:/cjs node:22-slim sh -c 'cd /cjs && [ -d node_modules/crypto-js ] || npm i -s crypto-js@4.2.0 >/dev/null 2>&1; node /fx/prep.mjs cryptojs' > "$W/versions.txt"
chmod -R a+rX "$W"
docker run --rm -v "$FX":/fx:ro -v "$W":/w:ro -v "$OUT":/out eclipse-temurin:21-jdk java /fx/Ref.java /w/raw.tsv /out/ref-java.json >> "$W/versions.txt"
docker run --rm -v "$FX":/fx:ro -v "$W":/w:ro -v "$OUT":/out python:3.13-slim sh -c 'pip install -q --root-user-action=ignore cryptography==51.0.1 >/dev/null 2>&1; python /fx/ref.py /w/raw.tsv /out/ref-python.json' >> "$W/versions.txt"
docker run --rm -v "$FX":/fx:ro -v "$W":/w:ro -v "$OUT":/out ubuntu:20.04 sh -c 'apt-get update -qq >/dev/null && apt-get install -y -qq openssl >/dev/null 2>&1; sh /fx/ossl.sh ref-openssl-1.1' >> "$W/versions.txt"
docker run --rm -v "$FX":/fx:ro -v "$W":/w:ro -v "$OUT":/out debian:trixie-slim sh -c 'apt-get update -qq >/dev/null && apt-get install -y -qq openssl >/dev/null 2>&1; sh /fx/ossl.sh ref-openssl-3' >> "$W/versions.txt"
cp "$W/versions.txt" "$OUT/versions.txt"
rm -rf "$W"
cat "$OUT/versions.txt"
