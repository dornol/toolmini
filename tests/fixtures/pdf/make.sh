#!/bin/sh
# PDF 도구(pdf.ts) 고정 자료. 가상의 문서만 쓴다.
# - a.pdf: LibreOffice 가 HTML 에서 만든 A4 세로 3쪽 (쪽마다 "A문서 N쪽")
# - b.pdf: LibreOffice 가 만든 Letter 가로 2쪽 ("B문서 N쪽")
# - a-rot.pdf: qpdf 로 a.pdf 의 2쪽을 90도 돌린 것 (/Rotate 가 있는 입력)
# - a-locked.pdf: qpdf 로 a.pdf 에 AES-256 암호 (열기 암호 pw-1234)
# - a-rc4.pdf: qpdf 로 a.pdf 에 RC4 128 암호 (열기 암호 pw-1234, 옛 방식)
# - dot.png, photo.jpg: ImageMagick 으로 만든 작은 그림 (그림 → PDF)
# - *.info.txt: pdfinfo 가 본 쪽 수·쪽 크기 (정답)
# 필요: Docker
set -eu
cd "$(dirname "$0")"
printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends libreoffice-writer-nogui qpdf poppler-utils imagemagick fonts-noto-cjk >/dev/null && rm -rf /var/lib/apt/lists/*\n' | docker build -q -t toolmini-pdffx - >/dev/null
docker run --rm -e HOME=/tmp -e LANG=C.UTF-8 -v "$PWD":/w -w /tmp toolmini-pdffx sh -c '
set -e
page() { printf "<p style=\"page-break-before:always\">%s</p>" "$1"; }
printf "<html><head><meta charset=utf-8><style>@page{size:A4 portrait;margin:2cm}</style></head><body><p>A문서 1쪽</p>%s%s</body></html>" "$(page "A문서 2쪽")" "$(page "A문서 3쪽")" > a.html
printf "<html><head><meta charset=utf-8><style>@page{size:11in 8.5in;margin:2cm}</style></head><body><p>B문서 1쪽</p>%s</body></html>" "$(page "B문서 2쪽")" > b.html
soffice --headless --convert-to pdf:writer_web_pdf_Export --outdir /tmp/out a.html b.html >/dev/null 2>&1
cp /tmp/out/a.pdf /tmp/out/b.pdf /w/
qpdf /w/a.pdf --rotate=+90:2 /w/a-rot.pdf
qpdf /w/a.pdf --encrypt pw-1234 owner-5678 256 -- /w/a-locked.pdf
qpdf /w/a.pdf --allow-weak-crypto --encrypt pw-1234 owner-5678 128 --use-aes=n -- /w/a-rc4.pdf
convert -size 40x30 xc:"#d05028" /w/dot.png
convert -size 60x80 gradient:"#2050d0-#f0f0f0" -quality 85 /w/photo.jpg
for f in a b a-rot; do pdfinfo -f 1 -l 9 /w/$f.pdf | grep -E "^(Pages|Page +[0-9]+ (size|rot))" > /w/$f.info.txt; done
pdfinfo -upw pw-1234 /w/a-locked.pdf | grep -E "^(Pages|Encrypted)" > /w/a-locked.info.txt
soffice --version | head -1 | cut -d" " -f1-2 > /w/soffice-version.txt
qpdf --version | head -1 >> /w/soffice-version.txt
chown -R '"$(id -u):$(id -g)"' /w
'
