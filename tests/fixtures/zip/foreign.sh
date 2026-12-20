#!/bin/bash
# 컨테이너 안: 남의 도구로 zip 을 만든다 (/out/foreign/*.zip) — 우리 읽기(listEntries·readEntry)를 시험하는 데 씀
set -e
F=/out/foreign; mkdir -p $F; W=$(mktemp -d); cd $W
mkdir -p src/한글폴더 empty-dir
printf 'hello\n%.0s' $(seq 200) > src/hello.txt
printf '가나다\n%.0s' $(seq 100) > "src/한글폴더/문서 1.txt"
head -c 5000 /dev/urandom > src/rand.bin; : > src/empty.txt
touch -d '2026-12-20 13:45:58' src/hello.txt "src/한글폴더/문서 1.txt" src/rand.bin src/empty.txt
# Info-ZIP zip (디렉터리 항목·UTF-8 이름·확장 필드), stdin 스트리밍(데이터 설명자·ZIP64 표시)
zip -q -r -X $F/infozip.zip src empty-dir
cat src/hello.txt | zip -q -fz $F/stream.zip -
# Java jar (데이터 설명자, META-INF/MANIFEST.MF)
jar cf $F/java.jar -C src .
# 7-Zip (UTF-8 이름)
7z a -tzip -bd -mx=9 $F/7z.zip ./src >/dev/null
# Python zipfile: 저장·deflate, 강제 ZIP64, 주석
python3 - <<'PY'
import zipfile
with zipfile.ZipFile('/out/foreign/python-zip64.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    z.comment = b'zip comment here'
    with z.open('forced64.txt', 'w', force_zip64=True) as w: w.write(b'zip64 extra field\n' * 100)
    z.writestr(zipfile.ZipInfo('stored/한글.txt', (2026, 12, 20, 13, 45, 58)), '저장 방식'.encode(), compress_type=zipfile.ZIP_STORED)
    z.writestr('deflated.txt', 'abc' * 1000)
PY
