#!/bin/sh
# curl -v 분석기(curlv.ts) 시험 자료: Docker 로 nginx·프록시(tinyproxy)·응답 없는 서버를 띄우고 curl -v 로 요청한 출력을 남긴다.
# 리다이렉트(-L)·쿠키·Authorization·POST→GET·HTTP 오류·프록시·연결 오류.
# 클라이언트: ubuntu 20.04(curl 7.68)·24.04(curl 8.5)·alpine 3.22, 그리고 이 컴퓨터의 curl.
# 호스트 이름·인증서는 모두 시험용 (*.example.test, Example Test Root CA).
# 사용: sh tests/fixtures/curlv/make.sh   (몇 분 걸림)
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
P=toolmini-curlvfx
NET=$P-net
cleanup() { docker rm -f $P-nginx $P-hang $P-proxy >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; }
cleanup
W=$(mktemp -d)
trap 'cleanup; rm -rf "$W" 2>/dev/null || :' EXIT
docker network create $NET >/dev/null

# ---- 인증서: 루트 → 서버(app·api)
mkdir -p "$W/pki"
cat > "$W/pki/gen.sh" <<'G'
set -e
cd /pki
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout root.key -out root.pem -days 3650 -subj "/C=KR/O=Example Test/CN=Example Test Root CA" -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign,cRLSign 2>/dev/null
printf '[e]\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:app.example.test,DNS:api.example.test\n' > leaf.cnf
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout app.key -out app.csr -subj "/C=KR/O=Example Test/CN=app.example.test" 2>/dev/null
openssl x509 -req -in app.csr -CA root.pem -CAkey root.key -CAcreateserial -out app.pem -days 397 -extfile leaf.cnf -extensions e 2>/dev/null
head -c 2048 /dev/zero | tr '\0' a > big.txt
chmod 644 *
G
docker run --rm -v "$W/pki":/pki alpine:3.22 sh -c 'apk add -q --no-cache openssl >/dev/null && sh /pki/gen.sh'

# ---- 응답하지 않는 서버 (연결은 받고 아무것도 보내지 않음)
docker run -d --name $P-hang --network $NET --network-alias hang.example.test alpine:3.22 nc -lk -p 9000 -e sleep 3600 >/dev/null

