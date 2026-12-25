#!/bin/sh
# /gclog jstat 탭의 정답: 실제 jstat 출력. JDK 8·17·21·25 × GC (Serial·Parallel·G1) × 부하 (leak: OldGen 이 계속 차고 Full GC 뒤에도 안 줄어듦, steady: 버리는 객체만)
#  <JDK>-<GC>-<부하>.gcutil.txt : jstat -gcutil -t <pid> 250 24 (Timestamp 열 포함)
#  <JDK>-<GC>-<부하>.gc.txt     : 같은 때 jstat -gc <pid> 250 24 (KB 크기)
#  -Xmx64m. leak 은 6초 동안 약 40MB 를 붙잡아 OutOfMemoryError 전에 다 잰다 (그래도 멈추면 jstat 은 20초에 끊고, JVM 은 OOM 에 바로 끝남). Load.java 가 부하
# 사용: sh tests/fixtures/jstat/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
for V in 8 17 21 25; do
  docker run --rm -e V=$V -e U="$(id -u):$(id -g)" -v "$(pwd)":/w -w /tmp eclipse-temurin:$V-jdk sh -c '
    cp /w/Load.java . && javac Load.java
    java -version 2>&1 | head -1 > /w/jdk-$V-version.txt
    for gc in Serial Parallel G1; do
      for load in leak steady; do
        java -Xmx64m -XX:+Use${gc}GC -XX:+ExitOnOutOfMemoryError -cp . Load $load > /dev/null 2>&1 &
        pid=$!
        sleep 1
        timeout 20 jstat -gcutil -t $pid 250 24 > /w/$V-$gc-$load.gcutil.txt 2>&1 &
        j=$!
        timeout 20 jstat -gc $pid 250 24 > /w/$V-$gc-$load.gc.txt 2>&1 || true
        wait $j || true
        kill $pid 2>/dev/null || true
      done
    done
    chown $U /w/*.txt'
done
