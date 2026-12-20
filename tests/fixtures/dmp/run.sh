#!/bin/sh
# minidump 들을 rust-minidump 의 minidump-stackwalk 0.28.1 (기호 없이)로 읽어 비교할 것만 <출력>/stackwalk.json 에 남긴다
# 사용: sh run.sh <덤프 폴더> <출력 폴더>
set -e
D=$(cd "$1" && pwd)
OUT=$(cd "$2" && pwd)
cd "$(dirname "$0")"
docker run --rm --platform linux/amd64 -v "$D":/d:ro -v "$OUT":/out -v "$(pwd)":/fx:ro -v toolmini-stackwalk:/sw python:3.13-slim sh -c '
set -e
if [ ! -x /sw/minidump-stackwalk ]; then
  cd /tmp && python -c "import urllib.request; urllib.request.urlretrieve(\"https://github.com/rust-minidump/rust-minidump/releases/download/v0.28.1/minidump-stackwalk-x86_64-unknown-linux-musl.tar.xz\", \"s.tar.xz\")"
  echo "8ed65435b6fc4110e53ff4a6ec475b9f198b92dd51924fc9cee00d0c44c872c0  s.tar.xz" | sha256sum -c - >/dev/null && tar xf s.tar.xz && cp */minidump-stackwalk /sw/
fi
mkdir -p /w
for f in /d/*.dmp; do /sw/minidump-stackwalk --json "$f" > /w/$(basename "$f" .dmp).json 2>/dev/null || true; done
python -I /fx/reduce.py
/sw/minidump-stackwalk --version > /out/versions.txt'
