#!/bin/sh
# /gclog 의 jcmd VM.native_memory 읽기 정답: 실제 NMT 출력. JDK 11·17·21·25 × G1·Serial (+ 25 는 ZGC)
#  부하 Load.java: 스레드 50개 + direct ByteBuffer 64MiB (정답: Thread 의 threads # ≥ 50, Other ≥ 64MiB), -Xmx256m
#  <JDK>-<GC>.summary.txt     : jcmd <pid> VM.native_memory summary
#  <JDK>-<GC>.summary-mb.txt  : jcmd <pid> VM.native_memory summary scale=MB
#  <JDK>-<GC>.flags           : 같은 JVM 의 VM.flags -all 에서 MaxHeapSize
# 이 폴더를 마운트하지 않고 Load.java 만 읽기 전용으로 넘기고, 출력은 표준 출력으로 받아 나눈다
# 사용: sh tests/fixtures/nmt/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt *.flags
for V in 11 17 21 25; do
  gcs="G1 Serial"; [ $V = 25 ] && gcs="G1 Serial Z"
  for gc in $gcs; do
    name="$V-$gc"
    docker run --rm -v "$(pwd)/Load.java":/src/Load.java:ro eclipse-temurin:$V-jdk sh -c "
      cd /tmp && cp /src/Load.java . && javac Load.java
      java -Xmx256m -XX:+Use${gc}GC -XX:NativeMemoryTracking=summary -cp . Load > out.txt 2>&1 &
      pid=\$!
      i=0; while ! grep -q ready out.txt && [ \$i -lt 60 ]; do sleep 0.5; i=\$((i+1)); done
      echo '@@@ summary.txt'; jcmd \$pid VM.native_memory summary
      echo '@@@ summary-mb.txt'; jcmd \$pid VM.native_memory summary scale=MB
      echo '@@@ flags'; jcmd \$pid VM.flags -all | grep -E ' MaxHeapSize | Use(Serial|G1|Z)GC '
      kill \$pid" > "$name.all"
    awk -v n="$name" '/^@@@ /{f=n"."$2; next} {print > f}' "$name.all"
    rm -f -- "$name.all"
  done
done
