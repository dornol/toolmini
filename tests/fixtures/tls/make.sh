#!/bin/sh
# TLS 핸드셰이크 분석기(tlslog.ts) 시험 자료: Docker 로 nginx(OpenSSL 3) 를 상황별로 띄우고
# openssl s_client 와 curl -v 로 접속한 출력을 남긴다. 클라이언트: ubuntu 20.04(OpenSSL 1.1.1)·24.04(3.0)·alpine 3.22(3.5), 그리고 이 컴퓨터의 curl.
# 인증서·호스트 이름은 모두 시험용 (Example Test Root CA, *.example.test). 다시 만들면 지문·날짜가 바뀐다.
# 사용: sh tests/fixtures/tls/make.sh   (몇 분 걸림)
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
P=toolmini-tlsfx
NET=$P-net
cleanup() { docker rm -f $P-nginx >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; }
cleanup
W=$(mktemp -d)
trap 'cleanup; rm -rf "$W" 2>/dev/null || :' EXIT
docker network create $NET >/dev/null

# ---- 인증서: 루트 → 중간 → 서버들 (alpine 의 OpenSSL 3.5 로 만든다: -not_before/-not_after 로 지난 날짜)
mkdir -p "$W/pki"
cat > "$W/pki/gen.sh" <<'G'
set -e
cd /pki
cat > ext.cnf <<X
[ca]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
[inter]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid
X
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout root.key -out root.pem -days 3650 -subj "/C=KR/O=Example Test/CN=Example Test Root CA" -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign,cRLSign 2>/dev/null
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout inter.key -out inter.csr -subj "/C=KR/O=Example Test/CN=Example Test Intermediate CA" 2>/dev/null
openssl x509 -req -in inter.csr -CA root.pem -CAkey root.key -CAcreateserial -out inter.pem -days 1825 -extfile ext.cnf -extensions inter 2>/dev/null
leaf() { # 이름 SAN 키옵션 [x509 추가 옵션]
  n=$1; san=$2; kopt=$3; shift 3
  printf '[e]\nbasicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=%s\nauthorityKeyIdentifier=keyid\n' "$san" > $n.cnf
  cn=$(echo "$san" | sed "s/^DNS://; s/,.*//")
  openssl req -newkey $kopt -nodes -keyout $n.key -out $n.csr -subj "/C=KR/O=Example Test/CN=$cn" 2>/dev/null
  openssl x509 -req -in $n.csr -CA inter.pem -CAkey inter.key -CAcreateserial -out $n.pem -extfile $n.cnf -extensions e "$@" 2>/dev/null
  cat $n.pem inter.pem > $n-chain.pem
}
leaf ok 'DNS:ok.example.test,DNS:www.ok.example.test,DNS:nochain.example.test,DNS:mtls.example.test,DNS:tls13.example.test' 'ec -pkeyopt ec_paramgen_curve:P-256' -days 397
leaf expired 'DNS:expired.example.test' 'ec -pkeyopt ec_paramgen_curve:P-256' -not_before 20240101000000Z -not_after 20250101000000Z
leaf other 'DNS:other.example.test' 'ec -pkeyopt ec_paramgen_curve:P-256' -days 397
leaf default 'DNS:default.example.test' 'ec -pkeyopt ec_paramgen_curve:P-256' -days 397
leaf weak 'DNS:weak.example.test' 'rsa:1024' -days 397
leaf rsa 'DNS:tls12.example.test' 'rsa:2048' -days 397
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout self.key -out self.pem -days 397 -subj "/CN=self.example.test" -addext subjectAltName=DNS:self.example.test 2>/dev/null
cp self.pem self-chain.pem
cp ok.pem nochain-chain.pem; cp ok.key nochain.key
# 클라이언트 인증서 (mTLS)
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout client.key -out client.csr -subj "/CN=app-client" 2>/dev/null
printf '[e]\nbasicConstraints=CA:FALSE\nextendedKeyUsage=clientAuth\n' > client.cnf
openssl x509 -req -in client.csr -CA inter.pem -CAkey inter.key -CAcreateserial -out client.pem -days 397 -extfile client.cnf -extensions e 2>/dev/null
cat inter.pem root.pem > client-ca.pem
chmod 644 *
G
docker run --rm -v "$W/pki":/pki alpine:3.22 sh -c 'apk add -q --no-cache openssl >/dev/null && sh /pki/gen.sh'

