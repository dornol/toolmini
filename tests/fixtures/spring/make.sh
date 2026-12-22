#!/bin/sh
# Spring Boot 시작 로그 분석기(springlog.ts) 시험 자료: app/ 의 작은 앱을 상황별로 띄워 콘솔 출력을 남긴다.
# 앱은 Docker(eclipse-temurin) 안에서 /app/app.jar 로 돌려 이 컴퓨터의 경로·계정이 로그에 들어가지 않게 한다.
# 같은 앱으로 다른 도구의 자료도 만든다: /actuator/startup JSON(이 폴더), Tomcat access log(../accesslog), /v3/api-docs(../openapi).
# 필요: Docker, JDK 17+ 과 Gradle 9 (GRADLE=경로 로 지정 가능). 사용: sh tests/fixtures/spring/make.sh  (몇 분 걸림)
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
GRADLE=${GRADLE:-gradle}
P=toolmini-springfx
NET=$P-net
W=$(mktemp -d)
cleanup() { docker rm -f $P-pg $P-app >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; rm -rf "$W" 2>/dev/null || :; }
trap cleanup EXIT
cleanup; W=$(mktemp -d)
docker network create $NET >/dev/null

echo build
( cd app
  $GRADLE -q bootJar --no-daemon -PbootVersion=3.5.16 && cp build/libs/demo-0.0.1.jar "$W/boot3.jar"
  $GRADLE -q bootJar --no-daemon -PbootVersion=3.5.16 -Pnoh2 && cp build/libs/demo-0.0.1.jar "$W/boot3-noh2.jar"
  $GRADLE -q bootJar --no-daemon -PbootVersion=4.0.10 && cp build/libs/demo-0.0.1.jar "$W/boot4.jar" )

printf 'spring:\n  datasource:\n    url: jdbc:h2:mem:demo\n   username: sa\n' > "$W/bad.yml"
docker run -d --name $P-pg --network $NET --network-alias db.example.test -e POSTGRES_USER=app -e POSTGRES_PASSWORD=right-pass -e POSTGRES_DB=app postgres:16-alpine >/dev/null
sleep 4

# run 파일 jar [java 이미지] -- 앱 인자...   (종료 코드와 상관없이 출력만 남긴다. 성공하면 시작 완료 뒤 끈다)
run() {
  f=$1; jar=$2; img=eclipse-temurin:21-jre; shift 2
  if [ "$1" != "--" ]; then img=$1; shift; fi
  shift
  docker run --rm --network $NET --hostname app-1 -v "$W":/w:ro $img sh -c '
    java -jar /w/'"$jar"' "$@" & pid=$!
    for i in $(seq 1 120); do
      kill -0 $pid 2>/dev/null || break
      if curl -s -o /dev/null http://localhost:8080/actuator/health 2>/dev/null; then sleep 1; kill $pid; break; fi
      sleep 0.5
    done
    wait $pid 2>/dev/null || true' sh "$@" > "$OUT/$f.txt" 2>&1 || true
  echo "  $f"
}
for v in boot3 boot4; do
  echo $v
  run $v-ok $v.jar -- --spring.datasource.url=jdbc:h2:mem:demo
  run $v-cycle $v.jar -- --spring.profiles.active=cycle
  run $v-missingbean $v.jar -- --spring.profiles.active=missingbean
  run $v-twobeans $v.jar -- --spring.profiles.active=twobeans
  run $v-dbauth $v.jar -- --spring.datasource.url=jdbc:postgresql://db.example.test:5432/app --spring.datasource.username=app --spring.datasource.password=wrong-pass
