#!/bin/sh
# HTML → Markdown 확인: cases.mjs 의 HTML(GFM 명세 예제의 cmark-gfm 출력 + 합성 페이지)을 htmlToMarkdown 으로 바꾼 md 를
# cmark-gfm 0.29.0.gfm.13 (table·strikethrough·autolink·tasklist 확장) 으로 다시 그려 rendered.json 에 담는다
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
"$ROOT/node_modules/.bin/jiti" "$HERE/cases.mjs" "$T/md"
printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends python3 cmark-gfm >/dev/null && rm -rf /var/lib/apt/lists/*\n' | docker build -q -t toolmini-cmarkgfm - >/dev/null
docker run --rm -v "$T":/w -v "$OUT":/out toolmini-cmarkgfm python3 -I -c '
import json, os, subprocess, hashlib
d = "/w/md"; res = {}
for f in sorted(os.listdir(d)):
    md = open(os.path.join(d, f), "rb").read()
    html = subprocess.run(["cmark-gfm", "--unsafe", "-e", "table", "-e", "strikethrough", "-e", "autolink", "-e", "tasklist"], input=md, capture_output=True, check=True).stdout.decode()
    res[f[:-3]] = {"md": hashlib.sha256(md).hexdigest()[:16], "html": html}
open("/out/rendered.json", "w").write(json.dumps(res, ensure_ascii=False, indent=0, sort_keys=True) + "\n")
os.chown("/out/rendered.json", '"$(id -u)"', '"$(id -g)"')
'
docker run --rm toolmini-cmarkgfm cmark-gfm --version | head -1 > "$OUT/versions.txt"
