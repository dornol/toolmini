#!/bin/sh
# /server-tools 디스크 탭의 정답: 실제 df. GNU coreutils (debian·ubuntu 20.04·rocky 9·centos 7) 와 BusyBox (alpine·busybox)
#  <배포판>.df-<옵션>.txt : df -h / -hT / -i / -P / -B1 / df (옵션 없음 = 1K 블록)
#  <배포판>.statfs.txt   : 같은 마운트들의 stat -f「이름 블록크기 전체 남음 쓸수있음 inode전체 inode남음」: df 가 읽는 statvfs 값
#  마운트: /full (tmpfs 10MiB 를 9800KiB 채움 → 96%), /inodes (tmpfs inode 200개 중 190개 → 96%), /half (tmpfs 64MiB 절반)
#  이 폴더를 컨테이너에 마운트하지 않는다: 마운트하면 그 마운트로 이 기계의 디스크 크기·사용량이 찍힌다. 출력은 표준 출력으로 받아 나눈다
#  (그래도 / 는 Docker VM 의 디스크)
# 사용: sh tests/fixtures/df/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
for img in debian:bookworm ubuntu:20.04 rockylinux:9 centos:7 alpine:3.20 busybox:1.36; do
  name=$(echo $img | tr ':' '-')
  docker run --rm --tmpfs /full:size=10m --tmpfs /inodes:size=8m,nr_inodes=200 --tmpfs /half:size=64m $img sh -c '
    dd if=/dev/zero of=/full/f bs=1024 count=9800 2>/dev/null
    i=0; while [ $i -lt 190 ]; do : > /inodes/f$i; i=$((i+1)); done
    dd if=/dev/zero of=/half/f bs=1024 count=32768 2>/dev/null
    for o in h hT i P B1 none; do
      echo "@@@ df-$o"
      if [ $o = none ]; then df 2>&1 || true; else df -$o 2>&1 || true; fi
    done
    echo "@@@ statfs"
    for m in / /full /inodes /half; do stat -f -c "%n %S %b %f %a %c %d" $m; done' > "$name.all"
  awk -v n="$name" '/^@@@ /{f=n"."$2".txt"; next} {print > f}' "$name.all"
  rm -f -- "$name.all"
done
