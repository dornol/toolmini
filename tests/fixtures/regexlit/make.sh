#!/bin/sh
# regexlit.ts 기준: Java 21 로 Pattern.compile 줄을 실제로 컴파일·실행, Python 3.13 으로 re 호출을 해석 (Ref.java·ref.py)
# 사용: sh make.sh <작업 폴더: cases.json> [출력 폴더(기본: 이 폴더)]
set -e
W=$(cd "$1" && pwd)
OUT=$(cd "${2:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/fx:ro -v "$W":/w:ro -v "$OUT":/out python:3.13-slim python -I /fx/gen-java.py > /dev/null
docker run --rm -v "$(pwd)":/fx:ro -v "$W":/w:ro -v "$OUT":/out python:3.13-slim python -I /fx/ref.py > "$OUT/versions.txt"
docker run --rm -v "$W":/w:ro -v "$OUT":/out -w /tmp eclipse-temurin:21-jdk sh -c 'cp /out/Cases.java . && javac -encoding UTF-8 -d . Cases.java && java -cp . Cases && rm /out/Cases.java' >> "$OUT/versions.txt"
cat "$OUT/versions.txt"
