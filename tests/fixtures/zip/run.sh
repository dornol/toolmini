#!/bin/sh
# zip.ts·epub.ts 결과를 실제 도구로 확인한다: unzip -t·zipinfo·7z t·Python zipfile·Java ZipFile, epubcheck 5.2.1
# 그리고 남의 도구(Info-ZIP·stdin 스트리밍·jar·7-Zip·Python ZIP64)가 만든 zip 을 <출력>/foreign 에 (없을 때만 새로)
# 사용: sh run.sh <생성 폴더> <출력 폴더>
set -e
GEN=$(cd "$1" && pwd)
OUT=$(cd "$2" && pwd)
cd "$(dirname "$0")"
docker run --rm -e TZ=Asia/Seoul -v "$GEN":/g:ro -v "$OUT":/out -v "$(pwd)":/fx:ro -v toolmini-epubcheck:/ec eclipse-temurin:21-jdk bash -c '
set -e
apt-get update -qq >/dev/null && apt-get install -y -qq unzip zip p7zip-full python3 curl >/dev/null 2>&1
[ -f /ec/epubcheck-5.2.1/epubcheck.jar ] || (cd /ec && curl -fsSL -o e.zip https://github.com/w3c/epubcheck/releases/download/v5.2.1/epubcheck-5.2.1.zip && unzip -q e.zip && rm e.zip)
[ -d /out/foreign ] || bash /fx/foreign.sh
cd /g
: > /out/unzip.txt
for f in *.zip *.epub; do
  echo "== $f" >> /out/unzip.txt
  unzip -tq "$f" >> /out/unzip.txt 2>&1 || echo "unzip FAIL $?" >> /out/unzip.txt
  zipinfo -1 "$f" >> /out/unzip.txt 2>&1
  7z t -bd "$f" 2>&1 | grep -E "^(Everything is Ok|ERROR|Files:|Sub items Errors)" >> /out/unzip.txt || echo "7z FAIL" >> /out/unzip.txt
done
python3 /fx/check.py /g/*.zip /g/*.epub > /out/python.json
python3 /fx/check.py /out/foreign/* > /out/foreign-python.json
java /fx/ZipCheck.java /g/*.zip /g/*.epub > /out/java.tsv
for f in *.epub; do java -jar /ec/epubcheck-5.2.1/epubcheck.jar -q --json /out/epubcheck-$f.json "$f" >/dev/null 2>&1 || true; done
{ unzip -v | head -1; zip -v | sed -n 2p; 7z | sed -n 2p; python3 --version; java -version 2>&1 | head -1; echo epubcheck 5.2.1; } > /out/versions.txt
'
