#!/bin/sh
# Actuator 메트릭 분석기(metrics.ts) 시험 자료: ../spring/app 을 Prometheus 레지스트리와 함께 띄우고
# DB 커넥션을 오래 잡는 요청·느린 요청을 동시에 보내 Hikari 풀과 Tomcat 스레드가 바닥난 순간을 찍는다.
#   boot3-busy.prom        부하 중 /actuator/prometheus (Hikari pending·timeout, Tomcat busy=max, 히스토그램 켬)
#   boot3-after.prom       부하가 끝난 뒤 같은 앱 (두 장을 비교하면 그 사이 증가량)
#   boot3-openmetrics.txt  같은 앱, Accept: application/openmetrics-text
#   boot4.prom             Spring Boot 4, 히스토그램 없이 보통 요청만
#   metrics-*.json         /actuator/metrics 목록과 이름별 조회
# 앱은 Docker(eclipse-temurin) 안에서 돌린다. 필요: Docker, JDK 17+, Gradle 9 (GRADLE=경로). 사용: sh tests/fixtures/metrics/make.sh
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
GRADLE=${GRADLE:-gradle}
W=$(mktemp -d)
trap 'rm -rf "$W" 2>/dev/null || :' EXIT

( cd ../spring/app
  $GRADLE -q bootJar --no-daemon -PbootVersion=3.5.16 -Pprometheus && cp build/libs/demo-0.0.1.jar "$W/boot3.jar"
  $GRADLE -q bootJar --no-daemon -PbootVersion=4.0.10 -Pprometheus && cp build/libs/demo-0.0.1.jar "$W/boot4.jar" )

cat > "$W/run.sh" <<'T'
B=http://localhost:8080
java -jar /w/$JAR --spring.profiles.active=traffic --spring.datasource.url=jdbc:h2:mem:demo \
  --management.endpoints.web.exposure.include=health,prometheus,metrics \
  --server.tomcat.mbeanregistry.enabled=true "$@" > /tmp/out.log 2>&1 &
APP=$!
for i in $(seq 1 120); do curl -s -o /dev/null $B/actuator/health && break; sleep 0.5; done
for i in 1 2 3 4 5 6; do curl -s -o /dev/null -X POST "$B/api/orders/100$i?user=$i&amount=$((i * 9000))"; done
curl -s -o /dev/null -X POST "$B/api/orders/2001?user=7&amount=250000"
curl -s -o /dev/null "$B/api/orders/coupon?user=42"
for i in 1 2 3; do curl -s -o /dev/null "$B/api/items/$i"; curl -s -o /dev/null "$B/api/items"; done
curl -s -o /dev/null "$B/api/items/boom"
if [ "$LOAD" = 1 ]; then
  PIDS=
  for i in $(seq 1 10); do curl -s -o /dev/null "$B/api/orders/report" & PIDS="$PIDS $!"; done
  for i in $(seq 1 9); do curl -s -o /dev/null "$B/api/items/slow?ms=3000" & PIDS="$PIDS $!"; done
  sleep 0.4
  curl -s $B/actuator/prometheus > /o/busy.prom
  wait $PIDS
  for i in $(seq 1 20); do curl -s -o /dev/null "$B/api/items"; done
  curl -s $B/actuator/prometheus > /o/after.prom
  curl -s -H 'Accept: application/openmetrics-text; version=1.0.0' $B/actuator/prometheus > /o/openmetrics.txt
  curl -s $B/actuator/metrics > /o/metrics-list.json
  curl -s "$B/actuator/metrics/http.server.requests?tag=uri:/api/orders/report" > /o/metrics-http-report.json
  curl -s $B/actuator/metrics/hikaricp.connections.pending > /o/metrics-hikari-pending.json
  curl -s $B/actuator/metrics/jvm.memory.used > /o/metrics-jvm-memory.json
else
  curl -s $B/actuator/prometheus > /o/plain.prom
fi
kill $APP
T

docker run --rm --hostname app-1 -v "$W":/w -v "$W":/o -e JAR=boot3.jar -e LOAD=1 eclipse-temurin:21-jre sh /w/run.sh \
  --spring.datasource.hikari.maximum-pool-size=3 --spring.datasource.hikari.connection-timeout=1000 \
  --server.tomcat.threads.max=20 --management.metrics.distribution.percentiles-histogram.http.server.requests=true
cp "$W/busy.prom" boot3-busy.prom; cp "$W/after.prom" boot3-after.prom; cp "$W/openmetrics.txt" boot3-openmetrics.txt
for f in list http-report hikari-pending jvm-memory; do cp "$W/metrics-$f.json" "metrics-$f.json"; done
docker run --rm --hostname app-1 -v "$W":/w -v "$W":/o -e JAR=boot4.jar -e LOAD=0 eclipse-temurin:21-jre sh /w/run.sh
cp "$W/plain.prom" boot4.prom
ls -la "$OUT"
