#!/bin/sh
# /server-tools 의 iostat 읽기 정답: 배포판마다 실제 iostat -x 출력 (sysstat 10.1 ~ 12.7 로 칸 이름이 다르다)
#  부하: dd 로 익명 볼륨 /data 에 쓰기 (oflag=direct 라 캐시를 거치지 않고 장치로, overlayfs 는 direct 를 못 받아 볼륨에), 찍는 동안 계속
#  <배포판>.x.txt    : iostat -x 1 2      (첫 보고는 부팅 뒤 평균, 둘째가 지금)
#  <배포판>.xk.txt   : iostat -xk 1 2     (kB 단위)
#  <배포판>.xm.txt   : iostat -xm 1 2     (MB 단위)
#  <배포판>.xz.txt   : iostat -xz 1 2     (쉬는 장치 빼기)
#  <배포판>.ver.txt  : iostat -V
# 사용: sh tests/fixtures/iostat/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
while read -r name img setup; do
  docker run --rm -v /data -e DEBIAN_FRONTEND=noninteractive "$img" sh -c "{ $setup; } >/dev/null 2>&1
    command -v iostat >/dev/null || { echo no iostat >&2; exit 1; }
    ( while true; do dd if=/dev/zero of=/data/f bs=1M count=64 oflag=direct 2>/dev/null; done ) & sleep 2
    echo '@@@ x.txt'; iostat -x 1 2
    echo '@@@ xk.txt'; iostat -xk 1 2
    echo '@@@ xm.txt'; iostat -xm 1 2
    echo '@@@ xz.txt'; iostat -xz 1 2
    echo '@@@ ver.txt'; iostat -V 2>&1" > "$name.all"
  awk -v n="$name" '/^@@@ /{f=n"."$2; next} f!="" {print > f}' "$name.all"
  rm -f -- "$name.all"
done <<LIST
debian-13 debian:13 apt-get update && apt-get install -y sysstat
debian-12 debian:12 apt-get update && apt-get install -y sysstat
ubuntu-24.04 ubuntu:24.04 apt-get update && apt-get install -y sysstat
rocky-9 rockylinux:9 dnf install -y sysstat
alpine-3.20 alpine:3.20 apk add sysstat
amazonlinux-2 amazonlinux:2 yum install -y sysstat
LIST
