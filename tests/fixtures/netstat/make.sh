#!/bin/sh
# /server-tools 의 TCP 통계 읽기 정답: 경우마다 새 컨테이너(= 새 네트워크 이름공간, 카운터 0)에서 tcp.py 로 일을 일으킨 뒤 찍은
#  <배포판>.<경우>.netstat-s.txt : netstat -s (net-tools)
#  <배포판>.<경우>.nstat.txt     : nstat -az (iproute2)
#  <배포판>.<경우>.proc.txt      : cat /proc/net/snmp /proc/net/netstat (커널이 가진 값 그대로 = 정답)
#  <배포판>.<경우>.answer.txt    : tcp.py 가 일으킨 일 (answer <이름> <수>)
#  <배포판>.<경우>.before.*.txt  : tcp.py 를 돌리기 직전 (패키지 설치로 쌓인 값: 뒤에서 빼면 시나리오만 남는다 = 「이전 스냅숏과 비교」 정답)
#  <배포판>.version.txt          : netstat -V · ip -V
#  경우: clean(정상) · overflow(backlog 1, accept 안 함, 연결 30) · abort(읽지 않고 close 10번) · loss(lo 를 MTU 1500 으로, 연결을 맺은 뒤 netem 손실 20%, 1MB)
# NET_ADMIN 은 그 컨테이너의 이름공간에만 tc 를 걸려고 (호스트는 그대로). tcp.py 만 읽기 전용으로 넘기고 출력은 표준 출력으로 받아 나눈다
# 사용: sh tests/fixtures/netstat/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
while read -r name img setup; do
  for c in clean overflow abort loss; do
   # 손실을 건 경우는 재전송 대기가 길게 늘어 시간 안에 못 끝날 때가 있다: answer 가 나올 때까지 세 번까지
   for try in 1 2 3; do
    docker run --rm --cap-add NET_ADMIN -e DEBIAN_FRONTEND=noninteractive -e INSTALL="$setup" -v "$(pwd)/tcp.py":/src/tcp.py:ro "$img" sh -c "{ eval \"\$INSTALL\"; } >/dev/null 2>&1
      command -v nstat >/dev/null && command -v netstat >/dev/null && command -v python3 >/dev/null || { echo missing tools >&2; exit 1; }
      if [ $c = loss ]; then ip link set dev lo mtu 1500 || exit 1; fi
      echo '@@@ $c.before.nstat.txt'; nstat -az
      echo '@@@ $c.before.netstat-s.txt'; netstat -s
      echo '@@@ $c.answer.txt'; timeout 300 python3 /src/tcp.py $c | grep '^answer'
      echo '@@@ $c.netstat-s.txt'; netstat -s
      echo '@@@ $c.nstat.txt'; nstat -az
      echo '@@@ $c.proc.txt'; cat /proc/net/snmp /proc/net/netstat
      echo '@@@ version.txt'; netstat -V 2>&1 | head -1; ip -V" > "$name.all"
    awk -v n="$name" '/^@@@ /{f=n"."$2; next} f!="" {print > f}' "$name.all"
    rm -f -- "$name.all"
    [ -s "$name.$c.answer.txt" ] && break
    [ "$try" = 3 ] && { echo "$name $c: answer 없음" >&2; exit 1; }
   done
  done
done <<LIST
debian-12 debian:12 apt-get update && apt-get install -y iproute2 net-tools python3-minimal
ubuntu-24.04 ubuntu:24.04 apt-get update && apt-get install -y iproute2 net-tools python3-minimal
rocky-9 rockylinux:9 dnf install -y iproute iproute-tc net-tools python3
alpine-3.20 alpine:3.20 apk add iproute2 iproute2-tc net-tools python3
amazonlinux-2 amazonlinux:2 yum install -y iproute iproute-tc net-tools python3
LIST
