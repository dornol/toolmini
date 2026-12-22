#!/bin/sh
# /metrics 두 스냅숏 비교(analyze(지금, 이전)) 시험 자료: ../../spring/app 을 띄우고 단계마다 요청 수를 정해 보낸 뒤
# 단계 사이에 /actuator/prometheus 를 찍는다. 보낸 요청과 curl 이 받은 상태 코드는 sent-<단계>.txt 에 남겨 정답으로 쓴다.
#   s0.prom → s1.prom  quiet    보통 요청만 (경고 없어야 함): GET /api/items 40, /api/items/1 10, /api/items/999 5 (404)
#   s1.prom → s2.prom  errors   GET /api/items/boom 12 (500), /api/orders/coupon?user=9 8 (500, NPE), /api/items 30
#   s2.prom → s3.prom  load     /api/orders/report 10개 동시 (풀 3, 시간 초과 1초 → 일부 500), /api/items/slow?ms=2500 9개 동시 (Tomcat 스레드 20)
#                      busy.prom 은 load 도중 (풀 고갈·Tomcat 포화). 동시 요청을 20개 넘게 보내면 스크레이프 요청도 스레드를 기다려
#                      절정이 지난 뒤에야 찍힌다: 19개 + 스크레이프 1개로 맞춘다
#   s3.prom → s4.prom  restart  앱을 다시 띄운 뒤 GET /api/items 5 (누적값이 줄어듦: 재시작 경고)
# 필요: Docker(eclipse-temurin:21-jre), JDK 17+, Gradle 9 (GRADLE=경로). 사용: sh tests/fixtures/metrics/interval/make.sh [출력 폴더]
set -e
cd "$(dirname "$0")"
OUT=${1:-$(pwd)}
GRADLE=${GRADLE:-gradle}
W=$(mktemp -d)
trap 'rm -rf "$W" 2>/dev/null || :' EXIT
( cd ../../spring/app && $GRADLE -q bootJar --no-daemon -PbootVersion=3.5.16 -Pprometheus && cp build/libs/demo-0.0.1.jar "$W/app.jar" )

cat > "$W/run.sh" <<'T'
B=http://localhost:8080
start() {
  java -jar /w/app.jar --spring.profiles.active=traffic --spring.datasource.url=jdbc:h2:mem:demo \
    --management.endpoints.web.exposure.include=health,prometheus \
    --management.metrics.distribution.percentiles-histogram.http.server.requests=true \
    --spring.datasource.hikari.maximum-pool-size=3 --spring.datasource.hikari.connection-timeout=1000 \
    --server.tomcat.threads.max=20 --server.tomcat.mbeanregistry.enabled=true > /tmp/app.log 2>&1 &
  APP=$!
  for i in $(seq 1 120); do curl -s -o /dev/null $B/actuator/health && break; sleep 0.5; done
}
# hit 단계 경로 횟수: 하나씩 보내고 "경로 상태" 를 남긴다
hit() { for i in $(seq 1 $3); do echo "$2 $(curl -s -o /dev/null -w '%{http_code}' "$B$2")" >> /o/sent-$1.txt; done; }
# par 단계 경로 횟수: 동시에
PIDS=
par() { for i in $(seq 1 $3); do ( echo "$2 $(curl -s -o /dev/null -w '%{http_code}' "$B$2")" >> /o/sent-$1.txt ) & PIDS="$PIDS $!"; done; }
snap() { curl -s $B/actuator/prometheus > /o/$1.prom; }

start
hit warm /api/items 3
snap s0
hit quiet /api/items 40; hit quiet /api/items/1 10; hit quiet /api/items/999 5
snap s1
hit errors /api/items/boom 12; hit errors '/api/orders/coupon?user=9' 8; hit errors /api/items 30
snap s2
par load /api/orders/report 10; par load '/api/items/slow?ms=2500' 9
sleep 0.6
snap busy
wait $PIDS
sleep 0.3
snap s3
kill $APP; wait $APP 2>/dev/null
start
hit restart /api/items 5
snap s4
kill $APP
T

mkdir -p "$W/o"
docker run --rm --hostname app-1 -v "$W":/w -v "$W/o":/o eclipse-temurin:21-jre sh /w/run.sh
mkdir -p "$OUT"
cp "$W"/o/*.prom "$W"/o/sent-*.txt "$OUT"/
ls -la "$OUT"
