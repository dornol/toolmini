#!/bin/sh
# /server-tools 프로세스 상세 탭의 정답: 실제 /proc/<pid>/status 와 같은 순간에 센 답
#  threads: Temurin 21 이 스레드 500개를 띄우고 잠듦 (--cpuset-cpus 0 으로 CPU 하나에 묶음)
#           CPU 하나에 묶인 JVM 이 고르는 GC 는 threads.gc.txt (SerialGC)
#  idle   : Temurin 21 이 아무것도 안 하고 잠듦 (CPU 묶지 않음)
#  zombie : python 부모가 자식을 거두지 않음 → 자식의 status (State: Z)
#  (문맥 전환 수는 프로세스가 아니라 메인 스레드 하나의 값이라 — 바쁜 스레드 넷이어도 잠든 메인은 몇 번뿐 — 경우로 두지 않는다)
#  <경우>.status.txt · <경우>.answer.txt (task 수 · nproc · Cpus_allowed_list 를 /proc 와 nproc 로)
# 이 폴더를 컨테이너에 마운트하지 않고 표준 출력으로 받아 나눈다
# 사용: sh tests/fixtures/procstatus/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
DUMP='echo "@@@ status.txt"; cat /proc/$pid/status
echo "@@@ answer.txt"; echo "answer tasks $(ls /proc/$pid/task | wc -l)"; echo "answer nproc $(nproc)"; echo "answer pid $pid"'
run() { # 이름 이미지 옵션 일(끝에 pid 를 정함)
  docker run --rm -e SRC="$SRC" $3 "$2" sh -c "$4
$DUMP" > "$1.all"
  awk -v n="$1" '/^@@@ /{f=n"."$2; next} f!="" {print > f}' "$1.all"
  rm -f -- "$1.all"
}
# Java 소스는 따옴표가 sh -c 를 끊지 않게 환경 변수로 넘긴다
SRC='public class T { public static void main(String[] a) throws Exception { int n = Integer.parseInt(a[0]); for (int i = 0; i < n; i++) { Thread t = new Thread(() -> { try { Thread.sleep(600000); } catch (InterruptedException e) {} }); t.setDaemon(true); t.start(); } Thread.sleep(600000); } }'
JAVA='cd /tmp && printf "%s" "$SRC" > T.java'
run threads eclipse-temurin:21-jdk "--cpuset-cpus 0" "$JAVA; java T.java 500 & pid=\$!; sleep 6; echo '@@@ gc.txt'; java -XX:+PrintFlagsFinal -version 2>/dev/null | grep -E ' Use(Serial|G1)GC '"
run idle eclipse-temurin:21-jdk "" "$JAVA; java T.java 0 & pid=\$!; sleep 6"
run zombie python:3.12-alpine "" 'python3 -c "
import os, time
if os.fork() == 0: os._exit(3)
time.sleep(60)
" & sleep 1; pid=$(for p in /proc/[0-9]*; do grep -q "^State:.*Z" $p/status 2>/dev/null && basename $p; done | head -1)'
