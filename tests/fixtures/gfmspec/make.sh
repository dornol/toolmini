#!/bin/sh
# GFM 스펙(cmark-gfm 0.29.0.gfm.13 의 test/spec.txt) 예제와 cmark-gfm 이 그린 HTML → spec-examples.json, versions.txt
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
TAG=0.29.0.gfm.13
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
docker run --rm -v "$T":/w alpine/git:2.47.2 clone -q --depth 1 -b "$TAG" https://github.com/github/cmark-gfm.git /w/cmark-gfm 2>/dev/null
cp "$HERE/extract.py" "$T/"
# Debian trixie 의 cmark-gfm 꾸러미도 0.29.0.gfm.13
printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends python3 cmark-gfm >/dev/null && rm -rf /var/lib/apt/lists/*\n' | docker build -q -t toolmini-cmarkgfm - >/dev/null
docker run --rm -v "$T":/w -v "$OUT":/out toolmini-cmarkgfm sh -c '
  python3 -I /w/extract.py /w/cmark-gfm/test/spec.txt /out/spec-examples.json
  { echo "spec '"$TAG"'"; cmark-gfm --version | head -1; } > /out/versions.txt
  chown '"$(id -u):$(id -g)"' /out/spec-examples.json /out/versions.txt'
