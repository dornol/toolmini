#!/bin/sh
# /nginx 오류 로그 탭의 정답: app.conf 의 경로마다 정한 오류를 실제 nginx 에서 일으키고 error.log 를 받는다 (nginx 1.24·1.26·1.28·mainline 은 alpine(musl), 1.28 은 debian(glibc) 도: 오류 문구가 다르다)
#  <판>.error.txt    : 요청을 차례로 보낸 뒤의 error.log (info 수준)
#  <판>.answer.txt   : 정답 — 요청마다 「경로 응답코드」 (curl)
#  <판>.t-<경우>.txt  : 망가진 설정의 nginx -t 출력 (unknown·semicolon·host·duplicate·bind)
#  <판>.version.txt  : nginx -v
# 백엔드: 9001 은 받고 답하지 않음(nc 의 입력을 sleep 이 붙잡음), 9002 는 받자마자 끊음, 9003 은 8KiB 헤더를 보냄, 127.0.0.1:9 는 닫힌 포트, 10.255.255.1 은 닿지 않는 주소
# 사용: sh tests/fixtures/nginxerr/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.*.txt
RUN='eval "$INSTALL" >/dev/null 2>&1; command -v curl >/dev/null && command -v nc >/dev/null || exit 1
mkdir -p /srv/www/dir /srv/www/spa; echo hi > /srv/www/secret.txt; chmod 000 /srv/www/secret.txt; echo ok > /srv/www/limited
# 워커가 여럿이면 max_fails 를 워커마다 따로 센다: 하나로
sed -i "s/^worker_processes.*/worker_processes 1;/" /etc/nginx/nginx.conf
rm -f /etc/nginx/conf.d/default.conf; cp /app.conf /etc/nginx/conf.d/app.conf
(while true; do sleep 30 | nc $NCL 9001 >/dev/null; done) & (while true; do nc $NCL 9002 </dev/null >/dev/null & p=$!; sleep 0.3; kill $p 2>/dev/null; done) &
big=$(head -c 8000 /dev/zero | tr "\0" a); (while true; do printf "HTTP/1.1 200 OK\r\nX-Big: %s\r\nContent-Length: 0\r\n\r\n" "$big" | nc $NCL 9003 >/dev/null; done) &
nginx; sleep 1
for p in /refused /connect-timeout /read-timeout /closed /bigheader /pool /pool /missing.html /secret.txt /dir/ /spa/x /limited /limited; do
  echo "$p $(curl -s -o /dev/null -w "%{http_code}" -m 5 http://localhost$p)" >> /tmp/answer
done
echo "/upload $(head -c 10240 /dev/zero | curl -s -o /dev/null -w "%{http_code}" -m 5 --data-binary @- http://localhost/upload)" >> /tmp/answer
sleep 1
echo "@@@ error"; cat /var/log/nginx/app-error.log
echo "@@@ answer"; cat /tmp/answer
echo "@@@ version"; nginx -v 2>&1
nginx -s stop; sleep 0.5
t() { cp /app.conf /etc/nginx/conf.d/app.conf; sed -i "$2" /etc/nginx/conf.d/app.conf; echo "@@@ t-$1"; nginx -t 2>&1 || true; }
t unknown "s/proxy_pass http:\/\/127.0.0.1:9;/proxy_passs http:\/\/127.0.0.1:9;/"
t semicolon "s/server_name localhost;/server_name localhost/"
t host "s/127.0.0.1:9001/backend-missing.invalid:9001/"
t duplicate "s/location \/refused {/location \/closed { return 200; }\n    location \/refused {/"
cp /app.conf /etc/nginx/conf.d/app.conf; nginx; echo "@@@ t-bind"; nginx 2>&1 | head -3 || true'
one() { # $1 이름, $2 이미지, $3 설치, $4 nc 로 듣는 옵션 (busybox: -l -p, openbsd: -l)
  docker run --rm -e DEBIAN_FRONTEND=noninteractive -e INSTALL="$3" -e NCL="$4" -v "$(pwd)/app.conf":/app.conf:ro "$2" sh -c "$RUN" | awk -v p="$1" '/^@@@ / { f = p "." $2 ".txt"; next } f != "" { print > f }'
}
one nginx-1.24 nginx:1.24-alpine 'apk add -q curl' '-l -p'
one nginx-1.26 nginx:1.26-alpine 'apk add -q curl' '-l -p'
one nginx-1.28 nginx:1.28-alpine 'apk add -q curl' '-l -p'
one nginx-1.28-debian nginx:1.28 'apt-get update -qq && apt-get install -y -qq curl netcat-openbsd' '-l'
one nginx-mainline nginx:mainline-alpine 'apk add -q curl' '-l -p'
for f in *.version.txt; do echo "$f: $(cat "$f")"; done