done
echo boot3
run boot3-override boot3.jar -- --spring.profiles.active=override
run boot3-placeholder boot3.jar -- --spring.profiles.active=placeholder
run boot3-bind boot3.jar -- --app.upload.max-files=abc
run boot3-validation boot3.jar -- --app.upload.dir=
run boot3-nodatasource boot3-noh2.jar --
run boot3-dbrefused boot3.jar -- --spring.datasource.url=jdbc:postgresql://db.example.test:5433/app --spring.datasource.username=app --spring.datasource.password=x
run boot3-dbmissing boot3.jar -- --spring.datasource.url=jdbc:postgresql://db.example.test:5432/shop --spring.datasource.username=app --spring.datasource.password=right-pass
run boot3-ddlvalidate boot3.jar -- --spring.jpa.hibernate.ddl-auto=validate
run boot3-configimport boot3.jar -- --spring.config.import=file:/config/secret.yml
run boot3-badyaml boot3.jar -- --spring.config.additional-location=file:/w/bad.yml
run boot3-ssl boot3.jar -- --server.ssl.key-store=classpath:keystore.p12 --server.ssl.key-store-password=changeit
run boot3-classversion boot3.jar eclipse-temurin:8-jre --
run boot3-slow boot3.jar -- --spring.profiles.active=slow
# Boot 2.x 기본 형식(날짜 사이 공백, 애플리케이션 이름 없음)과 같은 로그 줄
run boot3-oldpattern boot3.jar -- --spring.profiles.active=missingbean '--logging.pattern.console=%d{yyyy-MM-dd HH:mm:ss.SSS} %5p ${PID} --- [%15.15t] %-40.40logger{39} : %m%n'

# 포트 충돌: 같은 컨테이너에서 하나를 먼저 띄우고 하나 더
docker run --rm --hostname app-1 -v "$W":/w:ro eclipse-temurin:21-jre sh -c '
  java -jar /w/boot3.jar >/dev/null 2>&1 &
  for i in $(seq 1 120); do curl -s -o /dev/null http://localhost:8080/actuator/health && break; sleep 0.5; done
  java -jar /w/boot3.jar' > "$OUT/boot3-port.txt" 2>&1 || true
echo "  boot3-port"

# /actuator/startup (BufferingApplicationStartup) 와 Tomcat access log, OpenAPI 문서
mkdir -p ../accesslog ../openapi
docker run --rm --hostname app-1 -v "$W":/w:ro eclipse-temurin:21-jre sh -c '
  java -Dstartup.buffer=true -jar /w/boot3.jar --spring.profiles.active=slow \
    --server.tomcat.accesslog.enabled=true --server.tomcat.accesslog.directory=/tmp --server.tomcat.accesslog.prefix=access --server.tomcat.accesslog.suffix=.log --server.tomcat.accesslog.file-date-format= \
    "--server.tomcat.accesslog.pattern=%h %l %u %t \"%r\" %s %b %D" >/dev/null 2>&1 &
  for i in $(seq 1 120); do curl -s -o /dev/null http://localhost:8080/actuator/health && break; sleep 0.5; done
  curl -s -X POST http://localhost:8080/actuator/startup > /tmp/startup.json
  curl -s http://localhost:8080/v3/api-docs > /tmp/api-docs.json
  B=http://localhost:8080/api/items
  for i in 1 2 3; do curl -s -o /dev/null -H "Content-Type: application/json" -d "{\"name\":\"item$i\",\"price\":${i}000}" $B; done
  curl -s -o /dev/null -H "Content-Type: application/json" -d "{\"name\":\"\",\"price\":-1}" $B
  for i in $(seq 1 30); do curl -s -o /dev/null "$B?page=$((i % 3))"; curl -s -o /dev/null $B/$((i % 5 + 1)); done
  for ms in 100 400 1200 2500; do curl -s -o /dev/null "$B/slow?ms=$ms"; done
  for i in 1 2 3; do curl -s -o /dev/null $B/boom; done
  curl -s -o /dev/null -X DELETE $B/3; curl -s -o /dev/null $B/abc; curl -s -o /dev/null http://localhost:8080/.env
  sleep 1; cat /tmp/access.log > /tmp/out.log
  tar -C /tmp -cf - startup.json api-docs.json access.log' | tar -C "$W" -xf -
cp "$W/startup.json" "$OUT/boot3-startup.json"
cp "$W/api-docs.json" ../openapi/springdoc-boot3.json
cp "$W/access.log" ../accesslog/tomcat-D.log
echo "  boot3-startup.json, ../openapi/springdoc-boot3.json, ../accesslog/tomcat-D.log"
