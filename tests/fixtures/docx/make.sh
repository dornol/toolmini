#!/bin/sh
# docx 읽기(docx.ts) 고정 자료.
# - minutes.docx: gen.py 가 python-docx 로 만든 가상 회의록 (제목·목록·굵게/기울임·위아래 첨자·링크·세로/가로 병합 표·머리글·바닥글·그림)
# - minutes-lo.docx: LibreOffice 가 같은 문서를 다시 저장한 것 (다른 프로그램이 쓴 docx 모양)
# - *.txt: LibreOffice 가 뽑은 텍스트 (정답 비교용)
# 필요: Docker. 이미지는 tests/fixtures/csv/make.sh 와 같은 바탕에 Writer·python-docx 를 더한 것
set -eu
cd "$(dirname "$0")"
printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends libreoffice-writer-nogui python3-docx fonts-noto-cjk >/dev/null && rm -rf /var/lib/apt/lists/*\n' | docker build -q -t toolmini-docxfx - >/dev/null
docker run --rm -e HOME=/tmp -e LANG=C.UTF-8 -v "$PWD":/w -w /w toolmini-docxfx sh -c '
set -e
python3 gen.py minutes.docx
cd /tmp && cp /w/minutes.docx in.docx
soffice --headless --convert-to docx:"MS Word 2007 XML" --outdir /tmp/lo in.docx >/dev/null 2>&1
cp /tmp/lo/in.docx /w/minutes-lo.docx
soffice --headless --convert-to "txt:Text (encoded):UTF8" --outdir /tmp/t1 /w/minutes.docx >/dev/null 2>&1
soffice --headless --convert-to "txt:Text (encoded):UTF8" --outdir /tmp/t2 /tmp/lo/in.docx >/dev/null 2>&1
cp /tmp/t1/minutes.txt /w/minutes.txt
cp /tmp/t2/in.txt /w/minutes-lo.txt
soffice --version | cut -d" " -f1-2 > /w/soffice-version.txt
chown -R '"$(id -u):$(id -g)"' /w
'
