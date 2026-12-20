#!/bin/sh
# jvm.ts ergonomics() 기준값: eclipse-temurin 17·21·25 JRE 를 메모리·CPU 제한과 옵션별로 띄워 -XX:+PrintFlagsFinal 로 본 값.
# 결과: ergo.txt·ergo-versions.txt (한 줄: jdk|메모리|cpus|옵션|MaxHeapSize|InitialHeapSize|GC|UseCompressedOops|실효 CPU 수), 첫 줄에 Docker 호스트(VM) 메모리·CPU
# 사용: sh tests/fixtures/jvm-mem/make-ergo.sh [출력 폴더]
set -e
cd "$(dirname "$0")"
OUT=$(cd "${1:-.}" && pwd)
F="$OUT/ergo.txt"
: > "$OUT/ergo-versions.txt"
echo "# host $(docker info --format '{{.MemTotal}} {{.NCPU}}')" > "$F"
one() { # jdk mem cpus opts
  a=""; [ "$2" = - ] || a="$a -m $2"; [ "$3" = - ] || a="$a --cpus $3"
  r=$(docker run --rm $a eclipse-temurin:$1-jre sh -c "java $4 -XX:+PrintFlagsFinal -XshowSettings:system -version 2>&1")
  v() { echo "$r" | awk -v k="$1" '$2 == k { print $4 }'; }
  gc=Serial; [ "$(v UseG1GC)" = true ] && gc=G1; [ "$(v UseParallelGC)" = true ] && gc=Parallel; [ "$(v UseZGC)" = true ] && gc=Z
  cpu=$(echo "$r" | awk -F': ' '/Effective CPU Count/ { print $2 }')
  [ -n "$cpu" ] || cpu=$(echo "$r" | awk '/List of Processors, [0-9]+ total/ { print $4 }' | tr -d ,)
  echo "$1|$2|$3|$4|$(v MaxHeapSize)|$(v InitialHeapSize)|$gc|$(v UseCompressedOops)|$cpu" >> "$F"
}
for j in 17 21 25; do
  docker pull -q eclipse-temurin:$j-jre >/dev/null
  docker run --rm eclipse-temurin:$j-jre java -version 2>&1 | sed -n 2p >> "$OUT/ergo-versions.txt"
  for m in 256m 512m 1g 1791m 1792m 2g 4g -; do for c in 1 1.5 4 -; do one $j $m $c ""; done; done
  one $j 1g 2 -XX:MaxRAMPercentage=75
  one $j 4g 2 -XX:MaxRAMPercentage=75
  one $j 256m 2 -XX:MinRAMPercentage=80
  one $j 2g 2 -XX:InitialRAMPercentage=50
  one $j 2g 2 -XX:+UseZGC
  one $j 2g 2 -XX:+UseParallelGC
  one $j 1g 1 -XX:+UseG1GC
  one $j 64g 2 ""
  one $j - - -XX:MaxRAMPercentage=90
done
wc -l "$F"
