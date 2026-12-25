#!/bin/sh
# /server-tools 의 vmstat 읽기 정답: 배포판마다 실제 vmstat 출력 (procps-ng 버전이 다르다)
#  부하: CPU 를 쓰는 yes 2개 (--cpus 1 로 묶어 r 이 CPU 수보다 크게). 정답은 nproc (cpus.txt) 와 vmstat 버전 (version.txt)
#  <배포판>.txt        : vmstat 1 4
#  <배포판>.wide.txt   : vmstat -w 1 3
#  <배포판>.t.txt      : vmstat -t 1 3 (시각 칸)
#  <배포판>.SM.txt     : vmstat -S M 1 3 (MB 단위)
#  <배포판>.a.txt      : vmstat -a 1 3 (inact·active)
# 사용: sh tests/fixtures/vmstat/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
while read -r name img setup; do
  docker run --rm --cpus 1 "$img" sh -c "{ $setup; } >/dev/null 2>&1; yes >/dev/null & yes >/dev/null & sleep 1
    echo '@@@ txt'; vmstat 1 4
    echo '@@@ wide.txt'; vmstat -w 1 3
    echo '@@@ t.txt'; vmstat -t 1 3
    echo '@@@ SM.txt'; vmstat -S M 1 3
    echo '@@@ a.txt'; vmstat -a 1 3
    echo '@@@ version.txt'; vmstat -V
    echo '@@@ cpus.txt'; nproc" > "$name.all"
  awk -v n="$name" '/^@@@ /{f=n"."$2; next} f!="" {print > f}' "$name.all"
  rm -f -- "$name.all"
done <<LIST
debian-11 debian:11 apt-get update && apt-get install -y procps
debian-12 debian:12 apt-get update && apt-get install -y procps
ubuntu-24.04 ubuntu:24.04 apt-get update && apt-get install -y procps
rocky-9 rockylinux:9 dnf install -y procps-ng
alpine-3.20 alpine:3.20 apk add procps
amazonlinux-2 amazonlinux:2 yum install -y procps-ng
LIST
