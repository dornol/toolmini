#!/bin/sh
# OpenRewrite(rewrite-spring)의 Spring Boot 업그레이드 레시피를 Boot 2.7 합성 프로젝트(이 폴더의 pom.xml + ../boot 의 코드·설정)에
# 돌려 바꾼 내용을 patch 로 남긴다 → boot3_5.patch·boot4_0.patch, versions.txt. bootupgrade.ts 가 같은 곳을 짚는지 비교한다
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
PLUGIN=${PLUGIN:-6.46.1}
SPRING=${SPRING:-6.37.1}
for r in 3_5 4_0; do
  T=$(mktemp -d)
  mkdir -p "$T/src/main/java/com/example/legacy" "$T/src/main/resources/META-INF"
  cp "$HERE/pom.xml" "$T/"
  cp "$HERE/../boot/LegacyConfig.java" "$T/src/main/java/com/example/legacy/"
  cp "$HERE/../boot/legacy.yml" "$T/src/main/resources/application.yml"
  cp "$HERE/../boot/spring.factories" "$T/src/main/resources/META-INF/"
  major=${r%_*}
  docker run --rm -v "$T":/p -v toolmini-m2:/root/.m2 -w /p maven:3.9-eclipse-temurin-21 \
    mvn -B -q -e org.openrewrite.maven:rewrite-maven-plugin:$PLUGIN:dryRun \
      -Drewrite.recipeArtifactCoordinates=org.openrewrite.recipe:rewrite-spring:$SPRING \
      -Drewrite.activeRecipes=org.openrewrite.java.spring.boot$major.UpgradeSpringBoot_$r > "$T/log.txt" 2>&1 || { grep -E "ERROR|Caused" "$T/log.txt" | grep -v "^\s*at " | head -20; exit 1; }
  cp "$T/target/rewrite/rewrite.patch" "$OUT/boot$r.patch"
  rm -rf "$T"
done
printf 'rewrite-maven-plugin %s\nrewrite-spring %s\n' "$PLUGIN" "$SPRING" > "$OUT/versions.txt"
