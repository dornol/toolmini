#!/bin/sh
# /server-tools 의 소켓 상태 읽기 정답: conns.py 가 LISTEN 2·ESTABLISHED 5쌍·CLOSE_WAIT 3 (+ FIN_WAIT2 3)·TIME_WAIT 4 를 만든 뒤 찍은
#  <배포판>.ss-tan.txt      : ss -tan
#  <배포판>.ss-tanp.txt     : ss -tanp (프로세스 칸)
#  <배포판>.ss-s.txt        : ss -s
#  <배포판>.netstat-tan.txt : netstat -tan (net-tools 나 busybox 가 있으면)
#  <배포판>.proc.txt        : 정답 — 같은 순간의 /proc/net/tcp (커널이 아는 상태, 16진 st 칸)
# conns.py 만 읽기 전용으로 넘기고 출력은 표준 출력으로 받아 나눈다
# 사용: sh tests/fixtures/sockets/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
while read -r name img setup; do
  docker run --rm -e DEBIAN_FRONTEND=noninteractive -v "$(pwd)/conns.py":/src/conns.py:ro "$img" sh -c "{ $setup; } >/dev/null 2>&1
    command -v ss >/dev/null || { echo no ss >&2; exit 1; }
    python3 /src/conns.py > /tmp/out & i=0; while ! grep -q ready /tmp/out 2>/dev/null && [ \$i -lt 50 ]; do sleep 0.2; i=\$((i+1)); done
    echo '@@@ ss-tan.txt'; ss -tan
    echo '@@@ ss-tanp.txt'; ss -tanp
    echo '@@@ ss-s.txt'; ss -s
    if command -v netstat >/dev/null; then echo '@@@ netstat-tan.txt'; netstat -tan; fi
    echo '@@@ proc.txt'; cat /proc/net/tcp" > "$name.all"
  awk -v n="$name" '/^@@@ /{f=n"."$2; next} f!="" {print > f}' "$name.all"
  rm -f -- "$name.all"
done <<LIST
debian-12 debian:12 apt-get update && apt-get install -y iproute2 net-tools python3-minimal
ubuntu-24.04 ubuntu:24.04 apt-get update && apt-get install -y iproute2 python3-minimal
rocky-9 rockylinux:9 dnf install -y iproute net-tools python3
alpine-3.20 alpine:3.20 apk add iproute2 python3
amazonlinux-2 amazonlinux:2 yum install -y iproute net-tools python3
LIST
