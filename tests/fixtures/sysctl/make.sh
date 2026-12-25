#!/bin/sh
# /server-tools 커널 설정 탭의 정답: 실제 sysctl -a (procps-ng · busybox) 와 sysctl <키...>, 같은 순간의 /proc/sys 값
#  배포판 다섯 (debian-12 · ubuntu-24.04 · rocky-9 · alpine-3.20(busybox sysctl) · amazonlinux-2)
#  경우 둘 — docker run --sysctl 로 그 컨테이너의 네트워크 이름공간에만 건 값 (호스트·Docker VM 커널은 그대로)
#   bad : somaxconn 128 · tcp_max_syn_backlog 128 · 포트 범위 40000-41000 · keepalive 7200초
#   good: somaxconn 4096 · tcp_max_syn_backlog 4096 · 포트 범위 1024-65000 · keepalive 600초
#  <배포판>.<경우>.sysctl-a.txt · .sysctl-keys.txt · .answer.txt (키 값 줄, /proc/sys 에서 읽음) · <배포판>.version.txt
# 이 폴더를 컨테이너에 마운트하지 않고 표준 출력으로 받아 나눈다
# 사용: sh tests/fixtures/sysctl/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
KEYS="net.core.somaxconn net.ipv4.tcp_max_syn_backlog net.ipv4.ip_local_port_range net.ipv4.tcp_keepalive_time vm.swappiness vm.overcommit_memory vm.max_map_count fs.file-max"
while read -r name img setup; do
  for c in bad good; do
    if [ $c = bad ]; then q=128 lo=40000 hi=41000 ka=7200; else q=4096 lo=1024 hi=65000 ka=600; fi
    docker run --rm --sysctl net.core.somaxconn=$q --sysctl net.ipv4.tcp_max_syn_backlog=$q --sysctl "net.ipv4.ip_local_port_range=$lo $hi" --sysctl net.ipv4.tcp_keepalive_time=$ka \
      -e DEBIAN_FRONTEND=noninteractive -e INSTALL="$setup" -e KEYS="$KEYS" "$img" sh -c '{ eval "$INSTALL"; } >/dev/null 2>&1
      command -v sysctl >/dev/null || { echo missing sysctl >&2; exit 1; }
      echo "@@@ '$c'.sysctl-a.txt"; sysctl -a 2>/dev/null
      echo "@@@ '$c'.sysctl-keys.txt"; sysctl $KEYS
      echo "@@@ '$c'.answer.txt"; for k in $KEYS; do printf "%s %s\n" "$k" "$(cat /proc/sys/$(echo $k | tr . /) | tr -s "\t " "  ")"; done
      echo "@@@ version.txt"; (sysctl --version 2>&1 || true) | head -1; uname -r' > "$name.all"
    awk -v n="$name" '/^@@@ /{f=n"."$2; next} f!="" {print > f}' "$name.all"
    rm -f -- "$name.all"
  done
done <<'L'
debian-12 debian:12 apt-get update && apt-get install -y procps
ubuntu-24.04 ubuntu:24.04 apt-get update && apt-get install -y procps
rocky-9 rockylinux:9 dnf install -y procps-ng
alpine-3.20 alpine:3.20 true
amazonlinux-2 amazonlinux:2 yum install -y procps-ng
L
