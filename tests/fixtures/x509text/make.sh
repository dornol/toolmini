#!/bin/sh
# /x509 가 읽는 openssl -text 출력의 정답. 같은 인증서·CSR 의 PEM 도 두어, 글에서 읽은 값을 DER 로 읽은 값과 맞춘다.
#  <도구>/<이름>.pem : 인증서나 CSR,  <이름>.txt : 「openssl x509|req -text -noout」 출력
#  <도구>/key-<종류>.txt : 「openssl pkey -text -noout」 개인 키 숫자 출력 (/mask 가 가린다), key-<종류>.pem 은 지움 (txt 에 이미 숫자가 다 있음)
# 도구: openssl3 (Alpine 3.22), openssl11 (Alpine 3.15 의 1.1.1), libressl (Alpine 3.16, macOS 기본과 같은 계열). 키는 시험용으로 새로 만든 것
# 사용: sh tests/fixtures/x509text/make.sh
set -e
cd "$(dirname "$0")"
gen='
  cd /out/$T && rm -f *.pem *.txt
  O=$(command -v openssl || command -v libressl)
  $O version > version.txt
  cat > ext.cnf <<X
[leaf]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth,clientAuth
subjectAltName = DNS:www.test.example,DNS:*.api.test.example,IP:192.0.2.10,IP:2001:db8::1,email:ops@test.example,URI:https://test.example/id
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
[ca]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
[req]
distinguished_name = dn
[dn]
[csr]
subjectAltName = DNS:csr.test.example,IP:198.51.100.7
X
  $O genrsa -out ca.key 2048 2>/dev/null
  $O req -new -x509 -key ca.key -out ca.pem -days 3650 -subj "/C=KR/O=Fixture CA/CN=Fixture Root CA" -config ext.cnf -extensions ca -sha256
  $O ecparam -name prime256v1 -genkey -noout -out ec.key
  $O req -new -key ec.key -subj "/C=KR/ST=Seoul/O=Fixture Org/OU=Dev/CN=www.test.example" -config ext.cnf -out leaf.csr
  $O x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -set_serial 0x1a2b3c4d5e6f -days 90 -sha384 -extfile ext.cnf -extensions leaf -out ec-leaf.pem 2>/dev/null
  $O genrsa -out rsa.key 3072 2>/dev/null
  $O req -new -x509 -key rsa.key -out rsa-self.pem -days 30 -subj "/CN=self.test.example/emailAddress=admin@test.example" -config ext.cnf -extensions leaf -sha256
  $O req -new -key rsa.key -subj "/O=Fixture Org/CN=csr.test.example" -config ext.cnf -reqexts csr -out csr.pem
  for n in ca ec-leaf rsa-self; do $O x509 -in $n.pem -text -noout > $n.txt; done
  $O req -in csr.pem -text -noout > csr.txt
  $O ec -in ec.key -text -noout > key-ec.txt 2>/dev/null
  $O rsa -in rsa.key -text -noout > key-rsa.txt 2>/dev/null
  if $O genpkey -algorithm ed25519 -out ed.key 2>/dev/null; then
    $O req -new -x509 -key ed.key -out ed25519.pem -days 30 -subj "/CN=ed.test.example" -config ext.cnf -extensions leaf
    $O x509 -in ed25519.pem -text -noout > ed25519.txt
    $O pkey -in ed.key -text -noout > key-ed25519.txt
  fi
  rm -f *.key ext.cnf leaf.csr *.srl
  chown -R $U /out/$T'
run() { mkdir -p "$1"; docker run --rm -e T="$1" -e U="$(id -u):$(id -g)" -v "$(pwd)":/out "$2" sh -c "apk add -q $3 >/dev/null && $gen"; }
run openssl3 alpine:3.22 openssl
run openssl11 alpine:3.15 openssl
run libressl alpine:3.16 libressl
