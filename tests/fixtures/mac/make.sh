#!/bin/sh
# MAC 기준: Python netaddr(표기·EUI-64·링크 로컬)와 등록부 CSV 로 찾은 제조사 → ref-netaddr.json·ref-vendor.json,
# Linux 커널이 더미 인터페이스에 MAC 을 주고 만든 fe80:: 주소 → ref-kernel.tsv, Docker 브리지가 컨테이너에 준 MAC(고정 IPv4) → ref-docker.tsv
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)] [IEEE CSV 폴더(oui.csv·mam.csv·oui36.csv — src/lib/oui-data.ts 를 만든 것). 없으면 제조사는 건너뜀]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
OUT=$(cd "${1:-$HERE}" && pwd)
CSV=$(cd "${2:-$T}" 2>/dev/null && pwd || echo "")
NET=toolmini-mac-$$
trap 'docker network rm $NET >/dev/null 2>&1; rm -rf "$T" 2>/dev/null || :' EXIT
node --input-type=module -e "import('$HERE/cases.mjs').then(c => console.log(JSON.stringify([c.MACS, c.GROUP, c.INPUTS, c.VENDOR_MACS])))" > "$T/cases.json"
node --input-type=module -e "import('$HERE/cases.mjs').then(c => console.log(c.MACS.join(' ')))" > "$T/macs.txt"
cp "$HERE/ref.py" "$T/"
docker run --rm -v "$T":/w -v "${CSV:-$T}":/csv:ro -v "$OUT":/out python:3.13-slim sh -c '
  pip install -q --disable-pip-version-check --root-user-action=ignore netaddr==1.3.0 >/dev/null 2>&1 || { echo "pip install netaddr 실패 (네트워크?)" >&2; exit 1; }
  python3 -I /w/ref.py /w/cases.json /csv /out '"${2:+vendor}"'
  chown '"$(id -u):$(id -g)"' /out/ref-*.json'
# 커널: 더미 인터페이스에 MAC 을 주고 올리면 addr_gen_mode eui64 로 링크 로컬을 만든다
docker run --rm --cap-add NET_ADMIN --sysctl net.ipv6.conf.all.disable_ipv6=0 --sysctl net.ipv6.conf.default.disable_ipv6=0 -v "$T":/w alpine:3.22 sh -c '
  i=0
  for m in $(cat /w/macs.txt); do
    i=$((i+1)); ip link add d$i type dummy; ip link set d$i address $m; ip link set d$i up
  done
  sleep 2; i=0
  for m in $(cat /w/macs.txt); do
    i=$((i+1)); printf "%s\t%s\n" "$m" "$(ip -6 -o addr show dev d$i scope link | awk "{print \$4}" | cut -d/ -f1)"
  done; uname -r | sed "s/^/# kernel /"' > "$OUT/ref-kernel.tsv"
# Docker 브리지: 고정 IPv4 를 준 컨테이너의 eth0 MAC
docker network create --subnet 10.123.0.0/24 $NET >/dev/null
for ip in 10.123.0.5 10.123.0.200 10.123.0.77; do
  printf "%s\t%s\n" "$ip" "$(docker run --rm --network $NET --ip $ip alpine:3.22 cat /sys/class/net/eth0/address)"
done > "$OUT/ref-docker.tsv"
printf "# default\t%s\t%s\n" "$(docker run --rm alpine:3.22 sh -c 'hostname -i; cat /sys/class/net/eth0/address' | tr '\n' ' ')" "$(docker version --format '{{.Server.Version}}')" >> "$OUT/ref-docker.tsv"
