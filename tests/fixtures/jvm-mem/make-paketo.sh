#!/bin/sh
# jvm.ts paketo() 기준값: Paketo libjvm 의 실제 메모리 계산기를 Go 로 돌린 결과 (paketo.txt). 사용: sh tests/fixtures/jvm-mem/make-paketo.sh [출력 폴더]
set -e
cd "$(dirname "$0")"
OUT=$(cd "${1:-.}" && pwd)
LIBJVM=v1.46.0
docker run --rm -v "$(pwd)":/s:ro -v "$OUT":/o golang:1.24 sh -ec "
  mkdir /w && cd /w && cp /s/paketo.go . && go mod init pk >/dev/null 2>&1 && go get github.com/paketo-buildpacks/libjvm@$LIBJVM >/dev/null 2>&1 && go mod tidy >/dev/null 2>&1
  go run paketo.go /s/paketo-cases.txt > /o/paketo.txt 2>/dev/null
  echo 'libjvm $LIBJVM' > /o/paketo-version.txt
  chown $(id -u) /o/paketo.txt /o/paketo-version.txt"
