#!/bin/sh
# Markdown → DOCX (md-docx.ts) 고정 자료. cases/*.md 를 gen.mjs 로 docx 로 만든 뒤 (그림·mermaid 자리는 stub.mjs 의 PNG)
# - <이름>.pandoc.md: pandoc 3.14 가 우리 docx 를 읽어 GFM 으로 (정답: <이름>.ref.md = pandoc 이 원래 md 를 읽은 것)
# - <이름>.lo.txt: LibreOffice Writer 가 뽑은 글, lo-pages.txt: LibreOffice 로 PDF 를 만든 쪽 수
# - validate.txt: Open XML SDK 3.3 스키마 검사 (Word 가 복구 창을 띄울 문서를 잡는다)
# - <이름>.notes.txt: 변환 알림 (넣지 못한 그림)
# 필요: Docker (pandoc/core, tests/fixtures/docx 의 LibreOffice 이미지, .NET SDK 9)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
"$ROOT/node_modules/.bin/jiti" "$HERE/gen.mjs" "$T"
cp "$HERE"/cases/*.md "$T/"
for f in "$T"/*.docx; do
	n=$(basename "$f" .docx)
	docker run --rm -v "$T":/data pandoc/core:3.14 "$n.docx" -t gfm --wrap=none -o "$n.pandoc.md"
	docker run --rm -v "$T":/data pandoc/core:3.14 "$n.md" -f gfm -t gfm --wrap=none -o "$n.ref.md"
done
printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends libreoffice-writer-nogui python3-docx fonts-noto-cjk >/dev/null && rm -rf /var/lib/apt/lists/*\n' | docker build -q -t toolmini-docxfx - >/dev/null
docker run --rm -e HOME=/tmp -e LANG=C.UTF-8 -v "$T":/w -w /w toolmini-docxfx sh -c '
set -e
soffice --headless --convert-to "txt:Text (encoded):UTF8" --outdir /tmp/t *.docx >/dev/null 2>&1
soffice --headless --convert-to pdf --outdir /tmp/p *.docx >/dev/null 2>&1
for f in /tmp/t/*.txt; do n=$(basename "$f" .txt); sed "1s/^\xEF\xBB\xBF//" "$f" > "$n.lo.txt"; done
for f in /tmp/p/*.pdf; do printf "%s: %s\n" "$(basename "$f" .pdf)" "$(python3 -c "import re,sys;print(len(re.findall(rb\"/Type\\s*/Page[^s]\", open(sys.argv[1],\"rb\").read())))" "$f")"; done > lo-pages.txt
soffice --version | head -1 | cut -d" " -f1-2 > soffice.txt
'
docker run --rm -v "$HERE/validate":/src:ro -v "$T":/d -v toolmini-nuget:/root/.nuget mcr.microsoft.com/dotnet/sdk:9.0 sh -c 'cp -r /src /tmp/v && cd /tmp/v && dotnet run -v q -- /d/*.docx > /d/validate.txt'
{
	docker run --rm pandoc/core:3.14 --version | head -1
	cat "$T/soffice.txt"
	echo "DocumentFormat.OpenXml 3.3.0"
} > "$T/versions.txt"
for f in "$T"/*.pandoc.md "$T"/*.ref.md "$T"/*.lo.txt "$T"/*.notes.txt "$T"/lo-pages.txt "$T"/validate.txt "$T"/versions.txt; do
	cp "$f" "$OUT/"
done
