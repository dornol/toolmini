#!/bin/sh
# config.ts 기준값: Spring Boot 가 이 폴더의 values.yml·values.properties 를 읽은 결과(<파일>.spring.txt)와
# 환경변수 이름 대응(env.spring.txt: SystemEnvironmentPropertyMapper). Boot 3.5 와 4.2 결과가 같아야 한다.
# 사용: sh tests/fixtures/config/make.sh [출력 폴더]
set -e
cd "$(dirname "$0")"
SRC=$(pwd)
OUT=$(cd "${1:-.}" && pwd)
M=https://repo1.maven.org/maven2
run() { # boot spring snakeyaml 접미사
  J=$(mktemp -d); W=$(mktemp -d)
  for j in org/springframework/boot/spring-boot/$1/spring-boot-$1.jar org/springframework/spring-core/$2/spring-core-$2.jar \
    org/springframework/spring-beans/$2/spring-beans-$2.jar org/yaml/snakeyaml/$3/snakeyaml-$3.jar commons-logging/commons-logging/1.3.5/commons-logging-1.3.5.jar; do
    curl -fsSL -o "$J/$(basename $j)" "$M/$j"
  done
  cp values.yml values.properties env-keys.txt env-names.txt "$W/"
  docker run --rm -v "$SRC/Ref.java":/Ref.java:ro -v "$J":/j:ro -v "$W":/w eclipse-temurin:21-jdk sh -ec "java -cp '/j/*' /Ref.java /w && chown -R $(id -u) /w"
  for f in values.yml.spring.txt values.properties.spring.txt env.spring.txt; do cp "$W/$f" "$OUT/$4$f"; done
  echo "$4: spring-boot $1, spring $2, snakeyaml $3" >> "$OUT/versions.txt"
  rm -rf "$J" "$W"
}
: > "$OUT/versions.txt"
run 3.5.16 6.2.17 2.4 boot3-
run 4.2.1 7.1.1 2.5 ""
