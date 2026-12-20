#!/bin/sh
# 컨테이너 안: SVG 를 rsvg-convert 로 PNG 로 바꾸고(<id>.svg.png, /w), zbarimg 로 PNG·SVG 결과를 읽어 /out/zbar.tsv (key, 글 hex)
set -e
apt-get update -qq >/dev/null && apt-get install -y -qq zbar-tools librsvg2-bin xxd >/dev/null 2>&1
cp /g/* /w/
cd /w
for f in *.svg; do rsvg-convert -w 800 -b white "$f" -o "${f}.png"; done
: > /out/zbar.tsv
while IFS="$(printf '\t')" read -r id ecc ver hex; do
  for k in "$id.png" "$id.svg.png"; do
    t=$(zbarimg -q --raw -Sbinary "$k" 2>/dev/null | xxd -p | tr -d '\n' || true)
    printf '%s\t%s\n' "$k" "$t" >> /out/zbar.tsv
  done
done < cases.tsv
zbarimg --version | head -1 > /out/zbar-version.txt
