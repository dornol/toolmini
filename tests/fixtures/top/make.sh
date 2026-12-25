#!/bin/sh
# /server-tools 의 top 읽기 정답: 배포판마다 실제 top -b 출력 (procps-ng 와 busybox)
#  부하: CPU 를 쓰는 yes 2개, 좀비 1개 (sleep 이 exec 로 부모가 되어 자식을 거두지 않음), 잠자는 sleep
#  <배포판>.txt     : top -b -n 1 (busybox 는 top -b -n 1)
#  <배포판>.2.txt   : top -b -n 2 -d 1 (두 번째 화면이 지금 상태)
#  <배포판>.ps.txt  : 정답 — 같은 순간의 ps -eo pid,stat,comm (좀비는 Z), nproc
# 사용: sh tests/fixtures/top/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
while read -r name img setup; do
  docker run --rm "$img" sh -c "{ $setup; } >/dev/null 2>&1
    yes >/dev/null & yes >/dev/null &
    sh -c 'sleep 0.2 & exec sleep 60' &
    sleep 300 & sleep 2
    echo '@@@ txt'; top -b -n 1
    echo '@@@ 2.txt'; top -b -n 2 -d 1
    echo '@@@ ps.txt'; ps -eo pid,stat,comm; echo nproc \$(nproc)" > "$name.all"
  awk -v n="$name" '/^@@@ /{f=n"."$2; next} f!="" {print > f}' "$name.all"
  rm -f -- "$name.all"
done <<LIST
debian-12 debian:12 apt-get update && apt-get install -y procps
ubuntu-24.04 ubuntu:24.04 apt-get update && apt-get install -y procps
rocky-9 rockylinux:9 dnf install -y procps-ng
amazonlinux-2 amazonlinux:2 yum install -y procps-ng
alpine-procps alpine:3.20 apk add procps
busybox alpine:3.20 true
LIST
