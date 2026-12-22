#!/bin/sh
# /base64 gzip 칸 기준: Python 3.13(zlib)·GNU gzip 으로 시험 파일 files/*(설명·원본 SHA-256 은 files.json),
# 우리가 만든 압축(cases.json: node_modules/.bin/jiti gen.mjs > cases.json)을 Python 이 푼 결과 → ref.json
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
docker run --rm -v "$HERE":/fx:ro -v "$OUT":/out python:3.13-slim python /fx/make.py /fx /out
