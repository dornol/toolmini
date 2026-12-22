#!/bin/sh
# Spring Boot 업그레이드 검사(bootupgrade.ts) 정답표: ../spring/app 을 spring-boot-properties-migrator 와 함께
# Boot 3.5·4.0 으로 띄우고 legacy.yml 을 읽힌 뒤, migrator 가 남긴 "바뀐 키·없어진 키" 보고를 migrator-3.5.txt·migrator-4.0.txt 에 남긴다.
# migrator 는 클래스패스에 있는 모듈의 메타데이터만 보므로 이 앱에 없는 기능(redis·kafka)의 키는 보고하지 않는다.
# 필요: JDK 17+, Gradle 9 (GRADLE=경로). 사용: sh tests/fixtures/boot/make.sh
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
GRADLE=${GRADLE:-gradle}
W=$(mktemp -d)
trap 'rm -rf "$W" 2>/dev/null || :' EXIT
for v in 3.5.16 4.0.10; do
  ( cd ../spring/app && $GRADLE -q bootJar --no-daemon -PbootVersion=$v -Pmigrator && cp build/libs/demo-0.0.1.jar "$W/app.jar" )
  java -jar "$W/app.jar" --spring.config.additional-location="file:$OUT/legacy.yml" --server.port=0 \
    --spring.main.banner-mode=off --spring.datasource.url=jdbc:h2:mem:m > "$W/out.log" 2>&1 &
  APP=$!
  for i in $(seq 1 120); do grep -q "Started\|APPLICATION FAILED" "$W/out.log" && break; sleep 0.5; done
  kill $APP 2>/dev/null || true
  wait $APP 2>/dev/null || true
  # 보고 부분만 (시각·PID 지움)
  # 보고 부분만: migrator 줄과 그 뒤 들여쓴 줄·빈 줄. 시각·PID·로컬 경로는 지움
  awk '/PropertiesMigrationListener/{p=1; print; next} /^[0-9]{4}-[0-9]{2}-/{p=0} p{print}' "$W/out.log" \
    | sed -E 's/^[0-9T:.+-]+ +(WARN|ERROR) [0-9]+ --- (\[[^]]*\] )?\[[^]]*\] [^ ]+ +: /\1 /' | sed "s#$OUT/##g" > "$OUT/migrator-${v%.*}.txt"
  echo "== $v"; cat "$OUT/migrator-${v%.*}.txt"
done
