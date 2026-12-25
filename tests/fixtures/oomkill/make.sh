#!/bin/sh
# /server-tools 의 OOM killer 로그 읽기 정답: 메모리 한도(--memory)를 건 컨테이너에서 커널 OOM killer 가 프로세스를 죽인 뒤의 커널 로그.
# 컨테이너 한도(memcg)의 OOM 이라 「Tasks state」 에는 그 컨테이너 프로세스만 나온다. 그 컨테이너의 블록만 잘라 낸다
#  <경우>.dmesg.txt    : dmesg 에서 「… invoked oom-killer」 부터 「Killed process」 (+ oom_reaper) 까지
#  <경우>.dmesg-T.txt  : 같은 블록을 dmesg -T (사람이 읽는 시각) 로
#  <경우>.state.txt    : 정답 — docker inspect 의 OOMKilled·ExitCode 와 걸어 둔 한도(바이트), 죽어야 하는 프로세스 이름
#  경우: tail(/dev/zero 를 읽어 메모리를 먹음, 32MiB), multi(sh·sleep·tail 셋 중 tail), swap(한도 32MiB·스왑 포함 64MiB),
#        java-xmx(-Xmx1g 인데 한도 256MiB), java-default(-Xmx 없이 256MiB: JVM 이 한도의 1/4 로 힙을 잡아 커널이 아니라 Java 가 OutOfMemoryError → 블록 없음)
# 사용: sh tests/fixtures/oomkill/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
block() { # $1 컨테이너 id, $2 dmesg 옵션 → 그 컨테이너의 마지막 OOM 블록
  docker run --rm --privileged debian:12 dmesg $2 | awk -v id="$1" '
    /invoked oom-killer:/ { n = 0; delete b }
    { b[++n] = $0 }
    /oom-kill:constraint=/ && index($0, id) { hit = 1 }
    hit && /Killed process/ { for (i = 1; i <= n; i++) out[i] = b[i]; m = n; hit = 0; want_reaper = 1; next }
    want_reaper && /oom_reaper: reaped process/ { out[++m] = $0; want_reaper = 0 }
    END { for (i = 1; i <= m; i++) print out[i] }'
}
run() { # $1 이름, $2 죽어야 하는 프로세스, $3 한도, $4 스왑 포함 한도, $5 이미지, 나머지: 명령
  name=$1 victim=$2 mem=$3 swap=$4 img=$5; shift 5
  id=$(docker run -d --memory="$mem" --memory-swap="$swap" -v "$(pwd)/Hog.java":/src/Hog.java:ro "$img" "$@")
  docker wait "$id" >/dev/null
  echo "OOMKilled $(docker inspect -f '{{.State.OOMKilled}}' "$id")" > "$name.state.txt"
  echo "ExitCode $(docker inspect -f '{{.State.ExitCode}}' "$id")" >> "$name.state.txt"
  echo "Memory $(docker inspect -f '{{.HostConfig.Memory}}' "$id")" >> "$name.state.txt"
  echo "MemorySwap $(docker inspect -f '{{.HostConfig.MemorySwap}}' "$id")" >> "$name.state.txt"
  echo "Victim $victim" >> "$name.state.txt"
  docker logs "$id" 2>&1 | grep -m1 -o 'java.lang.OutOfMemoryError: [A-Za-z ]*' >> "$name.state.txt" || true
  block "$id" > "$name.dmesg.txt"
  block "$id" -T > "$name.dmesg-T.txt"
  docker rm "$id" >/dev/null
}
run tail tail 32m 32m alpine:3.20 sh -c 'tail /dev/zero'
run multi tail 32m 32m alpine:3.20 sh -c 'sleep 1000 & sleep 1000 & tail /dev/zero'
run swap tail 32m 64m alpine:3.20 sh -c 'tail /dev/zero'
run java-xmx java 256m 256m eclipse-temurin:21-jdk java -Xmx1g /src/Hog.java
run java-default java 256m 256m eclipse-temurin:21-jdk java /src/Hog.java
