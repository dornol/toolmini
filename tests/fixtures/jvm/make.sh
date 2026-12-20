#!/bin/sh
# 스택트레이스·스레드 덤프 분석(jvmtrace.ts) 시험 자료: Temurin JDK 8·11·17·21·25 로 src/ 의 프로그램을 돌려 남긴 실제 출력.
#   trace-<상황>.txt : printStackTrace·잡히지 않은 예외 (causes·suppressed·circular·multiline·uncaught·soe·proxy) 와 logback 로그 (logback)
#   dump-busy-{jstack,jcmd,kill3}.txt : 모니터 경합·wait·sleep·유휴 풀·소켓 읽기·CPU 스레드. kill3 은 kill -3 두 번(덤프 둘 + 힙 요약)
#   dump-deadlock-{jstack,kill3}.txt : synchronized 교착 + ReentrantLock 교착
#   dump-virtual-{text,json}.txt (21·25) : 가상 스레드, jcmd Thread.dump_to_file
# 패키지(com.acme.*)·이름은 시험용. 결과: tests/fixtures/jvm/<JDK>-<이름>.txt, versions.txt
# 사용: sh tests/fixtures/jvm/make.sh [JDK 버전…]
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
JDKS=${*:-8 11 17 21 25}
M=https://repo1.maven.org/maven2
mkdir -p jars
for j in org/slf4j/slf4j-api/2.0.16/slf4j-api-2.0.16.jar ch/qos/logback/logback-classic/1.3.15/logback-classic-1.3.15.jar ch/qos/logback/logback-core/1.3.15/logback-core-1.3.15.jar; do
  [ -f "jars/$(basename $j)" ] || curl -fsSL -o "jars/$(basename $j)" "$M/$j"
done
: > versions.txt
for v in $JDKS; do
  echo "JDK $v"
  rm -f "$OUT"/$v-*.txt
  docker run --rm -e LANG=C.UTF-8 -e V=$v -v "$OUT":/o eclipse-temurin:$v-jdk sh -ec '
    cd /tmp && mkdir -p out && cp /o/src/logback.xml out/
    J="-Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -Duser.language=ko"
    CP="out:/o/jars/*"
    javac -encoding UTF-8 -g -nowarn -d out -cp "$CP" /o/src/Trace.java /o/src/Dump.java
    [ "$V" -ge 21 ] && javac -encoding UTF-8 -g -d out /o/src/VDump.java
    for s in causes suppressed circular multiline uncaught soe proxy logback; do java $J -cp "$CP" com.acme.order.Trace $s > /o/$V-trace-$s.txt 2>&1 || true; done
    ready() { for i in $(seq 1 100); do grep -q READY "$1" && return 0; sleep 0.1; done; return 1; }
    java $J -cp out com.acme.app.Dump busy > /tmp/busy.out 2>&1 & p=$!
    ready /tmp/busy.out; sleep 1
    jstack -l $p > /o/$V-dump-busy-jstack.txt
    jcmd $p Thread.print -l > /o/$V-dump-busy-jcmd.txt
    kill -3 $p; sleep 1; kill -3 $p; sleep 1
    grep -v "^READY$" /tmp/busy.out > /o/$V-dump-busy-kill3.txt
    kill $p
    java $J -cp out com.acme.app.Dump deadlock > /tmp/dl.out 2>&1 & p=$!
    ready /tmp/dl.out; sleep 1
    jstack -l $p > /o/$V-dump-deadlock-jstack.txt
    kill -3 $p; sleep 1
    grep -v "^READY$" /tmp/dl.out > /o/$V-dump-deadlock-kill3.txt
    kill $p
    if [ "$V" -ge 21 ]; then
      java $J -cp out com.acme.app.VDump > /tmp/v.out 2>&1 & p=$!
      ready /tmp/v.out; sleep 1
      jcmd $p Thread.dump_to_file -format=text /tmp/vt.txt >/dev/null && cp /tmp/vt.txt /o/$V-dump-virtual-text.txt
      jcmd $p Thread.dump_to_file -format=json /tmp/vt.json >/dev/null && cp /tmp/vt.json /o/$V-dump-virtual-json.txt
      kill $p
    fi
    echo "$V: $(java -version 2>&1 | head -2 | tail -1)" >> /o/versions.txt
    chown -R $(stat -c %u /o) /o'
done
ls "$OUT"/*.txt | wc -l
