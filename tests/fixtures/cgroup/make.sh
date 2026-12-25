#!/bin/sh
# /server-tools 컨테이너 한도 탭의 정답: 한도를 건 컨테이너 안에서 일을 일으킨 뒤의 /sys/fs/cgroup (cgroup v2)
#  경우 (docker run 옵션 → 일으킨 일)
#   throttle: --cpus 0.5 → 바쁜 스레드 셋을 12초 (CPU 쓰로틀링, cpu.pressure 의 avg10 이 오를 만큼)
#   oom     : --memory 64m --memory-swap 64m → 자식 프로세스가 200MB 를 잡다 OOM killer 에 죽음 (부모는 살아 찍음)
#   pids    : --pids-limit 40 → sleep 을 80개 띄우려다 fork 실패
#   clean   : --memory 512m --cpus 2 → 아무 일 없음
#   nolimit : 한도 없음
#   java    : --memory 1g --cpus 1.5 → JVM(Temurin 21) 이 본 한도 (java -XshowSettings:system) 와 기본 최대 힙·고른 GC (SerialGC)
#   java-big: --memory 4g --cpus 2 → 같은 것 (G1)
#  <경우>.grep.txt (grep . 로 파일 이름과 같이) · <경우>.cpu.stat.txt · <경우>.memory.events.txt (cat 하나) · <경우>.answer.txt
#  <경우>.proc-pressure.txt: 호스트 전체의 /proc/pressure (그때 이 컴퓨터가 얼마나 바빴나에 따라 달라 값은 시험하지 않고 읽히는지만)
# 이 폴더를 컨테이너에 마운트하지 않고 표준 출력으로 받아 나눈다. 호스트·Docker VM 설정은 건드리지 않는다
# 사용: sh tests/fixtures/cgroup/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
FILES="cpu.max cpu.stat cpu.pressure memory.pressure io.pressure memory.max memory.high memory.current memory.peak memory.events memory.stat memory.swap.max pids.max pids.current pids.events"
DUMP='cd /sys/fs/cgroup
echo "@@@ grep.txt"; for f in '"$FILES"'; do [ -e $f ] && grep -H . /sys/fs/cgroup/$f; done
echo "@@@ cpu.stat.txt"; cat cpu.stat
echo "@@@ memory.events.txt"; cat memory.events
echo "@@@ proc-pressure.txt"; grep -H . /proc/pressure/cpu /proc/pressure/memory /proc/pressure/io'
run() { # 이름 이미지 옵션 일
  docker run --rm $3 "$2" sh -c "$4
$DUMP" > "$1.all"
  awk -v n="$1" '/^@@@ /{f=n"."$2; next} f!="" {print > f}' "$1.all"
  rm -f -- "$1.all"
}
PY=python:3.12-alpine
run throttle $PY "--cpus 0.5" 'python3 -c "
import threading, time
def spin():
    t = time.time() + 12
    while time.time() < t: pass
ts = [threading.Thread(target=spin) for _ in range(3)]
[t.start() for t in ts]; [t.join() for t in ts]
" ; { echo "@@@ answer.txt"; echo "answer cpus 0.5"; }'
run oom $PY "--memory 64m --memory-swap 64m" 'python3 -c "a = bytearray(200 << 20)" 2>/dev/null; rc=$?; { echo "@@@ answer.txt"; echo "answer limit $((64 << 20))"; echo "answer child_rc $rc"; }'
# 한도에 닿은 채로는 cat·grep 도 fork 를 못 하고 ash 는 fork 에 실패하면 끝나 버려서, python 으로 띄우고 실패를 센 뒤 모두 끄고 찍는다 (pids.events 의 max 는 남는다)
run pids $PY "--pids-limit 40" 'python3 -c "
import os, signal
kids, failed = [], 0
for _ in range(80):
    try:
        pid = os.fork()
    except OSError:
        failed += 1
        continue
    if pid == 0:
        signal.pause()
    kids.append(pid)
for k in kids:
    os.kill(k, signal.SIGKILL); os.waitpid(k, 0)
print(\"@@@ answer.txt\"); print(\"answer limit 40\"); print(\"answer started\", len(kids)); print(\"answer failed\", failed)
"'
run clean $PY "--memory 512m --cpus 2" '{ echo "@@@ answer.txt"; echo "answer limit $((512 << 20))"; echo "answer cpus 2"; }'
run nolimit $PY "" '{ echo "@@@ answer.txt"; echo "answer limit max"; }'
run java eclipse-temurin:21-jre "--memory 1g --cpus 1.5" '{ echo "@@@ answer.txt"; java -XshowSettings:system -XX:+PrintFlagsFinal -version 2>&1 | grep -E "Effective CPU Count|Memory Limit| MaxHeapSize | Use(Serial|G1|Parallel)GC " | sed "s/^ */answer /"; }'
# 한도가 넉넉하면 (CPU 2개 이상·메모리 1792MB 이상) G1
run java-big eclipse-temurin:21-jre "--memory 4g --cpus 2" '{ echo "@@@ answer.txt"; java -XshowSettings:system -XX:+PrintFlagsFinal -version 2>&1 | grep -E "Effective CPU Count|Memory Limit| MaxHeapSize | Use(Serial|G1|Parallel)GC " | sed "s/^ */answer /"; }'
