#!/bin/sh
# 파비콘 세트를 브라우저 밖의 디코더로: Pillow 와 ImageMagick 이 favicon.ico 의 크기·PNG 들을 읽는지 → <출력 폴더>/decoders.txt
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
"$ROOT/node_modules/.bin/jiti" "$HERE/gen.mjs" "$T"
node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1]));require("fs").mkdirSync(process.argv[2]+"/f");for(const f of j.fav)require("fs").writeFileSync(process.argv[2]+"/f/"+f.name,Buffer.from(f.b64,"base64"))' "$T/inputs.json" "$T"
docker run --rm -v "$T/f":/f:ro python:3.13-slim sh -c '
  pip install -q --disable-pip-version-check --root-user-action=ignore pillow==12.0.0 >/dev/null 2>&1
  python3 -I -c "
import json, PIL
from PIL import Image
im = Image.open(\"/f/favicon.ico\")
print(\"Pillow\", PIL.__version__)
print(\"ico sizes\", sorted(im.info[\"sizes\"]))
for s in sorted(im.info[\"sizes\"]):
    im.size = s; im.load(); print(\"ico\", s, im.mode, im.getpixel((s[0]//2, s[1]//2)))
for n in [\"favicon-16x16.png\",\"favicon-32x32.png\",\"apple-touch-icon.png\",\"android-chrome-192x192.png\",\"android-chrome-512x512.png\",\"maskable-512x512.png\"]:
    p = Image.open(\"/f/\" + n); print(n, p.format, p.size, p.mode)
m = json.load(open(\"/f/site.webmanifest\")); print(\"manifest icons\", [(i[\"sizes\"], i.get(\"purpose\", \"any\")) for i in m[\"icons\"]])
"' > "$OUT/decoders.txt"
docker run --rm -v "$T/f":/f:ro alpine:3.22 sh -c 'apk add -q imagemagick >/dev/null 2>&1; magick -version | head -1 | cut -d" " -f2-3; magick identify -format "%m %wx%h %[channels]\n" /f/favicon.ico' | sed 's/^/ImageMagick /' >> "$OUT/decoders.txt"
