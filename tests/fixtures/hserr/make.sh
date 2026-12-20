#!/bin/sh
# hserr.ts 기준 자료: Temurin JDK 8·11·17·21·25 를 일부러 죽여 남긴 hs_err_pid*.log (logs/<jdk>-<상황>.log)
# 상황: unsafe(Unsafe 로 0번지 쓰기) jni(JNI 라이브러리 안 NULL 쓰기) heap(-XX:+CrashOnOutOfMemoryError) jit(JIT 코드 안 잘못된 주소 읽기)
#       container(--memory 512m --cpus 1.5 안에서 unsafe) threads(--pids-limit 로 GC 스레드 못 만듦, JDK 8·11) malloc(-XX:MallocLimit, JDK 21·25)
# 사용: sh tests/fixtures/hserr/make.sh [출력 폴더]
set -e
OUT=$(cd "${1:-.}" && pwd)
cd "$(dirname "$0")"
HERE=$(pwd)
mkdir -p "$OUT/logs"
: > "$OUT/versions.txt"
for j in 8 11 17 21 25; do
  img=eclipse-temurin:$j-jdk
  docker pull -q $img >/dev/null
  docker run --rm $img java -version 2>&1 | sed -n 2p | sed "s/^/$j: /" >> "$OUT/versions.txt"
  # 같은 이미지로 JNI 라이브러리와 Crash.class 를 만든다
  W=$(mktemp -d)
  docker run --rm -v "$HERE":/src:ro -v "$W":/work $img sh -ec '
    apt-get update -qq >/dev/null && apt-get install -y -qq gcc libc6-dev >/dev/null 2>&1
    gcc -shared -fPIC -O0 -I"$JAVA_HOME/include" -I"$JAVA_HOME/include/linux" -o /work/libcrash.so /src/crash.c
    javac -nowarn -XDignore.symbol.file -d /work /src/Crash.java 2>/dev/null'
  run() { # 이름 docker옵션 java옵션 모드
    name=$1; dopt=$2; jopt=$3; mode=$4
    rm -f "$W"/hs_err_*.log
    docker run --rm --hostname crash-lab -v "$W":/work -w /work $dopt $img sh -c "ulimit -c 0; java -XX:ErrorFile=/work/hs_err_%p.log $jopt -cp /work Crash $mode" >/dev/null 2>&1 || true
    f=$(ls "$W"/hs_err_*.log 2>/dev/null | head -1)
    if [ -n "$f" ]; then cp "$f" "$OUT/logs/$j-$name.log"; else echo "$j-$name: hs_err 없음" >&2; fi
  }
  run unsafe "" "" unsafe
  run jni "" "" jni
  run heap "" "-Xmx64m -XX:+CrashOnOutOfMemoryError" heap
  run jit "" "-XX:-TieredCompilation" jit
  run container "--memory 512m --cpus 1.5" "-XX:+UseG1GC -Xmx128m" unsafe
  # 시작할 때 GC 스레드를 못 만들게 (JDK 17 이상은 hs_err 없이 경고만 내고 끝나서 남지 않는다)
  run threads "--pids-limit=14" "-XX:+UseG1GC -XX:ParallelGCThreads=16 -XX:-UseDynamicNumberOfGCThreads" unsafe
  # malloc 실패: JDK 21 부터 있는 -XX:MallocLimit 의 oom 모드
  [ $j -ge 21 ] && run malloc "" "-XX:+UnlockDiagnosticVMOptions -XX:NativeMemoryTracking=summary -XX:MallocLimit=8m:oom" unsafe
  rm -rf "$W"
done
