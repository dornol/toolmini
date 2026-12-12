#!/bin/sh
# 의존성 트리 분석기(deps.ts) 시험 자료: ../spring/app 을 Gradle 로, maven/pom.xml 을 Maven(Docker)으로 돌려 트리 출력을 남긴다.
# 필요: Docker, JDK 17+ 와 Gradle 9 (GRADLE=경로). 사용: sh tests/fixtures/deps/make.sh
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
GRADLE=${GRADLE:-gradle}
( cd ../spring/app
  $GRADLE -q --no-daemon dependencies --configuration runtimeClasspath > "$OUT/gradle-runtime.txt"
  $GRADLE -q --no-daemon dependencies --configuration runtimeClasspath -Pconflicts > "$OUT/gradle-conflicts.txt"
  $GRADLE -q --no-daemon dependencies -Pconflicts > "$OUT/gradle-all.txt"
  $GRADLE -q --no-daemon dependencies --configuration runtimeClasspath -PbootVersion=4.0.10 > "$OUT/gradle-boot4.txt"
  $GRADLE -q --no-daemon dependencyInsight --configuration runtimeClasspath --dependency guava -Pconflicts > "$OUT/gradle-insight-guava.txt" )
# Maven: 저장소 내려받기는 이름 있는 볼륨에 둔다. -B 로 색 끄기
M="docker run --rm -v toolmini-m2:/root/.m2 -v $OUT/maven:/p -w /p maven:3.9-eclipse-temurin-21 mvn -B"
$M -q dependency:tree -DoutputFile=/dev/stdout > "$OUT/mvn-tree.txt" 2>/dev/null || true
$M dependency:tree > "$OUT/mvn-tree-log.txt" || true
$M dependency:tree -Dverbose > "$OUT/mvn-tree-verbose.txt" || true
sed -i.bak '/Downloading from\|Downloaded from\|Progress (/d' "$OUT"/mvn-tree*.txt && rm -f "$OUT"/mvn-tree*.txt.bak
rm -rf maven/target
ls -la "$OUT"
