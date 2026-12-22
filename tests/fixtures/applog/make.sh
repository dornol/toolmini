#!/bin/sh
# 애플리케이션 로그 분석기(applog.ts) 시험 자료: ../spring/app 을 traffic 프로필로 띄워 요청을 보내고, 운영 중 로그를 형식별로 남긴다.
#   boot3.txt          Spring Boot 3 기본 형식
#   boot3-tracing.txt  Micrometer Tracing (traceId·spanId 가 줄에)
#   boot3-ecs.json.txt (traceId 포함) / boot3-logstash.json.txt   구조화 로그 (logging.structured.format.console)
#   logback-pattern.txt  흔한 사용자 패턴 "%d [%thread] %-5level %logger{36} - %msg%n"
# 앱은 Docker(eclipse-temurin) 안에서 돌려 이 컴퓨터의 경로·계정이 로그에 들어가지 않게 한다.
# 필요: Docker, JDK 17+ 과 Gradle 9 (GRADLE=경로). 사용: sh tests/fixtures/applog/make.sh  (몇 분 걸림)
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
GRADLE=${GRADLE:-gradle}
W=$(mktemp -d)
trap 'rm -rf "$W" 2>/dev/null || :' EXIT

( cd ../spring/app
  $GRADLE -q bootJar --no-daemon -PbootVersion=3.5.16 && cp build/libs/demo-0.0.1.jar "$W/plain.jar"
  $GRADLE -q bootJar --no-daemon -PbootVersion=3.5.16 -Ptracing && cp build/libs/demo-0.0.1.jar "$W/tracing.jar" )

# 요청: 정상 주문, 큰 금액(결제 시간 초과 → ERROR + 원인 사슬), 쿠폰 없는 사용자(NPE), 중복 키, 잘못된 JSON·검증 실패(WARN), /boom, 느린 요청
cat > "$W/traffic.sh" <<'T'
B=http://localhost:8080
for i in 1 2 3 4 5 6; do curl -s -o /dev/null -X POST "$B/api/orders/100$i?user=$i&amount=$((i * 9000))"; done
curl -s -o /dev/null -X POST "$B/api/orders/2001?user=7&amount=250000"
curl -s -o /dev/null "$B/api/orders/coupon?user=1"
curl -s -o /dev/null "$B/api/orders/coupon?user=42"
curl -s -o /dev/null -X POST "$B/api/orders/items/500?name=keyboard"
curl -s -o /dev/null -X POST "$B/api/orders/items/500?name=keyboard"
curl -s -o /dev/null -X POST -H 'content-type: application/json' -d '{"name":' "$B/api/items"
curl -s -o /dev/null -X POST -H 'content-type: application/json' -d '{"name":"","price":-1}' "$B/api/items"
curl -s -o /dev/null "$B/api/items/boom"
sleep 1
curl -s -o /dev/null -X POST "$B/api/orders/2002?user=8&amount=180000"
curl -s -o /dev/null "$B/api/orders/coupon?user=43"
curl -s -o /dev/null "$B/api/items/boom"
curl -s -o /dev/null "$B/api/orders/slow"
for i in 7 8 9; do curl -s -o /dev/null -X POST "$B/api/orders/100$i?user=$i&amount=12000"; done
curl -s -o /dev/null -X POST "$B/api/orders/items/500?name=mouse"
T

# run 파일 jar -- 앱 인자...
run() {
  f=$1; jar=$2; shift 3
  docker run --rm --hostname app-1 -v "$W":/w:ro eclipse-temurin:21-jre sh -c '
    java -jar /w/'"$jar"' --spring.profiles.active=traffic --spring.datasource.url=jdbc:h2:mem:demo "$@" > /tmp/out.log 2>&1 & pid=$!
    for i in $(seq 1 120); do curl -s -o /dev/null http://localhost:8080/actuator/health && break; sleep 0.5; done
    sh /w/traffic.sh
    sleep 1; kill $pid; wait $pid 2>/dev/null
    cat /tmp/out.log' sh "$@" > "$OUT/$f" 2>&1 || true
  echo "  $f"
}
run boot3.txt plain.jar --
run boot3-tracing.txt tracing.jar -- --management.tracing.sampling.probability=1.0
run boot3-ecs.json.txt tracing.jar -- --management.tracing.sampling.probability=1.0 --logging.structured.format.console=ecs
run boot3-logstash.json.txt plain.jar -- --logging.structured.format.console=logstash
run logback-pattern.txt plain.jar -- '--logging.pattern.console=%d{yyyy-MM-dd HH:mm:ss.SSS} [%thread] %-5level %logger{36} - %msg%n'
