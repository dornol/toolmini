#!/bin/sh
# /gclog 의 jcmd GC.heap_info 읽기 정답: 실제 jcmd 출력. JDK 11·17·21·25 × GC (Serial·Parallel·G1·ZGC·Shenandoah, JDK 21+ 는 세대 ZGC 도)
#  <JDK>-<GC>.txt   : jcmd <pid> GC.heap_info (부하: ../jstat/Load.java steady, -Xmx256m)
#  <JDK>-<GC>-leak.txt : Serial·Parallel·G1 에 누수 부하(-Xmx64m)로 Old 를 약 88% 채운 뒤
#  <JDK>-<GC>.flags : 같은 JVM 의 jcmd <pid> VM.flags -all 에서 MaxHeapSize·Use*GC·ZGenerational (정답의 최대 힙·GC)
#  JDK 25 의 GC.heap_info 에는 Metaspace 줄이 없다 (VM.metaspace 로 옮겨짐)
# 사용: sh tests/fixtures/heapinfo/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt *.flags *.unsupported
for V in 11 17 21 25; do
  docker run --rm -e V=$V -e U="$(id -u):$(id -g)" -v "$(pwd)":/w -v "$(pwd)/../jstat/Load.java":/src/Load.java:ro -w /tmp eclipse-temurin:$V-jdk sh -c '
    cp /src/Load.java . && javac Load.java
    gcs="Serial Parallel G1 Z Shenandoah"
    [ $V -ge 21 ] && gcs="$gcs ZGen"
    for gc in $gcs; do
      # Z: 세대 없는 ZGC (21 은 기본값, 25 에는 없음, 11 은 aarch64 빌드에 없어 「not supported」), ZGen: 세대 ZGC (21~24 는 -XX:+ZGenerational, 25 는 이것뿐)
      case $gc in
        Z) [ $V = 25 ] || [ $V = 11 ] && continue; opt="-XX:+UseZGC" ;;
        ZGen) opt="-XX:+UseZGC"; [ $V -lt 25 ] && opt="$opt -XX:+ZGenerational" ;;
        *) opt="-XX:+Use${gc}GC" ;;
      esac
      java -Xmx256m $opt -XX:+ExitOnOutOfMemoryError -cp . Load steady > /tmp/out.txt 2>&1 &
      pid=$!
      sleep 2
      if kill -0 $pid 2>/dev/null; then
        timeout 20 jcmd $pid GC.heap_info > /w/$V-$gc.txt 2>&1 || true
        timeout 20 jcmd $pid VM.flags -all 2>/dev/null | grep -E " MaxHeapSize | Use(Serial|Parallel|G1|Z|Shenandoah)GC | ZGenerational " > /w/$V-$gc.flags || true
        kill $pid
      else
        cat /tmp/out.txt > /w/$V-$gc.unsupported
      fi
      wait $pid 2>/dev/null || true
    done
    # 누수 부하(-Xmx64m, 128KB 덩어리를 정한 수만큼 붙잡고 멈춤)를 6초 돌린 뒤: Old 가 약 88% 찬 모습
    # 덩어리 수: Serial·Parallel 은 Old 예약 약 43MB 의 88%. G1 은 1MB 영역에 128KB 덩어리가 7개씩만 들어가 400개로 힙의 약 90% (435개면 OOM)
    for gc in Serial Parallel G1; do
      n=305; [ $gc = Parallel ] && n=310; [ $gc = G1 ] && n=400
      java -Xmx64m -XX:+Use${gc}GC -XX:+ExitOnOutOfMemoryError -cp . Load leak $n > /dev/null 2>&1 &
      pid=$!
      sleep 6
      timeout 20 jcmd $pid GC.heap_info > /w/$V-$gc-leak.txt 2>&1 || true
      timeout 20 jcmd $pid VM.flags -all 2>/dev/null | grep -E " MaxHeapSize | Use(Serial|Parallel|G1|Z|Shenandoah)GC | ZGenerational " > /w/$V-$gc-leak.flags || true
      kill $pid 2>/dev/null || true
      wait $pid 2>/dev/null || true
    done
    chown $U /w/*'
done
