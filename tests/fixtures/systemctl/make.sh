#!/bin/sh
# /server-tools systemd 상태 읽기 정답: 컨테이너에 systemd 를 PID 1 로 띄우고(privileged) units.sh 로 서비스 상태 열네 가지를 만들어
# systemctl status 를 찍는다. 배포판마다 systemd 판이 다르다 (rocky 9 = 252, debian 12 = 252, ubuntu 24.04 = 255, debian 13 = 257).
# centos 7 (219) 은 cgroup v2 호스트(Docker Desktop·요즘 리눅스)에서 PID 1 로 뜨지 않아 뺐다
#  <배포판>.<경우>.txt       : systemctl status (색 없이, 저널 10줄)
#  <배포판>.<경우>.rc.txt    : 그 종료 코드 (0 = active, 3 = 멈춤·실패, 4 = 없음)
#  <배포판>.<경우>.show.txt  : 정답 — systemctl show 의 ActiveState·SubState·Result·ExecMainCode·ExecMainStatus·NRestarts·UnitFileState·MemoryMax
#  경우: ok(돌고 있음) crash(exit 3 을 되풀이해 start limit) restarting(60초 뒤 다시 시작 대기) oom(MemoryMax=16M 에서 OOM)
#        stopped(멈춤) noexec(실행 파일 없음 203/EXEC) nouser(사용자 없음 217/USER) timeout(Type=notify 인데 알리지 않음)
#        killed(kill -9) enabled(enable 한 것) disabled([Install] 은 있는데 enable 안 함)
#        term143(JVM 처럼 SIGTERM 에 143 으로 끝남 → stop 하면 failed)
#        changed(돌고 있는 동안 유닛 파일을 고치고 daemon-reload 안 함) nope(없는 유닛) many(둘을 한 번에)
# 사용: sh tests/fixtures/systemctl/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.*.txt
UNITS=$(cat units.sh)
one() { # $1 이름, $2 이미지, $3 systemd 설치, $4 init 경로
  name=$1
  img=tm-systemctl-$name
  printf 'FROM %s\nRUN %s\nCMD ["%s"]\n' "$2" "$3" "$4" | docker build -q -t "$img" - >/dev/null
  id=$(docker run -d --privileged --cgroupns=private --tmpfs /run --tmpfs /run/lock "$img")
  for i in $(seq 1 30); do st=$(docker exec "$id" systemctl is-system-running 2>/dev/null || true); case "$st" in running|degraded) break ;; esac; sleep 1; done
  docker exec "$id" sh -c "$UNITS" | awk -v p="$name" '/^@@@ / { f = p "." $2 ".txt"; next } f != "" { print > f }'
  docker rm -f "$id" >/dev/null
}
one debian-12 debian:12 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq systemd systemd-sysv procps >/dev/null' /sbin/init
one debian-13 debian:13 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq systemd systemd-sysv procps >/dev/null' /sbin/init
one ubuntu-24.04 ubuntu:24.04 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq systemd systemd-sysv procps >/dev/null' /sbin/init
one rocky-9 rockylinux:9 'dnf install -y -q systemd procps-ng >/dev/null' /usr/sbin/init
for f in *.version.txt; do echo "$f: $(cat "$f")"; done
