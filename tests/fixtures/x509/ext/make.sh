#!/bin/sh
# x509.ts 의 이름·확장·날짜·일련번호 해석 시험 자료: OpenSSL 3.5 로 루트 → 중간(CA 확장) → 말단(확장 거의 전부), 특이한 이름·날짜·일련번호 인증서, CSR 을 만들고
# Python cryptography 로 구조를 읽어 ref.json 에 둔다 (ref.py). 이름·키는 모두 시험용 (example.test)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
cd "$(dirname "$0")"
OUT=$(cd "${1:-.}" && pwd)
printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && apt-get install -y -qq openssl >/dev/null\n' | docker build -q -t toolmini-x509fx - >/dev/null
docker run --rm -v "$OUT":/o -v "$(pwd)":/fx:ro toolmini-x509fx sh -ec '
cd /tmp
C=/fx/ca.cnf
openssl req -x509 -config $C -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout root.key -out root.pem -days 3650 -subj "/CN=Root CA.example.test" -addext basicConstraints=critical,CA:true 2>/dev/null
openssl req -new -config $C -newkey rsa:2048 -nodes -keyout int.key -out int.csr -subj "/C=KR/O=Example, Inc./CN=Intermediate CA.example.test" 2>/dev/null
openssl x509 -req -in int.csr -CA root.pem -CAkey root.key -set_serial 0x7f -days 3650 -extfile $C -extensions ca -out /o/int.pem 2>/dev/null
# 여러 값 RDN(+), 한글, 특수 문자(, + " \\ < > ; # 앞 공백·뒤 공백), emailAddress·serialNumber·DC
openssl req -new -config $C -utf8 -multivalue-rdn -newkey ec -pkeyopt ec_paramgen_curve:P-384 -nodes -keyout leaf.key -out leaf.csr \
  -subj "/DC=test/DC=example/C=KR/ST=서울특별시/L=중구/O=Acme\, Inc. \"R&D\"/OU=개발+OU=운영/CN=www.example.test+serialNumber=A-1234/emailAddress=admin@example.test" 2>/dev/null
openssl x509 -req -in leaf.csr -CA /o/int.pem -CAkey int.key -set_serial 0x00f1e2d3c4b5a69788796a5b4c3d2e1f00112233 -days 397 -extfile $C -extensions leaf -out /o/leaf.pem 2>/dev/null
# 날짜: 1970 (UTCTime 70), 2049 끝(UTCTime 49), 2050 이후(GeneralizedTime), 일련번호 0·1
openssl req -x509 -config $C -newkey ed25519 -nodes -keyout k1 -out /o/dates-utc.pem -subj "/CN=#hash ;semi<lt>\\\\back" -set_serial 0 -not_before 19700101000000Z -not_after 20491231235959Z 2>/dev/null
openssl req -x509 -config $C -newkey ed25519 -nodes -keyout k2 -out /o/dates-gen.pem -subj "/CN=gen time" -set_serial 1 -not_before 20491231235959Z -not_after 99991231235959Z 2>/dev/null
# BMPString·PrintableString 이름 (string_mask 기본값)
openssl req -x509 -newkey ed25519 -nodes -keyout k3 -out /o/strings.pem -subj "/C=US/O=Printable Org/CN=Plain" 2>/dev/null
# CSR: 확장 요청·challengePassword
openssl req -new -config /fx/csr.cnf -utf8 -newkey ed25519 -nodes -keyout k4 -out /o/req.pem 2>/dev/null
cp root.pem /o/root.pem
openssl version > /o/versions.txt
chown -R $(stat -c %u /o) /o'
docker run --rm -v "$OUT":/o -v "$(pwd)":/fx:ro -v toolmini-cryptography:/pip python:3.13-slim sh -c '
[ -d /pip/cryptography ] || pip install -q --root-user-action=ignore --target /pip cryptography==46.0.3 >/dev/null 2>&1
python -I /fx/ref.py' >> "$OUT/versions.txt"
cat "$OUT/versions.txt"
