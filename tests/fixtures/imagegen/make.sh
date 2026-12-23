#!/bin/sh
# 테스트 이미지 생성 기준: gen.mjs 로 파일을 만들고 Docker 의 Pillow 12·ImageMagick·exiftool·rsvg-convert(ref.py), JDK 8·21 ImageIO(Ref.java) 로 읽는다
# → <출력 폴더>/ref.json, ref-java8.json, ref-java21.json, versions.txt, cases.json
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
(cd "$ROOT" && node_modules/.bin/jiti "$HERE/gen.mjs" "$T")
cp "$HERE/ref.py" "$HERE/Ref.java" "$T/"
docker run --rm -v "$T":/w -w /w python:3.13-slim sh -c '
  apt-get update -qq >/dev/null && apt-get install -y -qq --no-install-recommends imagemagick libimage-exiftool-perl librsvg2-bin libxml2-utils >/dev/null 2>&1
  pip install -q pillow==12.0.0 2>/dev/null >/dev/null
  python ref.py /w > ref.json
  { python -c "import PIL; print(\"Pillow\", PIL.__version__)"; identify -version | head -1; echo "exiftool $(exiftool -ver)"; rsvg-convert --version; } > versions.txt'
for j in 8 21; do
  docker run --rm -v "$T":/w -w /w eclipse-temurin:$j-jdk sh -c "mkdir -p /tmp/c && javac -d /tmp/c Ref.java && java -cp /tmp/c Ref /w > ref-java$j.json && java -version 2>&1 | head -1 >> versions.txt"
done
cp "$T/ref.json" "$T/ref-java8.json" "$T/ref-java21.json" "$T/versions.txt" "$T/cases.json" "$OUT/"
