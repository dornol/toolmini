#!/bin/sh
# 컨테이너 안(openssl 있는 곳)에서: DKIM 공개키를 만들고, openssl 이 읽은 비트 수와 함께 /k/keys.json 에 쓴다 (개인키는 버림)
set -e
cd /tmp
b64() { grep -v '^-----' "$1" | tr -d '\n'; }
bits() { openssl pkey -pubin -in "$1" -noout -text 2>/dev/null | sed -n 's/.*(\([0-9]*\) bit).*/\1/p' | head -1; }
echo '[' > /k/keys.json
for n in 1024 2048 3072 4096; do
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:$n -out k$n.pem 2>/dev/null
  openssl pkey -in k$n.pem -pubout -out p$n.pem
  printf ' {"selector": "rsa%s", "record": "v=DKIM1; k=rsa; p=%s", "bits": %s, "alg": "rsa"},\n' $n "$(b64 p$n.pem)" "$(bits p$n.pem)" >> /k/keys.json
done
# PKCS#1 RSAPublicKey (SPKI 가 아니게 잘못 넣은 경우)
openssl rsa -in k2048.pem -RSAPublicKey_out -out r2048.pem 2>/dev/null
printf ' {"selector": "pkcs1", "record": "v=DKIM1; k=rsa; p=%s", "bits": %s, "alg": "rsa"},\n' "$(b64 r2048.pem)" "$(bits p2048.pem)" >> /k/keys.json
# h=, t= 태그와 공백이 섞인 레코드
printf ' {"selector": "tags", "record": "v=DKIM1; h=sha256; t=s; k=rsa; p=%s", "bits": %s, "alg": "rsa"},\n' "$(b64 p1024.pem | sed 's/.\{64\}/& /g')" "$(bits p1024.pem)" >> /k/keys.json
# Ed25519 (RFC 8463: p= 는 SPKI 가 아니라 32바이트 키 그대로)
openssl genpkey -algorithm ED25519 -out e.pem
openssl pkey -in e.pem -pubout -outform DER | tail -c 32 | base64 > e.b64
printf ' {"selector": "ed", "record": "v=DKIM1; k=ed25519; p=%s", "bits": 256, "alg": "ed25519"},\n' "$(tr -d '\n' < e.b64)" >> /k/keys.json
printf ' {"selector": "revoked", "record": "v=DKIM1; k=rsa; p=", "bits": null, "alg": "rsa"}\n]\n' >> /k/keys.json
openssl version > /k/openssl-version.txt
