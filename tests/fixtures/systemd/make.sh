#!/bin/sh
# servertools.ts 의 systemd 유닛·logrotate 설정을 실제 systemd(PID 1) 컨테이너에서 써 본다:
# 유닛마다 systemd-analyze verify, 띄워서 앱이 받은 인자·환경 변수, stop 뒤 Result; logrotate 는 앱이 쓰는 동안 세 번 돌려 파일 이름·빠진 줄
# 사용: sh make.sh [출력 폴더(기본: 이 폴더/out)]  (컨테이너는 --privileged 로 띄운다: systemd 가 cgroup 을 써야 함)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
OUT=${1:-$HERE/out}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
G=$(mktemp -d)
trap 'docker rm -f toolmini-systemd-$$ >/dev/null 2>&1; rm -rf "$G" 2>/dev/null || :' EXIT
"$ROOT/node_modules/.bin/jiti" "$HERE/gen.mjs" "$G"
cp "$HERE/Env.java" "$HERE/run.sh" "$G/"
cp -R "$G/expect" "$OUT/"
docker build -q -t toolmini-systemd "$HERE" >/dev/null
docker run -d --name toolmini-systemd-$$ --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw -v "$G":/g:ro -v "$OUT":/out toolmini-systemd >/dev/null
i=0; until docker exec toolmini-systemd-$$ systemctl is-system-running --wait >/dev/null 2>&1 || [ $i -gt 30 ]; do sleep 1; i=$((i+1)); done
docker exec toolmini-systemd-$$ sh /g/run.sh
docker exec toolmini-systemd-$$ chown -R "$(id -u):$(id -g)" /out
# 시각·호스트 이름이 섞이는 출력은 남기지 않는다
rm -f "$OUT"/*.journal.txt "$OUT"/lr-*.debug.txt "$OUT"/lr-*.run*.txt
