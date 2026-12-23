#!/bin/sh
# sechead.ts 가 만든 설정을 실제로: (1) Spring Boot 3.5.16·4.2.1 + Spring Security 로 컴파일해 띄워 응답 헤더 (boot3·boot4 .plain·.custom .txt)
# (2) nginx 1.24·최신에 add_header 조각을 넣어 nginx -t 와 curl -si (nginx-1.24.txt·nginx-latest.txt)
# 브라우저 쪽은 make-browser.sh. 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
for v in boot3:3.5.16 boot4:4.2.1; do
  name=${v%%:*}; boot=${v#*:}
  B=$(mktemp -d)
  cp -R "$HERE/app/." "$B/"
  (cd "$ROOT" && node_modules/.bin/jiti "$HERE/gen.mjs" "$B" "$B/nginx")
  sed -i.bak "s/<version>BOOT<\/version>/<version>$boot<\/version>/" "$B/pom.xml" && rm "$B/pom.xml.bak"
  docker run --rm -v "$B":/w -v toolmini-m2:/root/.m2 -w /w maven:3.9-eclipse-temurin-21 sh -c 'mvn -q -DskipTests package && cp target/sechead-1.jar /w/app.jar && chmod a+r /w/app.jar' > "$B/build.log" 2>&1 || { cat "$B/build.log"; exit 1; }
  for p in plain custom; do
    docker run --rm -v "$B":/w:ro -v "$OUT":/out -e NAME=$name eclipse-temurin:21-jre java -jar /w/app.jar --spring.profiles.active=$p > "$B/$p.log" 2>&1 || { tail -30 "$B/$p.log"; exit 1; }
  done
  [ "$name" = boot3 ] && cp -R "$B/nginx" "$OUT/.nginx-conf"
  rm -rf "$B"
done
{ cat "$OUT/boot3.version.txt"; echo; cat "$OUT/boot4.version.txt"; echo; } > "$OUT/versions.txt"
rm -f "$OUT/boot3.version.txt" "$OUT/boot4.version.txt"
for img in nginx:1.24-alpine nginx:alpine; do
  tag=$( [ "$img" = nginx:alpine ] && echo latest || echo 1.24 )
  c=$(docker run -d -v "$OUT/.nginx-conf":/etc/nginx/conf.d:ro "$img")
  sleep 1
  docker exec "$c" nginx -t > "$OUT/nginx-$tag.txt" 2>&1 || { cat "$OUT/nginx-$tag.txt"; docker rm -f "$c" >/dev/null; exit 1; }
  echo "$(docker exec "$c" nginx -v 2>&1)" >> "$OUT/versions.txt"
  for p in / /missing /app /own; do
    echo "### $p" >> "$OUT/nginx-$tag.txt"
    docker run --rm --network container:"$c" curlimages/curl -si "http://127.0.0.1$p" | sed -e '/^\r$/,$d' -e 's/\r$//' | grep -vi '^date:' >> "$OUT/nginx-$tag.txt"
    echo >> "$OUT/nginx-$tag.txt"
  done
  docker rm -f "$c" >/dev/null
done
rm -rf "$OUT/.nginx-conf"
