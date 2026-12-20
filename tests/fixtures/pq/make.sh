#!/bin/sh
# pq.ts 기준: OpenSSL 3.5(debian:trixie-slim) 가 정해 둔 seed 로 만든 ML-KEM·ML-DSA·SLH-DSA 키(개인키는 seed 만 담는 형식)와
# 그 키로 만든 서명(ML-DSA·SLH-DSA, 메시지 msg.txt)·캡슐화(ML-KEM: 암호문·공유 비밀), openssl 이 보고한 크기
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/fx:ro -v "$OUT":/out debian:trixie-slim bash -c '
set -e
apt-get update -qq >/dev/null && apt-get install -y -qq openssl xxd >/dev/null 2>&1
cd /out
seed() { i=0; s=; while [ $i -lt $1 ]; do s="$s$(printf %02x $(( (i * 37 + $2) % 256 )))"; i=$((i+1)); done; echo $s; }
: > keys.tsv
n=0
for a in ML-KEM-512:64 ML-KEM-768:64 ML-KEM-1024:64 ML-DSA-44:32 ML-DSA-65:32 ML-DSA-87:32 \
  SLH-DSA-SHA2-128s:48 SLH-DSA-SHA2-128f:48 SLH-DSA-SHA2-192s:72 SLH-DSA-SHA2-192f:72 SLH-DSA-SHA2-256s:96 SLH-DSA-SHA2-256f:96 \
  SLH-DSA-SHAKE-128s:48 SLH-DSA-SHAKE-128f:48 SLH-DSA-SHAKE-192s:72 SLH-DSA-SHAKE-192f:72 SLH-DSA-SHAKE-256s:96 SLH-DSA-SHAKE-256f:96; do
  alg=${a%:*}; len=${a#*:}; n=$((n+1)); s=$(seed $len $n)
  openssl genpkey -algorithm $alg -pkeyopt hexseed:$s -provparam ml-dsa.output_formats=seed-only -provparam ml-kem.output_formats=seed-only -out $alg.pem
  openssl pkey -in $alg.pem -pubout -out $alg.pub.pem
  case $alg in
    ML-KEM*) openssl pkeyutl -encap -inkey $alg.pub.pem -pubin -secret $alg.ss -out $alg.ct ;;
    *) openssl pkeyutl -sign -rawin -inkey $alg.pem -in /fx/msg.txt -out $alg.sig ;;
  esac
  printf "%s\t%s\n" $alg $s >> keys.tsv
done
openssl version' > "$OUT/versions.txt"
cat "$OUT/versions.txt"
