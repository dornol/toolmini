#!/bin/sh
# /server-tools 메모리 탭의 정답: 실제 free·/proc/meminfo. 배포판마다 procps 버전(busybox)이 달라 열·단위가 다르다
#  <배포판>.meminfo        : 같은 순간 근처의 /proc/meminfo (free 가 읽는 원본: free -b 의 total = MemTotal × 1024)
#  <배포판>.free-<옵션>.txt : free -b / -k / -m / -h / -w / -t (busybox 는 -b -k -m -h 만)
#  <배포판>.version.txt     : free -V (busybox 는 busybox 첫 줄)
#  컨테이너에 --memory 512m 를 주어도 free 는 호스트(Docker VM) 메모리를 보인다: limit.txt 에 cgroup 한도
# 사용: sh tests/fixtures/linuxmem/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt *.meminfo
for img in debian:bookworm ubuntu:20.04 ubuntu:24.04 rockylinux:9 centos:7 alpine:3.20 busybox:1.36; do
  name=$(echo $img | tr ':' '-')
  docker run --rm --memory 512m -e N=$name -e U="$(id -u):$(id -g)" -v "$(pwd)":/w $img sh -c '
    # debian·rockylinux 기본 이미지에는 free 가 없다 (procps 를 깐다)
    command -v free >/dev/null || { command -v apt-get >/dev/null && apt-get update -qq >/dev/null && apt-get install -y -qq procps >/dev/null; } || true
    command -v free >/dev/null || { command -v dnf >/dev/null && dnf install -y -q procps-ng >/dev/null; } || true
    cat /proc/meminfo > /w/$N.meminfo
    if free -V >/dev/null 2>&1; then
      free -V > /w/$N.version.txt 2>&1
      for o in b k m h w t; do free -$o > /w/$N.free-$o.txt 2>&1; done
    else
      busybox 2>&1 | head -1 > /w/$N.version.txt
      for o in b k m h; do free -$o > /w/$N.free-$o.txt 2>&1 || true; done
    fi
    cat /sys/fs/cgroup/memory.max 2>/dev/null > /w/$N.limit.txt || cat /sys/fs/cgroup/memory/memory.limit_in_bytes > /w/$N.limit.txt 2>/dev/null || true
    chown $U /w/$N.*'
done
