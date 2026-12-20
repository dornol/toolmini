#!/bin/sh
# gen.mjs 가 만든 QR(PNG·SVG)을 실제 디코더로 읽는다: zbar(debian:trixie-slim, SVG 는 librsvg 로 PNG 로), ZXing 3.5.3(Java, ResultParser 로 Wi-Fi·vCard·mailto·SMS 해석)
# 사용: sh run.sh <생성 폴더> <출력 폴더>
set -e
GEN=$(cd "$1" && pwd)
OUT=$(cd "$2" && pwd)
cd "$(dirname "$0")"
FX=$(pwd)
W=$(mktemp -d); chmod 777 "$W"
docker run --rm -v "$GEN":/g:ro -v "$W":/w -v "$OUT":/out -v "$FX":/fx:ro debian:trixie-slim sh /fx/zbar.sh
docker run --rm -v "$FX":/fx:ro -v toolmini-m2:/root/.m2 -v "$W":/w maven:3.9-eclipse-temurin-21 sh -c 'mvn -q dependency:copy -Dartifact=com.google.zxing:core:3.5.3 -DoutputDirectory=/w/lib && mvn -q dependency:copy -Dartifact=com.google.zxing:javase:3.5.3 -DoutputDirectory=/w/lib' >/dev/null
docker run --rm -v "$W":/g:ro -v "$OUT":/out -v "$FX":/fx:ro eclipse-temurin:21-jdk sh -c 'java -cp "/g/lib/*" /fx/Dec.java'
{ cat "$OUT/zbar-version.txt" | sed 's/^/zbar /'; echo "zxing 3.5.3"; } > "$OUT/versions.txt"; rm -f "$OUT/zbar-version.txt"
rm -rf "$W"
