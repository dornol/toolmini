#!/bin/sh
# /jwt 의 암호 걸린 개인 키(ENCRYPTED PRIVATE KEY) 정답: OpenSSL 3 으로 키 종류 × 암호 방식마다
#   <키>.pem (평문 PKCS#8) 과 <키>-<방식>.pem (같은 키를 그 방식으로 암호화) 를 만든다. 비밀번호는 시험용 test-pass-1
# 앱이 푼 PKCS#8 이 평문과 바이트까지 같아야 한다 (tests/unit/jwt-enc.test.mjs).
# /ssh 키 탭이 풀어서 보여 주는 지문·공개키의 정답은 ssh-keygen 이 평문 키에서 낸 것 (fingerprints.txt, <키>.pub)
# 사용: sh tests/fixtures/jwtkeys/make.sh
set -e
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/out alpine:3.22 sh -c '
  apk add -q openssl openssh-keygen >/dev/null
  cd /out
  openssl version > version.txt
  rm -f fingerprints.txt
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out rsa.pem
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out p256.pem
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-384 -out p384.pem
  openssl genpkey -algorithm ED25519 -out ed25519.pem
  for k in rsa p256 p384 ed25519; do
    openssl pkcs8 -topk8 -in $k.pem -passout pass:test-pass-1 -out $k-default.pem
    openssl pkcs8 -topk8 -in $k.pem -passout pass:test-pass-1 -v2 aes-128-cbc -v2prf hmacWithSHA1 -out $k-aes128-sha1.pem
    openssl pkcs8 -topk8 -in $k.pem -passout pass:test-pass-1 -v2 des3 -out $k-des3.pem
    openssl pkcs8 -topk8 -in $k.pem -passout pass:test-pass-1 -v1 PBE-SHA1-3DES -out $k-pbe-sha1-3des.pem
    openssl pkcs8 -topk8 -in $k.pem -passout pass:test-pass-1 -scrypt -out $k-scrypt.pem
  done
  # /keystore "PEM 에서 추가" 시험용: p256 키에 맞는 자체 서명 인증서 (키와 짝이 맞아야 추가된다)
  openssl req -x509 -new -key p256.pem -subj /CN=fixture-p256 -days 36500 -out p256.crt
  for k in rsa p256 p384 ed25519; do
    chmod 600 $k.pem
    ssh-keygen -y -f $k.pem > $k.pub
    echo "$k $(ssh-keygen -l -E sha256 -f $k.pub)" >> fingerprints.txt
  done
  apk list -I openssh-keygen 2>/dev/null | cut -d" " -f1 >> version.txt
  chown '"$(id -u):$(id -g)"' *.pem *.pub *.crt fingerprints.txt version.txt'
ls *.pem | wc -l