# ---- nginx: 443 은 이름(SNI)별 인증서, 8443 은 TLS 1.2 + 한 가지 암호만, 8444 는 TLS 1.3 만, 8080 은 평문 HTTP
srv() { # 이름 인증서 [추가]
  printf '  server { listen 443 ssl; http2 on; server_name %s; ssl_certificate /pki/%s-chain.pem; ssl_certificate_key /pki/%s.key; %s location / { return 200 "ok\\n"; } }\n' "$1" "$2" "$2" "$3"
}
{
  echo 'events {} http {'
  echo '  ssl_protocols TLSv1.2 TLSv1.3;'
  # 1024비트 RSA 인증서(weak)를 서버가 불러올 수 있게 서버 쪽 보안 수준만 낮춘다 (클라이언트는 기본값 그대로)
  echo '  ssl_ciphers DEFAULT:@SECLEVEL=0;'
  printf '  server { listen 443 ssl default_server; server_name _; ssl_certificate /pki/default-chain.pem; ssl_certificate_key /pki/default.key; location / { return 200 "default\\n"; } }\n'
  srv ok.example.test ok
  srv expired.example.test expired
  srv wrong.example.test other
  srv self.example.test self
  srv nochain.example.test nochain
  srv weak.example.test weak
  srv mtls.example.test ok 'ssl_client_certificate /pki/client-ca.pem; ssl_verify_client on;'
  printf '  server { listen 8443 ssl; server_name tls12.example.test; ssl_protocols TLSv1.2; ssl_ciphers ECDHE-RSA-AES256-GCM-SHA384; ssl_certificate /pki/rsa-chain.pem; ssl_certificate_key /pki/rsa.key; location / { return 200 "tls12\\n"; } }\n'
  printf '  server { listen 8444 ssl; server_name tls13.example.test; ssl_protocols TLSv1.3; ssl_certificate /pki/ok-chain.pem; ssl_certificate_key /pki/ok.key; location / { return 200 "tls13\\n"; } }\n'
  printf '  server { listen 8080; location / { return 200 "plain\\n"; } }\n'
  echo '}'
} > "$W/nginx.conf"
ALIASES=""
for a in ok expired wrong self nochain weak mtls tls12 tls13 plain; do ALIASES="$ALIASES --network-alias $a.example.test"; done
docker run -d --name $P-nginx --network $NET $ALIASES -p 127.0.0.1:24443:443 -v "$W/nginx.conf":/etc/nginx/nginx.conf:ro -v "$W/pki":/pki:ro nginx:alpine >/dev/null
sleep 2
docker exec $P-nginx nginx -t >/dev/null 2>&1 || { docker logs $P-nginx; exit 1; }

mkcli() { printf 'FROM %s\nRUN %s\n' "$2" "$3" | docker build -q -t $P-cli-$1 - >/dev/null; }
mkcli alpine alpine:3.22 'apk add --no-cache openssl curl'
mkcli u2404 ubuntu:24.04 'apt-get update -qq && apt-get install -y -qq openssl curl >/dev/null'
mkcli u2004 ubuntu:20.04 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssl curl >/dev/null'

