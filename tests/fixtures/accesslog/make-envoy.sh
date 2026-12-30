#!/bin/sh
# access log 분석기(accesslog.ts)의 Envoy 시험 자료: Envoy 설정 만들기(envoy.ts)가 만든 envoy.yaml 로 실제 Envoy 를 띄우고
# curl 로 요청을 보내 기본 접속 로그(표준 출력)를 남긴다. 클라이언트는 문서용 대역(198.51.100.0/24)의 고정 주소로 붙는다.
# 세 번 띄운다:
#   1) 백엔드 셋(echo·응답 없음·포트 닫힘) → 200·504 UT, 다른 Host 404 NR, 업로드 413, 백엔드를 모두 끄면 503 UH
#   2) 응답 없는 백엔드 하나 → 클라이언트가 먼저 끊으면 0 DC, 기다리면 504 UT
#   3) 포트가 닫힌 백엔드 하나 → 503 UF
# 사용: sh tests/fixtures/accesslog/make-envoy.sh   (저장소 뿌리에서 node_modules/.bin/jiti 를 씀)
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
ROOT=$(cd ../../.. && pwd)
P=toolmini-alev
NET=$P-net
IMAGE=envoyproxy/envoy:v1.39-latest
W=$(mktemp -d)
cleanup() { docker rm -f $P-envoy $P-echo $P-hang $P-closed >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; rm -rf "$W" 2>/dev/null || :; }
trap cleanup EXIT
cleanup; W=$(mktemp -d)
cat > "$W/gen.mjs" <<'JS'
import fs from 'node:fs';
const E = await import(process.argv[2] + '/src/lib/envoy.ts');
const base = { ...E.DEFAULTS, tls: 'none', domains: ['shop.example.com'], readTimeoutS: 2, maxBodyMB: 1 };
fs.writeFileSync(process.argv[3] + '/many.yaml', E.build({ ...base, upstreams: ['echo:8080', 'hang:8080', 'closed:8080'], healthPath: '' }));
fs.writeFileSync(process.argv[3] + '/hang.yaml', E.build({ ...base, upstreams: ['hang:8080'] }));
fs.writeFileSync(process.argv[3] + '/closed.yaml', E.build({ ...base, upstreams: ['closed:8080'] }));
JS
"$ROOT/node_modules/.bin/jiti" "$W/gen.mjs" "$ROOT" "$W"
docker network create --subnet 198.51.100.0/24 $NET >/dev/null
docker run -d --name $P-echo --network $NET --ip 198.51.100.21 --network-alias echo -e PORT=8080 jmalloc/echo-server >/dev/null
# 접속은 받고 아무 응답도 하지 않는 백엔드 (504 UT·0 DC)
docker run -d --name $P-hang --network $NET --ip 198.51.100.22 --network-alias hang alpine:3.22 sh -c 'while true; do nc -lk -p 8080 -e sleep 30; done' >/dev/null
# 아무것도 듣지 않는 백엔드 (503 UF)
docker run -d --name $P-closed --network $NET --ip 198.51.100.23 --network-alias closed alpine:3.22 sleep 600 >/dev/null
client() { docker run --rm --network $NET --ip "$1" curlimages/curl sh -c "$2"; }
envoy() {
	docker rm -f $P-envoy >/dev/null 2>&1 || true
	docker run -d --name $P-envoy --network $NET --ip 198.51.100.2 --network-alias shop.example.com -e ENVOY_UID=0 -v "$W/$1.yaml":/etc/envoy/envoy.yaml:ro $IMAGE >/dev/null
	sleep 4
}
# 접속 로그는 조금 모았다가 쓴다: 다 쓸 때까지 기다린다
flush() {
	for i in $(seq 1 40); do
		[ "$(docker logs $P-envoy 2>/dev/null | grep -c '^\[')" -ge "$1" ] && break
		sleep 1
	done
	docker logs $P-envoy 2>/dev/null | grep '^\[' >> "$W/envoy.log"
}

envoy many
client 198.51.100.10 'for i in $(seq 1 12); do curl -s -o /dev/null -A "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0" http://shop.example.com/api/orders/$((1000 + i)); done
for p in / /products /products/42 /api/cart; do curl -s -o /dev/null -A "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1" http://shop.example.com$p; done'
client 198.51.100.11 'curl -s -o /dev/null -H "Host: other.example.com" http://shop.example.com/
head -c 2000000 /dev/zero > /tmp/b; curl -s -o /dev/null --data-binary @/tmp/b http://shop.example.com/api/upload'
docker stop $P-echo $P-hang $P-closed >/dev/null
sleep 3
client 198.51.100.12 'for i in 1 2 3; do curl -s -o /dev/null http://shop.example.com/api/orders/2001; done'
flush 21
docker start $P-hang $P-closed >/dev/null

envoy hang
client 198.51.100.13 'curl -s -o /dev/null -m 1 http://shop.example.com/api/report; curl -s -o /dev/null -m 1 http://shop.example.com/api/report; curl -s -o /dev/null http://shop.example.com/api/report'
flush 3

envoy closed
client 198.51.100.14 'curl -s -o /dev/null http://shop.example.com/api/report; curl -s -o /dev/null http://shop.example.com/api/report'
flush 2

cp "$W/envoy.log" "$OUT/envoy.log"
grep -c . "$OUT/envoy.log"
