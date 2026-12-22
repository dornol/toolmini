#!/bin/sh
# cron.ts 시험 기준값: cases.txt 의 식마다 실제 구현이 낸 다음 실행 시각 (UTC).
#   spring·quartz 줄 → Spring Framework CronExpression · Quartz CronExpression (Java 21)  : ref-java.txt
#   unix 줄          → croniter (Python, cron 계산 라이브러리)                             : ref-croniter.txt
#                    → robfig/cron v3 (Go, Kubernetes CronJob 이 쓰는 파서)               : ref-robfig.txt
# 사용: sh tests/fixtures/cron/make.sh [출력 폴더]
set -e
cd "$(dirname "$0")"
SRC=$(pwd)
OUT=$(cd "${1:-.}" && pwd)
SPRING=7.1.1
QUARTZ=2.5.2
M=https://repo1.maven.org/maven2
J=$(mktemp -d)
trap 'rm -rf "$J" 2>/dev/null || :' EXIT
for j in org/springframework/spring-context/$SPRING/spring-context-$SPRING.jar org/springframework/spring-core/$SPRING/spring-core-$SPRING.jar \
  commons-logging/commons-logging/1.3.5/commons-logging-1.3.5.jar org/quartz-scheduler/quartz/$QUARTZ/quartz-$QUARTZ.jar org/slf4j/slf4j-api/2.0.16/slf4j-api-2.0.16.jar; do
  curl -fsSL -o "$J/$(basename $j)" "$M/$j"
done
U=$(id -u)
docker run --rm -v "$SRC":/s:ro -v "$J":/j:ro -v "$OUT":/o eclipse-temurin:21-jdk sh -ec "
  java -cp '/j/*' /s/Ref.java /s/cases.txt > /o/ref-java.txt
  echo \"spring-context $SPRING, quartz $QUARTZ, \$(java -version 2>&1 | head -1)\" > /o/versions.txt
  chown $U /o/ref-java.txt /o/versions.txt"
docker run --rm -v "$SRC":/s:ro -v "$OUT":/o python:3.13-slim sh -ec "
  pip install -q --root-user-action=ignore croniter==6.0.0 2>/dev/null
  python -I /s/ref.py /s/cases.txt > /o/ref-croniter.txt
  echo \"croniter \$(pip show croniter | sed -n 's/^Version: //p')\" >> /o/versions.txt
  chown $U /o/ref-croniter.txt"
docker run --rm -v "$SRC":/s:ro -v "$OUT":/o golang:1.24 sh -ec "
  mkdir /w && cd /w && cp /s/ref.go . && go mod init ref >/dev/null 2>&1 && go get github.com/robfig/cron/v3@v3.0.1 >/dev/null 2>&1
  go run ref.go /s/cases.txt > /o/ref-robfig.txt
  echo \"robfig/cron v3.0.1, \$(go version)\" >> /o/versions.txt
  chown $U /o/ref-robfig.txt"
wc -l "$OUT"/ref-*.txt