# run 클라이언트 파일 명령... (첫 줄에 실행한 명령을 프롬프트처럼 남긴다. </dev/null 로 s_client 가 바로 끝나게)
run() {
  cli=$1; f=$2; shift 2
  printf '$ %s\n' "$*" > "$OUT/$f.txt"
  docker run --rm --network $NET -v "$W/pki":/pki:ro $P-cli-$cli sh -c 'exec "$@" </dev/null' sh "$@" >> "$OUT/$f.txt" 2>&1 || true
  echo "  $f"
}
CA="-CAfile /pki/root.pem"
for c in u2404 u2004 alpine; do
  echo "$c"
  run $c $c-sc-ok openssl s_client -connect ok.example.test:443 -servername ok.example.test $CA -showcerts -alpn h2,http/1.1
  run $c $c-sc-ok-brief openssl s_client -connect ok.example.test:443 -servername ok.example.test $CA -brief
  run $c $c-sc-expired openssl s_client -connect expired.example.test:443 -servername expired.example.test $CA -showcerts
  run $c $c-sc-mismatch openssl s_client -connect wrong.example.test:443 -servername wrong.example.test $CA
  run $c $c-sc-mismatch-verify openssl s_client -connect wrong.example.test:443 -servername wrong.example.test $CA -verify_hostname wrong.example.test
  run $c $c-sc-self openssl s_client -connect self.example.test:443 -servername self.example.test $CA -showcerts
  run $c $c-sc-untrusted openssl s_client -connect ok.example.test:443 -servername ok.example.test
  run $c $c-sc-nochain openssl s_client -connect nochain.example.test:443 -servername nochain.example.test $CA -showcerts
  run $c $c-sc-weak openssl s_client -connect weak.example.test:443 -servername weak.example.test $CA
  run $c $c-sc-nosni openssl s_client -connect ok.example.test:443 -noservername $CA
  run $c $c-sc-version openssl s_client -connect tls13.example.test:8444 -servername tls13.example.test $CA -tls1_2
  run $c $c-sc-cipher openssl s_client -connect tls12.example.test:8443 -servername tls12.example.test $CA -tls1_2 -cipher AES128-SHA
  run $c $c-sc-tls12 openssl s_client -connect tls12.example.test:8443 -servername tls12.example.test $CA
  run $c $c-sc-mtls openssl s_client -connect mtls.example.test:443 -servername mtls.example.test $CA
  run $c $c-sc-plain openssl s_client -connect plain.example.test:8080 -servername plain.example.test
  run $c $c-sc-refused openssl s_client -connect ok.example.test:9999 -servername ok.example.test
  run $c $c-sc-dns openssl s_client -connect nosuch.example.invalid:443

  run $c $c-curl-ok curl -v --cacert /pki/root.pem https://ok.example.test/
  run $c $c-curl-expired curl -v --cacert /pki/root.pem https://expired.example.test/
  run $c $c-curl-mismatch curl -v --cacert /pki/root.pem https://wrong.example.test/
  run $c $c-curl-self curl -v --cacert /pki/root.pem https://self.example.test/
  run $c $c-curl-untrusted curl -v https://ok.example.test/
  run $c $c-curl-nochain curl -v --cacert /pki/root.pem https://nochain.example.test/
  run $c $c-curl-weak curl -v --cacert /pki/root.pem https://weak.example.test/
  run $c $c-curl-version curl -v --cacert /pki/root.pem --tlsv1.2 --tls-max 1.2 https://tls13.example.test:8444/
  run $c $c-curl-tls12 curl -v --cacert /pki/root.pem https://tls12.example.test:8443/
  run $c $c-curl-mtls curl -v --cacert /pki/root.pem https://mtls.example.test/
  run $c $c-curl-mtls-ok curl -v --cacert /pki/root.pem --cert /pki/client.pem --key /pki/client.key https://mtls.example.test/
  run $c $c-curl-plain curl -v https://plain.example.test:8080/
  run $c $c-curl-refused curl -v https://ok.example.test:9999/
  run $c $c-curl-dns curl -v https://nosuch.example.invalid/
done

# 이 컴퓨터의 curl (macOS 면 SecureTransport·LibreSSL). 포트를 바꿔 열어 둔 nginx 로
if command -v curl >/dev/null; then
  pre=$(uname -s | tr A-Z a-z | sed 's/darwin/mac/')
  echo "$pre"
  host() { f=$1; shift; printf '$ curl %s\n' "$*" | sed "s#$W/pki#/tmp/pki#g" > "$OUT/$f.txt"; curl "$@" >> "$OUT/$f.txt" 2>&1 || true; echo "  $f"; }
  R="--resolve ok.example.test:24443:127.0.0.1 --resolve expired.example.test:24443:127.0.0.1 --resolve wrong.example.test:24443:127.0.0.1"
  host $pre-curl-ok -v $R --cacert "$W/pki/root.pem" https://ok.example.test:24443/
  host $pre-curl-expired -v $R --cacert "$W/pki/root.pem" https://expired.example.test:24443/
  host $pre-curl-mismatch -v $R --cacert "$W/pki/root.pem" https://wrong.example.test:24443/
  host $pre-curl-untrusted -v $R https://ok.example.test:24443/
  for f in "$OUT"/$pre-*.txt; do sed -i.bak -e "s#$W/pki#/tmp/pki#g" -e "s#$W#/tmp/w#g" -e "s#$HOME#/Users/app#g" -e "s#$(id -un)#app#g" "$f"; rm -f "$f.bak"; done
fi
