#!/bin/sh
# /ascii ASCII 아트 기준: gen.mjs 의 그림을 Pillow 12 로 흰 배경 합성·밝기·면적 평균 축소 → ref.json (칸 밝기, 정수)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
"$ROOT/node_modules/.bin/jiti" "$HERE/gen.mjs" "$T/img"
cp "$HERE/ref.py" "$HERE/cases.json" "$T/"
docker run --rm -v "$T":/t -v toolmini-pip:/root/.cache/pip -w /t python:3.13-slim sh -c 'pip install -q --root-user-action=ignore pillow==12.0.0 2>/dev/null; python ref.py img cases.json' > "$OUT/ref.json"
docker run --rm -v toolmini-pip:/root/.cache/pip python:3.13-slim sh -c 'pip install -q --root-user-action=ignore pillow==12.0.0 2>/dev/null; python -c "import PIL, sys; print(\"Python\", sys.version.split()[0]); print(\"Pillow\", PIL.__version__)"' > "$OUT/versions.txt"
