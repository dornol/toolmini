#!/bin/sh
# /bytes 진법 변환 기준: cases.json(gen.mjs) 의 값을 Python 3.13(format·int(s, base)·& mask)과 Java 21(BigInteger·Long·Integer) 로 → ref-python.json · ref-java.json
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
docker run --rm -v "$HERE":/fx:ro python:3.13-slim python /fx/ref.py /fx/cases.json > "$OUT/ref-python.json"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).map((x) => x.dec).join("\n"))' "$HERE/cases.json" > "$T/values.txt"
cp "$HERE/Ref.java" "$T/"
docker run --rm -v "$T":/t -w /t eclipse-temurin:21-jdk sh -c 'javac -d /tmp Ref.java && java -cp /tmp Ref values.txt' > "$OUT/ref-java.json"
{ docker run --rm python:3.13-slim python -c 'import sys; print("Python", sys.version.split()[0])'; docker run --rm eclipse-temurin:21-jdk java -version 2>&1 | head -1; } > "$OUT/versions.txt"
