#!/bin/sh
# /version 기준: cases.json(gen.mjs) 의 버전·범위를 node-semver 7, maven-artifact(Maven 3.9 에 든 것), Gradle 9 내부 VersionParser 로 돌려
# ref-npm.json · ref-maven.json · ref-gradle.json · versions.txt 를 만든다.
# 필요: Docker, Gradle 9 배포본(GRADLE_HOME=…/gradle-9.x). 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
: "${GRADLE_HOME:?GRADLE_HOME 에 Gradle 9 배포본 경로를 주세요}"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
"$HERE/../../../node_modules/.bin/jiti" "$HERE/lists.mjs" "$T"
cp "$HERE/npm.mjs" "$HERE/Ref.java" "$T/"
docker run --rm -v "$T":/t -w /w node:22-slim sh -c 'npm i -s --no-audit --no-fund semver@7.7.3 >/dev/null && cp /t/npm.mjs /w/ && node /w/npm.mjs /t/npm.json' > "$OUT/ref-npm.json"
docker run --rm -v "$T":/t -w /t maven:3.9-eclipse-temurin-21 sh -c '
  J=$(ls /usr/share/maven/lib/maven-artifact-*.jar)
  javac -cp "$J" -d /tmp Ref.java && java -cp "/tmp:$J" Ref mvn-versions.txt mvn-ranges.txt
  basename "$J" .jar > /t/mvn-version.txt' > "$OUT/ref-maven.json"
cp -r "$HERE/gradle/." "$T/g/"
docker run --rm -v toolmini-gradle:/root/.gradle -v "$GRADLE_HOME":/opt/gradle:ro -v "$T/g":/fx -v "$T/g":/w -v "$OUT":/out -w /w eclipse-temurin:21-jdk \
  /opt/gradle/bin/gradle --no-daemon -q --console=plain ref
{ echo "node-semver $(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).version)' "$OUT/ref-npm.json")"
  cat "$T/mvn-version.txt"
  echo "Gradle $(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).gradle)' "$OUT/ref-gradle.json")"; } > "$OUT/versions.txt"
