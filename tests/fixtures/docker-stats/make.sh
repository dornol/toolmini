#!/bin/sh
# docker stats 읽기(dockerstats.ts) 시험 자료: 한도를 여러 가지로 건 busybox 컨테이너를 띄우고 실제 docker stats 출력을 남긴다 → 이 폴더(또는 첫 인자)에
#   nostream.txt   docker stats --no-stream (한도 100m·600m·200m·64m, 한도 없음 하나)
#   all.txt        docker stats --no-stream -a (멈춘 컨테이너, 한도 없음 둘, 호스트보다 큰 -m 20g)
#   json.txt       --format json · custom.txt / custom2.txt  --format 'table …' 열 고르기
#   stream.txt     --no-stream 없이 4초 받은 파일 (화면 지우기 ESC 코드와 표가 여러 번, 메모리가 1초마다 4MB 씩 느는 컨테이너)
#   compose.txt    docker compose stats --no-stream
#   api.json       같은 순간의 Docker API 값 (MEM USAGE = usage - inactive_file 확인용)
#   meta.json      docker info 의 MemTotal (호스트 메모리)
# 판정은 check.mjs 의 checkStatsDir
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HERE}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
T=$(mktemp -d)
IMG=busybox:1.37
N="tms-a tms-b tms-c tms-d tms-grow tms-hot tms-big"
cleanup() {
	docker rm -f $N >/dev/null 2>&1 || :
	docker compose -p tmsc -f "$T/compose.yaml" down -t 0 >/dev/null 2>&1 || :
	rm -rf "$T"
}
trap cleanup EXIT
cleanup
mkdir -p "$T"
docker pull -q $IMG >/dev/null

docker run -d --name tms-a -m 100m $IMG sleep 1d >/dev/null
# tmpfs(/dev/shm)에 쓴 것도 MEM USAGE 에 들어간다
docker run -d --name tms-b -m 600m --memory-reservation 300m $IMG sh -c 'head -c 50000000 /dev/zero > /dev/shm/x; sleep 1d' >/dev/null
docker run -d --name tms-c $IMG sleep 1d >/dev/null
docker create --name tms-d $IMG >/dev/null
docker run -d --name tms-hot -m 64m $IMG sh -c 'head -c 60000000 /dev/zero > /dev/shm/x; sleep 1d' >/dev/null
docker run -d --name tms-big -m 20g $IMG sleep 1d >/dev/null
cat > "$T/compose.yaml" <<'X'
services:
  web:
    image: busybox:1.37
    command: sleep 1d
    mem_limit: 64m
  worker:
    image: busybox:1.37
    command: sleep 1d
X
docker compose -p tmsc -f "$T/compose.yaml" up -d >/dev/null 2>&1
sleep 3

docker stats --no-stream tms-a tms-b tms-c tms-hot > "$OUT/nostream.txt"
docker stats --no-stream -a tms-a tms-c tms-d tms-big > "$OUT/all.txt"
docker stats --no-stream --format json tms-a tms-b tms-hot > "$OUT/json.txt"
docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}' tms-a tms-c > "$OUT/custom.txt"
docker stats --no-stream --format 'table {{.Container}}\t{{.CPUPerc}}\t{{.MemUsage}}' tms-a > "$OUT/custom2.txt"
docker compose -p tmsc -f "$T/compose.yaml" stats --no-stream > "$OUT/compose.txt"

# Docker API 값과 CLI 값: tms-b 는 하는 일이 없지만 메모리가 kB 단위로 움직여, CLI 앞뒤로 API 를 읽어 그 사이에 드는지 본다 (after)
SOCK=$(docker context inspect --format '{{.Endpoints.docker.Host}}' | sed 's#^unix://##')
curl -s --unix-socket "$SOCK" "http://localhost/containers/tms-b/stats?stream=false&one-shot=true" > "$T/api.json"
docker stats --no-stream --format '{{.MemUsage}}' tms-b > "$T/cli.txt"
curl -s --unix-socket "$SOCK" "http://localhost/containers/tms-b/stats?stream=false&one-shot=true" > "$T/api2.json"
node -e '
const fs = require("fs");
const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8")).memory_stats;
const m2 = JSON.parse(fs.readFileSync(process.argv[4], "utf8")).memory_stats;
const cli = fs.readFileSync(process.argv[2], "utf8").trim();
fs.writeFileSync(process.argv[3], JSON.stringify({ usage: m.usage, inactive_file: m.stats.inactive_file, shmem: m.stats.shmem, limit: m.limit, cli, after: m2.usage - m2.stats.inactive_file }, null, 2) + "\n");
' "$T/api.json" "$T/cli.txt" "$OUT/api.json" "$T/api2.json"
docker info --format '{"host":{{.MemTotal}}}' > "$OUT/meta.json"

# 마지막: 1초마다 4MB 씩 느는 컨테이너를 4초 동안 받는다
docker run -d --name tms-grow -m 200m $IMG sh -c 'i=0; while [ $i -lt 40 ]; do head -c 4000000 /dev/zero > /dev/shm/f$i; i=$((i+1)); sleep 1; done; sleep 1d' >/dev/null
sleep 2
(timeout 5 docker stats tms-a tms-grow > "$OUT/stream.txt" 2>/dev/null) || :
