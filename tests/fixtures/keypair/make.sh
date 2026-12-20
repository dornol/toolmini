#!/bin/sh
# keys.ts 기준: ssh-keygen(OpenSSH, debian:trixie-slim)이 만든 시험용 키(RSA 2048·3072·4096, ECDSA P-256·384·521, Ed25519)와
# 그 JWK(Python cryptography)·RFC 7638 지문(jwcrypto)·SHA256 지문을 <이름>.json 으로. 시험 전용 키라 저장해도 된다
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/fx:ro -v "$OUT":/out debian:trixie-slim sh -c '
  apt-get update -qq >/dev/null && apt-get install -y -qq openssh-client python3-cryptography python3-jwcrypto >/dev/null 2>&1
  mkdir /w && cd /w
  ssh-keygen -q -t rsa -b 2048 -N "" -C "rsa2048@toolmini.test" -f rsa2048
  ssh-keygen -q -t rsa -b 3072 -N "" -C "" -f rsa3072
  ssh-keygen -q -t rsa -b 4096 -N "" -C "키 주석" -f rsa4096
  ssh-keygen -q -t ecdsa -b 256 -N "" -C "p256@toolmini.test" -f ecdsa256
  ssh-keygen -q -t ecdsa -b 384 -N "" -C "p384" -f ecdsa384
  ssh-keygen -q -t ecdsa -b 521 -N "" -C "p521@toolmini.test" -f ecdsa521
  ssh-keygen -q -t ed25519 -N "" -C "ed25519@toolmini.test" -f ed25519
  ssh-keygen -q -t ed25519 -N "" -C "" -f ed25519-nocomment
  python3 /fx/ref.py rsa2048 rsa3072 rsa4096 ecdsa256 ecdsa384 ecdsa521 ed25519 ed25519-nocomment
  ssh -V 2>&1; python3 -c "import cryptography, jwcrypto; print(\"cryptography\", cryptography.__version__)"; dpkg-query -W python3-jwcrypto' > "$OUT/versions.txt"
cat "$OUT/versions.txt"