# ---- nginx
cat > "$W/nginx.conf" <<'N'
events {}
http {
  server { listen 80; server_name app.example.test; location / { return 301 https://app.example.test$request_uri; } }
  server { listen 8080; server_name app.example.test; location / { return 200 "plain $request_method $uri\n"; } }
  server {
    listen 443 ssl; http2 on; server_name app.example.test;
    ssl_certificate /pki/app.pem; ssl_certificate_key /pki/app.key;
    location = / { add_header Strict-Transport-Security "max-age=31536000" always; return 200 "ok\n"; }
    location = /old { return 302 /new; }
    location = /new { return 200 "new\n"; }
    location = /chain { return 301 /chain2; }
    location = /chain2 { return 302 /chain3; }
    location = /chain3 { return 200 "chain3\n"; }
    location = /loop-a { return 302 /loop-b; }
    location = /loop-b { return 302 /loop-a; }
    location = /form { return 302 /done; }
    location = /form307 { return 307 /done; }
    location = /done { return 200 "done $request_method\n"; }
    location = /login { add_header Set-Cookie "SESSION=s1; Path=/; HttpOnly; Secure" always; return 302 /home; }
    location = /home { if ($cookie_SESSION = "") { return 302 /login; } return 200 "home\n"; }
    location = /api-move { return 302 https://api.example.test/v1; }
    location = /down { return 302 http://app.example.test:8080/x; }
    location = /admin { return 403; }
    location = /gw { proxy_pass http://127.0.0.1:1; }
    location = /slow { proxy_pass http://hang.example.test:9000; proxy_read_timeout 2s; }
    location = /busy { add_header Retry-After 30 always; return 429; }
    location = /upload { client_max_body_size 1k; return 200 "up\n"; }
    location = /drop { return 444; }
    location / { return 404; }
  }
  server {
    listen 443 ssl; http2 on; server_name api.example.test;
    ssl_certificate /pki/app.pem; ssl_certificate_key /pki/app.key;
    location = /v1 { if ($http_authorization = "") { add_header WWW-Authenticate 'Bearer realm="api"' always; return 401; } default_type application/json; return 200 '{"ok":true}\n'; }
  }
}
N
docker run -d --name $P-nginx --network $NET --network-alias app.example.test --network-alias api.example.test \
  -p 127.0.0.1:28080:80 -p 127.0.0.1:28443:443 -p 127.0.0.1:28081:8080 \
  -v "$W/nginx.conf":/etc/nginx/nginx.conf:ro -v "$W/pki":/pki:ro nginx:alpine >/dev/null

# ---- 프록시: 443 으로만 CONNECT 허용
printf 'Port 8888\nListen 0.0.0.0\nTimeout 30\nAllow 0.0.0.0/0\nConnectPort 443\nLogLevel Info\n' > "$W/tp.conf"
docker run -d --name $P-proxy --network $NET --network-alias proxy.example.test -v "$W/tp.conf":/tp.conf:ro alpine:3.22 sh -c 'apk add -q --no-cache tinyproxy >/dev/null && exec tinyproxy -d -c /tp.conf' >/dev/null
sleep 4
docker exec $P-nginx nginx -t >/dev/null 2>&1 || { docker logs $P-nginx; exit 1; }

mkcli() { printf 'FROM %s\nRUN %s\n' "$2" "$3" | docker build -q -t $P-cli-$1 - >/dev/null; }
mkcli alpine alpine:3.22 'apk add --no-cache curl'
mkcli u2404 ubuntu:24.04 'apt-get update -qq && apt-get install -y -qq curl ca-certificates >/dev/null'
mkcli u2004 ubuntu:20.04 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates >/dev/null'

# 명령 줄을 셸에 다시 붙여 넣을 수 있게 공백이 든 인자는 작은따옴표로
qcmd() { for a in "$@"; do case "$a" in *[\ \"]*) printf "'%s' " "$a";; *) printf '%s ' "$a";; esac; done | sed 's/ $//'; }
# run 클라이언트 파일 명령... (첫 줄에 실행한 명령을 프롬프트처럼 남긴다)
run() {
  cli=$1; f=$2; shift 2
  printf '$ %s\n' "$(qcmd "$@")" > "$OUT/$f.txt"
  docker run --rm --network $NET -v "$W/pki":/pki:ro $P-cli-$cli sh -c 'cd /tmp && exec "$@" </dev/null' sh "$@" >> "$OUT/$f.txt" 2>&1 || true
  echo "  $f"
}
CA="--cacert /pki/root.pem"
A=https://app.example.test
for c in u2404 u2004 alpine; do
  echo "$c"
  run $c $c-ok curl -v $CA $A/
  run $c $c-nofollow curl -v http://app.example.test/old
  run $c $c-http2https curl -vL $CA http://app.example.test/old
  run $c $c-chain curl -vL $CA $A/chain
  run $c $c-loop curl -vL --max-redirs 5 $CA $A/loop-a
  run $c $c-post302 curl -vL $CA -d 'a=1' $A/form
  run $c $c-post307 curl -vL $CA -d 'a=1' $A/form307
  run $c $c-cookie-loop curl -vL --max-redirs 4 $CA $A/login
  run $c $c-cookie-ok curl -vL -c cookies.txt $CA $A/login
  run $c $c-auth-drop curl -vL $CA -H 'Authorization: Bearer test-token' $A/api-move
  run $c $c-auth-trusted curl -v --location-trusted $CA -H 'Authorization: Bearer test-token' $A/api-move
  run $c $c-downgrade curl -vL $CA $A/down
  run $c $c-404 curl -v $CA $A/missing
  run $c $c-403 curl -v $CA $A/admin
  run $c $c-502 curl -v $CA $A/gw
  run $c $c-504 curl -v $CA $A/slow
  run $c $c-429 curl -v $CA $A/busy
  run $c $c-413 curl -v $CA --data-binary @/pki/big.txt $A/upload
  run $c $c-fail curl -fv $CA $A/missing
  run $c $c-empty curl -v $CA $A/drop
  run $c $c-empty-h1 curl -v --http1.1 $CA $A/drop
  run $c $c-timeout curl -v -m 3 http://hang.example.test:9000/
  run $c $c-refused curl -v http://app.example.test:9999/
  run $c $c-dns curl -v https://nosuch.example.invalid/
  run $c $c-tls curl -v $A/
  run $c $c-proxy curl -v -x http://proxy.example.test:8888 $CA $A/
  run $c $c-proxy-denied curl -v -x http://proxy.example.test:8888 $CA https://app.example.test:8080/
  run $c $c-proxy-env env https_proxy=http://proxy.example.test:8888 curl -v $CA $A/new
done

# 이 컴퓨터의 curl: 열어 둔 포트로 이름을 돌려 (--connect-to)
if command -v curl >/dev/null; then
  pre=$(uname -s | tr A-Z a-z | sed 's/darwin/mac/')
  echo "$pre"
  host() { f=$1; shift; printf '$ curl %s\n' "$(qcmd "$@")" > "$OUT/$f.txt"; curl "$@" >> "$OUT/$f.txt" 2>&1 || true; echo "  $f"; }
  T="--connect-to app.example.test:443:127.0.0.1:28443 --connect-to api.example.test:443:127.0.0.1:28443 --connect-to app.example.test:80:127.0.0.1:28080 --connect-to app.example.test:8080:127.0.0.1:28081"
  host $pre-http2https -vL $T --cacert "$W/pki/root.pem" http://app.example.test/old
  host $pre-post302 -vL $T --cacert "$W/pki/root.pem" -d a=1 $A/form
  host $pre-auth-drop -vL $T --cacert "$W/pki/root.pem" -H 'Authorization: Bearer test-token' $A/api-move
  host $pre-cookie-loop -vL --max-redirs 4 $T --cacert "$W/pki/root.pem" $A/login
  host $pre-404 -v $T --cacert "$W/pki/root.pem" $A/missing
  for f in "$OUT"/$pre-*.txt; do sed -i.bak -e "s#$W/pki#/tmp/pki#g" -e "s#$W#/tmp/w#g" -e "s#$HOME#/Users/app#g" -e "s#$(id -un)#app#g" "$f"; rm -f "$f.bak"; done
fi
