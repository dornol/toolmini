#!/bin/sh
# /vuln 의 java -version 붙여 넣기 정답: JDK 배포판마다 실제 java -version (stderr) 과 java --version (stdout, 11+)
#  <이름>.version.txt  : java -version 2>&1
#  <이름>.dversion.txt : java --version (JDK 8 에는 없음)
#  <이름>.props.txt    : java -XshowSettings:properties -version 에서 java.version · java.vendor · java.runtime.version (정답)
# 사용: sh tests/fixtures/javaversion/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
while read -r name img; do
  docker run --rm --entrypoint sh "$img" -c '
    echo "@@@ version.txt"; java -version 2>&1
    echo "@@@ dversion.txt"; java --version 2>&1 || true
    echo "@@@ props.txt"; java -XshowSettings:properties -version 2>&1 | grep -E "^ +java\.(version|vendor|runtime\.version|vendor\.version) ="' > "$name.all"
  awk -v n="$name" '/^@@@ /{f=n"."$2; next} {print > f}' "$name.all"
  rm -f -- "$name.all"
  if grep -q "Unrecognized option: --version" "$name.dversion.txt"; then rm -f -- "$name.dversion.txt"; fi
done <<LIST
temurin-8 eclipse-temurin:8-jdk
temurin-11 eclipse-temurin:11-jdk
temurin-17 eclipse-temurin:17-jre
temurin-21 eclipse-temurin:21-jdk
temurin-25 eclipse-temurin:25-jdk
corretto-8 amazoncorretto:8
corretto-21 amazoncorretto:21
zulu-17 azul/zulu-openjdk:17
liberica-21 bellsoft/liberica-openjdk-debian:21
semeru-17 ibm-semeru-runtimes:open-17-jdk
sapmachine-21 sapmachine:21
microsoft-21 mcr.microsoft.com/openjdk/jdk:21-ubuntu
graalvm-21 ghcr.io/graalvm/jdk-community:21
LIST
