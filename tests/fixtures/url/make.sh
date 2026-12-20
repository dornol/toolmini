#!/bin/sh
# url.ts 기준값: cases.json 을 Python 3.13 urllib.parse(ref-python.json)와 Java 21 URLEncoder·URLDecoder(ref-java.json)로
# 사용: sh tests/fixtures/url/make.sh [출력 폴더]
set -e
OUT=$(cd "${1:-.}" && pwd)
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/s:ro python:3.13-slim python -I /s/ref.py /s/cases.json > "$OUT/ref-python.json"
docker run --rm -v "$(pwd)":/s:ro eclipse-temurin:21-jdk java /s/Ref.java /s/cases.json > "$OUT/ref-java.json"
