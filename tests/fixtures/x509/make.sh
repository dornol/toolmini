#!/bin/sh
# x509.ts·rsa.ts 시험 자료: OpenSSL 3.5(Debian trixie)로 서명 방식별 자체 서명 인증서·CSR·체인을 만든다.
#   RSA PKCS#1 v1.5 (SHA-1·256·384·512, 2049비트), RSA-PSS (솔트 20·32·0, SHA-384 + MGF1 SHA-256, rsa-pss 키),
#   ECDSA (P-256·384·521·secp256k1), Ed25519·Ed448, ML-DSA-44·65·87, CSR, 루트(RSA) →PSS 서명→ 중간(P-384) →ECDSA SHA-384→ 말단(Ed25519) 체인
# 이름·키는 모두 시험용 (example.test). 결과: tests/fixtures/x509/<이름>.pem, openssl.txt (버전)
# 사용: sh tests/fixtures/x509/make.sh [출력 폴더]
set -e
cd "$(dirname "$0")"
OUT=$(cd "${1:-.}" && pwd)
printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && apt-get install -y -qq openssl >/dev/null\n' | docker build -q -t toolmini-x509fx - >/dev/null
docker run --rm -v "$OUT":/o toolmini-x509fx sh -ec '
cd /tmp
S="-days 3650 -nodes -subj"
cert() { n=$1; shift; openssl req -x509 "$@" -keyout k.pem -out /o/$n.pem $S "/CN=$n.example.test" 2>/dev/null; }
cert rsa-sha256 -newkey rsa:2048 -sha256
cert rsa-sha1 -newkey rsa:2048 -sha1
cert rsa-sha384 -newkey rsa:3072 -sha384
cert rsa-sha512 -newkey rsa:2049 -sha512
cert pss-salt32 -newkey rsa:2048 -sha256 -sigopt rsa_padding_mode:pss -sigopt rsa_pss_saltlen:32
cert pss-salt20 -newkey rsa:2049 -sha256 -sigopt rsa_padding_mode:pss -sigopt rsa_pss_saltlen:20
cert pss-salt0 -newkey rsa:2048 -sha512 -sigopt rsa_padding_mode:pss -sigopt rsa_pss_saltlen:0
cert pss-mgf256 -newkey rsa:2048 -sha384 -sigopt rsa_padding_mode:pss -sigopt rsa_pss_saltlen:48 -sigopt rsa_mgf1_md:sha256
cert pss-key -newkey rsa-pss -pkeyopt rsa_keygen_bits:2048 -sha256
cert ec-p256 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -sha256
cert ec-p384 -newkey ec -pkeyopt ec_paramgen_curve:P-384 -sha384
cert ec-p521 -newkey ec -pkeyopt ec_paramgen_curve:P-521 -sha512
cert ec-k256 -newkey ec -pkeyopt ec_paramgen_curve:secp256k1 -sha256
cert ed25519 -newkey ed25519
cert ed448 -newkey ed448
for a in 44 65 87; do cert mldsa$a -newkey ML-DSA-$a; done
openssl req -new -newkey rsa:2048 -nodes -keyout k.pem -out /o/csr-pss.pem -subj "/CN=csr.example.test" -sigopt rsa_padding_mode:pss -sigopt rsa_pss_saltlen:32 2>/dev/null
# 체인: 루트 RSA 가 중간 P-384 를 PSS(솔트 = 해시 길이)로, 중간이 말단 Ed25519 를 ECDSA SHA-384 로 서명
openssl req -x509 -newkey rsa:2048 -keyout root.key -out root.pem $S "/CN=Root CA.example.test" -addext basicConstraints=critical,CA:true 2>/dev/null
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-384 -nodes -keyout int.key -out int.csr -subj "/CN=Intermediate.example.test" 2>/dev/null
printf "basicConstraints=critical,CA:true\n" > ca.ext
openssl x509 -req -in int.csr -CA root.pem -CAkey root.key -days 3650 -extfile ca.ext -out int.pem -sha256 -sigopt rsa_padding_mode:pss -sigopt rsa_pss_saltlen:-1 2>/dev/null
openssl req -new -newkey ed25519 -nodes -keyout leaf.key -out leaf.csr -subj "/CN=www.example.test" 2>/dev/null
printf "subjectAltName=DNS:www.example.test\n" > leaf.ext
openssl x509 -req -in leaf.csr -CA int.pem -CAkey int.key -days 365 -extfile leaf.ext -out leaf.pem -sha384 2>/dev/null
cat leaf.pem int.pem root.pem > /o/chain.pem
openssl version > /o/openssl.txt
chown -R $(stat -c %u /o) /o'
ls "$OUT" | wc -l
