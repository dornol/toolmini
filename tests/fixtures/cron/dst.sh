#!/bin/sh
# 실제 cron 데몬의 서머타임 처리: Debian cron(vixie 계열)과 cronie(RHEL 계열)를 몇 분 뒤 시차가 바뀌는 TZ 로 돌린다.
# 앞으로 7분(5분보다 커야 cron 이 서머타임 시작으로 봄), 뒤로 3분. 약 10분 걸린다. 결과: dst-<구현>-<fwd|bwd>.txt
set -e
cd "$(dirname "$0")"
OUT=$(cd "${1:-.}" && pwd)
printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && apt-get install -y -qq cron >/dev/null\n' | docker build -q -t toolmini-cron-debian - >/dev/null
printf 'FROM rockylinux:9\nRUN dnf install -y -q cronie >/dev/null\n' | docker build -q -t toolmini-cron-cronie - >/dev/null
for impl in debian cronie; do for m in fwd bwd; do
  docker run --rm -v "$(pwd)/dst-run.sh":/r.sh:ro toolmini-cron-$impl sh /r.sh $m > "$OUT/dst-$impl-$m.txt" 2>&1 &
done; done
wait
for f in "$OUT"/dst-*.txt; do echo "== $f"; cat "$f"; done
