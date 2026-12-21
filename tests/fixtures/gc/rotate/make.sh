#!/bin/sh
# GC 로그 회전 시험 자료: ../Gc.java 를 JDK 21(-Xlog 의 filecount·filesize)과 JDK 8(UseGCLogFileRotation)로
# 같은 폴더에서 두 번 돌려(재시작) JVM 이 실제로 남기는 회전 파일을 받는다.
#   j21/gc.log, gc.log.0 …   JDK 21: 시작할 때 있던 gc.log 를 번호 붙은 파일로 돌리고, 쓰는 중인 파일은 gc.log
#   j8/gc.log.0 … .current   JDK 8: 번호 파일을 돌아가며 쓰고 지금 쓰는 파일에 .current (다시 시작하면 앞 실행 파일을 덮어씀)
#   */order.txt              파일을 쓴 순서 (ls -tr): 시험이 정답 순서로 쓴다
# 필요: Docker (eclipse-temurin:21-jdk, 8-jdk). 사용: sh tests/fixtures/gc/rotate/make.sh [출력 폴더]
set -e
cd "$(dirname "$0")"
OUT=${1:-$(pwd)}
mkdir -p "$OUT/j21" "$OUT/j8"
rm -f "$OUT"/j21/* "$OUT"/j8/*
SRC=$(cd .. && pwd)
docker run --rm -v "$SRC":/src:ro -v "$OUT/j21":/o eclipse-temurin:21-jdk sh -c '
  cp /src/Gc.java /tmp && cd /tmp && javac Gc.java
  for run in 1 2; do java -Xmx128m -XX:+UseG1GC -Xlog:gc,gc+init:file=/o/gc.log:uptime,level,tags:filecount=8,filesize=16k -cp /tmp Gc 300 > /dev/null; done
  ls -tr /o > /o/order.txt; chmod 644 /o/*'
docker run --rm -v "$SRC":/src:ro -v "$OUT/j8":/o eclipse-temurin:8-jdk sh -c '
  cp /src/Gc.java /tmp && cd /tmp && javac Gc.java
  for run in 1 2; do java -Xmx256m -XX:+UseParallelGC -XX:+PrintGCDetails -XX:+PrintGCDateStamps -XX:+PrintGCTimeStamps -Xloggc:/o/gc.log -XX:+UseGCLogFileRotation -XX:NumberOfGCLogFiles=4 -XX:GCLogFileSize=16k -cp /tmp Gc 300 > /dev/null; done
  ls -tr /o > /o/order.txt; chmod 644 /o/*'
ls -la "$OUT"/j21 "$OUT"/j8
