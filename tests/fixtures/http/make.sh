#!/bin/sh
# http.ts 기준: app/ 을 Spring Boot 3.5.16(Spring 6.2)·4.2.1(Spring 7)로 빌드해 띄우고
#   boot3·boot4 .cases.tsv     표에 적은 예외를 실제로 일으킨 요청의 (상태 코드, 던져진 예외)
#   boot3·boot4 .nohandler.tsv 정적 리소스 매핑을 끈 앱에서 없는 URL
#   boot3·boot4 .status.tsv·.headers.tsv  HttpStatus·HttpHeaders 상수
#   iana-status.csv·iana-fields.csv       IANA 등록부 (받은 그대로)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
for v in boot3:3.5.16 boot4:4.2.1; do
  name=${v%%:*}; boot=${v#*:}
  B=$(mktemp -d)
  cp -R "$HERE/app/." "$B/"
  sed -i.bak "s/<version>BOOT<\/version>/<version>$boot<\/version>/" "$B/pom.xml" && rm "$B/pom.xml.bak"
  docker run --rm -v "$B":/w -v toolmini-m2:/root/.m2 -w /w maven:3.9-eclipse-temurin-21 sh -c 'mvn -q -DskipTests package && cp target/http-1.jar /w/app.jar && chmod a+r /w/app.jar' > "$B/build.log" 2>&1 || { cat "$B/build.log"; exit 1; }
  for mode in run nohandler; do
    docker run --rm -v "$B":/w:ro -v "$OUT":/out -e NAME=$name -e MODE=$mode eclipse-temurin:21-jre java -jar /w/app.jar > "$B/$mode.log" 2>&1 || { tail -30 "$B/$mode.log"; exit 1; }
  done
  rm -rf "$B"
done
curl -fsSL https://www.iana.org/assignments/http-status-codes/http-status-codes-1.csv -o "$OUT/iana-status.csv"
curl -fsSL https://www.iana.org/assignments/http-fields/field-names.csv -o "$OUT/iana-fields.csv"
{ echo "Spring Boot 3.5.16 — $(cat "$OUT/boot3.version.txt")"; echo "Spring Boot 4.2.1 — $(cat "$OUT/boot4.version.txt")"; } > "$OUT/versions.txt"
rm -f "$OUT/boot3.version.txt" "$OUT/boot4.version.txt"
