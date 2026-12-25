#!/bin/sh
# /docker JVM 메모리 탭이 읽는 「java -XshowSettings:… -version」 출력의 정답 (옵션을 둘 주면 마지막 것만 찍혀 셋을 따로).
#  <JDK>-<이름>.<vm|system|all>.txt : 그 컨테이너 한도로 띄운 출력 (vm 은 최대 힙, system 은 cgroup 한도, all 은 둘 다와 속성 전부),  <JDK>-<이름>.flags : 같은 한도의 -XX:+PrintFlagsFinal 중 MaxHeapSize·ActiveProcessorCount·UseG1GC·UseSerialGC
#  한도: mem1g-cpu1 (--memory 1g --cpus 1), mem2g-cpu2, mem512m (CPU 제한 없음), cpu1_5 (--cpus 1.5, 메모리 제한 없음), none
# 사용: sh tests/fixtures/showsettings/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt *.flags
for V in 17 21 25; do
  while read name opts; do
    for k in vm system all; do docker run --rm $opts eclipse-temurin:$V-jre java -XshowSettings:$k -version > $V-$name.$k.txt 2>&1; done
    docker run --rm $opts eclipse-temurin:$V-jre java -XX:+PrintFlagsFinal -version 2>/dev/null | grep -E ' (MaxHeapSize|ActiveProcessorCount|UseG1GC|UseSerialGC) ' > $V-$name.flags
  done <<X
mem1g-cpu1 --memory 1g --cpus 1
mem2g-cpu2 --memory 2g --cpus 2
mem512m --memory 512m
cpu1_5 --cpus 1.5
none
X
done
docker info --format '{{.MemTotal}} {{.NCPU}} {{.CgroupVersion}}' > host.txt
