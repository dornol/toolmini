#!/bin/sh
# /server-tools 열린 파일 탭의 정답: fds.py 가 정한 수의 파일·소켓·파이프를 열어 둔 채로 lsof 와 /proc/<pid>/fd 를 찍는다
#  <배포판>.lsof-p.txt    : lsof -p <pid>           (이름 풀기: localhost)
#  <배포판>.lsof-nP.txt   : lsof -nP -p <pid>       (숫자 주소)
#  <배포판>.lsof-L1.txt   : lsof -a +L1 -p <pid>    (지웠는데 열려 있는 파일만, NLINK 칸)
#  <배포판>.lsof-all.txt  : lsof -nP                (컨테이너 안 모든 프로세스)
#  <배포판>.proc-fd.txt   : ls -l /proc/<pid>/fd
#  <배포판>.answer.txt    : 정답 — /proc/<pid>/fd 의 readlink 로 센 fd 수·app.log 수·소켓·파이프 수, 지운 파일마다 stat -L 크기
#  <배포판>.version.txt   : lsof 판
# 사용: sh tests/fixtures/lsof/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.*.txt
RUN='python3 /fds.py > /tmp/ready & for i in $(seq 1 50); do [ -s /tmp/ready ] && break; sleep 0.2; done
p=$(cut -d" " -f2 /tmp/ready)
echo "@@@ lsof-p"; lsof -p $p
echo "@@@ lsof-nP"; lsof -nP -p $p
echo "@@@ lsof-L1"; lsof -a +L1 -p $p
echo "@@@ lsof-all"; lsof -nP
echo "@@@ proc-fd"; ls -l /proc/$p/fd
echo "@@@ answer"
n=0; app=0; sock=0; pipe=0
for f in /proc/$p/fd/*; do
  l=$(readlink $f); n=$((n+1))
  case "$l" in /data/app.log) app=$((app+1)) ;; socket:*) sock=$((sock+1)) ;; pipe:*) pipe=$((pipe+1)) ;; *" (deleted)") echo "deleted ${f##*/} $(stat -L -c %s $f) $l" ;; esac
done
echo "fds $n"; echo "app.log $app"; echo "sockets $sock"; echo "pipes $pipe"; echo "pid $p"
echo "@@@ version"; lsof -v 2>&1 | grep -m1 revision | tr -s " "'
one() { # $1 이름, $2 이미지, $3 설치
  docker run --rm -v /data -v "$(pwd)/fds.py":/fds.py:ro -e DEBIAN_FRONTEND=noninteractive "$2" sh -c "{ $3; } >/dev/null 2>&1; command -v lsof >/dev/null || exit 1; $RUN" \
    | awk -v p="$1" '/^@@@ / { f = p "." $2 ".txt"; next } f != "" { print > f }'
}
one debian-12 debian:12 'apt-get update -qq && apt-get install -y -qq lsof python3 procps'
one ubuntu-24.04 ubuntu:24.04 'apt-get update -qq && apt-get install -y -qq lsof python3 procps'
one rocky-9 rockylinux:9 'dnf install -y -q lsof python3 procps-ng'
one alpine-3.20 alpine:3.20 'apk add -q lsof python3'
for f in *.version.txt; do echo "$f: $(cat "$f")"; done
