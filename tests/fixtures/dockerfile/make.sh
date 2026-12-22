#!/bin/sh
# dockerfile.ts 점검 규칙 기준값: 이 폴더의 *.Dockerfile 마다 docker buildx build --call=check 결과(JSON)를 <이름>.check.json 으로 남긴다.
# 빌드는 하지 않는다 (베이스 이미지 설정만 받는다). 사용: sh tests/fixtures/dockerfile/make.sh [출력 폴더]
set -e
cd "$(dirname "$0")"
OUT=$(cd "${1:-.}" && pwd)
CTX=$(mktemp -d)
trap 'rm -rf "$CTX" 2>/dev/null || :' EXIT
for f in *.Dockerfile; do
  docker buildx build -q --call=check,format=json -f "$f" "$CTX" > "$OUT/${f%.Dockerfile}.check.json" 2>/dev/null || true
done
echo "$(docker buildx version | cut -d' ' -f1-2), $(docker version -f 'engine {{.Server.Version}}')" > "$OUT/versions.txt"
ls "$OUT"/*.check.json | wc -l
