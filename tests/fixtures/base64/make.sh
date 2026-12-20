#!/bin/sh
# Base64 디코딩 기준: cases.json 을 Java 21 Base64(Ref.java)·Python base64(ref.py)로 읽는다
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/fx:ro -v "$OUT":/out eclipse-temurin:21-jdk java /fx/Ref.java > "$OUT/versions.txt"
docker run --rm -v "$(pwd)":/fx:ro -v "$OUT":/out python:3.13-slim python -I /fx/ref.py >> "$OUT/versions.txt"
cat "$OUT/versions.txt"
