#!/bin/sh
# access log 분석기(accesslog.ts) 시험 자료: 실제 nginx(alpine)를 리버스 프록시로 띄우고 curl 로 요청을 보내 access log 를 남긴다.
# 형식: combined(기본), timed(request_time·upstream 시간 덧붙인 흔한 꼴), json(escape=json). 클라이언트 IP 는 문서용 대역(203.0.113.0/24 등)을
# X-Forwarded-For 로 넣고 realip 모듈로 바꿔 적는다. 502(업스트림 꺼짐)·504(응답 없음)·499(클라이언트가 먼저 끊음)도 만든다.
# tomcat-D.log 는 ../spring/make.sh 가 만든다. 사용: sh tests/fixtures/accesslog/make.sh
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
P=toolmini-alfx
NET=$P-net
W=$(mktemp -d)
cleanup() { docker rm -f $P-nginx $P-echo $P-hang >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; rm -rf "$W" 2>/dev/null || :; }
trap cleanup EXIT
cleanup; W=$(mktemp -d)
docker network create $NET >/dev/null
docker run -d --name $P-echo --network $NET --network-alias app.internal jmalloc/echo-server >/dev/null
# 접속은 받고 아무 응답도 하지 않는 업스트림 (504)
docker run -d --name $P-hang --network $NET --network-alias hang.internal python:3.13-alpine python -c '
import socket, threading, time
s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(("", 8080)); s.listen(50)
held = []
while True: held.append(s.accept()[0])' >/dev/null
cat > "$W/default.conf" <<'N'
log_format timed '$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent "$http_referer" "$http_user_agent" rt=$request_time uct="$upstream_connect_time" uht="$upstream_header_time" urt="$upstream_response_time"';
log_format jsonl escape=json '{"time":"$time_iso8601","remote_addr":"$remote_addr","method":"$request_method","uri":"$request_uri","status":$status,"bytes":$body_bytes_sent,"request_time":$request_time,"upstream_response_time":"$upstream_response_time","user_agent":"$http_user_agent"}';
set_real_ip_from 0.0.0.0/0;
real_ip_header X-Forwarded-For;
server {
  listen 80;
  access_log /var/log/nginx/combined.log combined;
  access_log /var/log/nginx/timed.log timed;
  access_log /var/log/nginx/json.log jsonl;
  proxy_connect_timeout 1s;
  location /api/ { proxy_pass http://app.internal:8080; }
  location /report/ { proxy_pass http://hang.internal:8080; proxy_read_timeout 2s; }
  location /legacy/ { resolver 127.0.0.11 valid=1s; set $u http://gone.internal:8080; proxy_pass $u; }
  location /static/ { return 200 "static"; }
  location / { return 404; }
}
N
docker run -d --name $P-nginx --network $NET --network-alias www.example.test -v "$W/default.conf":/etc/nginx/conf.d/default.conf:ro nginx:alpine >/dev/null
sleep 2
docker run --rm --network $NET alpine:3.22 sh -c '
  apk add -q --no-cache curl >/dev/null
  H=http://www.example.test
  c() { ip=$1; ua=$2; shift 2; curl -s -o /dev/null -H "X-Forwarded-For: $ip" -A "$ua" "$@"; }
  CH="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"
  IOS="Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"
  for i in $(seq 1 40); do
    c 203.0.113.$((i % 7 + 10)) "$CH" $H/api/orders/$((1000 + i))
    c 198.51.100.$((i % 5 + 20)) "$IOS" "$H/api/products?page=$((i % 4))&size=20"
    c 203.0.113.$((i % 3 + 30)) "$CH" $H/static/app.$((i % 2)).js
    sleep 0.4
  done
  for i in $(seq 1 15); do c 203.0.113.11 "$CH" -X POST -H "Content-Type: application/json" -d "{\"item\":$i}" $H/api/orders; done
  for i in $(seq 1 6); do c 203.0.113.12 "$CH" $H/api/users/550e8400-e29b-41d4-a716-44665544000$i; done
  for i in 1 2 3 4; do c 198.51.100.21 "$IOS" $H/report/monthly?year=2026; done
  for i in 1 2 3 4 5; do c 203.0.113.14 "$CH" $H/legacy/export; done
  for i in 1 2 3; do c 198.51.100.22 "$IOS" --max-time 0.5 $H/report/daily; done
  for p in /.env /wp-login.php /.git/config /phpmyadmin/ /actuator/env /cgi-bin/luci; do c 192.0.2.66 "Mozilla/5.0 zgrab/0.x" $H$p; done
  for i in $(seq 1 60); do c 192.0.2.77 "python-requests/2.32.3" $H/api/products/$i; done
  c 203.0.113.10 "$CH" -X DELETE $H/api/orders/1001
' 
sleep 1
for f in combined timed json; do docker exec $P-nginx cat /var/log/nginx/$f.log > "$OUT/nginx-$f.log"; done
wc -l "$OUT"/nginx-*.log
