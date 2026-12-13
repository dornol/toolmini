#!/bin/sh
# CSV·엑셀 도구(csv.ts) 고정 자료. gen.py 의 가상 주문 표로:
# - orders-openpyxl.xlsx: openpyxl 이 쓴 xlsx
# - orders-lo.xlsx: LibreOffice 가 다시 저장한 xlsx (공유 문자열·스타일·수식 계산값)
# - *.values.json: openpyxl 이 읽은 셀 값 (정답)
# - orders-utf8.csv: LibreOffice 가 내보낸 첫 시트 CSV, orders-utf8-bom.csv / orders-cp949.csv 는 그 인코딩만 바꾼 것
# - damaged.csv: damaged-source.csv 를 LibreOffice 가 기본 설정(특수 숫자 인식)으로 열었다 보이는 대로 저장한 것
#   (엑셀에서 CSV 를 열었다 저장할 때와 같은 손상: 앞자리 0 사라짐, 긴 숫자 지수 표기)
# 필요: Docker
set -eu
cd "$(dirname "$0")"
printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends libreoffice-calc-nogui python3-openpyxl fonts-noto-cjk >/dev/null && rm -rf /var/lib/apt/lists/*\n' | docker build -q -t toolmini-csvfx - >/dev/null
docker run --rm -e HOME=/tmp -e LANG=C.UTF-8 -v "$PWD":/w -w /w toolmini-csvfx sh -c '
set -e
python3 gen.py make orders-openpyxl.xlsx
cd /tmp && cp /w/orders-openpyxl.xlsx in.xlsx
soffice --headless --convert-to xlsx:"Calc MS Excel 2007 XML" --outdir /tmp/lo in.xlsx >/dev/null 2>&1
cp /tmp/lo/in.xlsx /w/orders-lo.xlsx
soffice --headless --convert-to "csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,1" --outdir /tmp/csv /tmp/lo/in.xlsx >/dev/null 2>&1
cp /tmp/csv/*.csv /w/orders-utf8.csv
cd /w
python3 gen.py dump orders-openpyxl.xlsx orders-openpyxl.values.json
python3 gen.py dump orders-lo.xlsx orders-lo.values.json
printf "주문번호,전화,카드번호,우편번호\n00123,01012345678,1234567890123456789,06236\n00124,01098765432,9876543210987654,04524\n" > damaged-source.csv
cd /tmp && cp /w/damaged-source.csv raw.csv
soffice --headless --infilter="CSV:44,34,76,1,,1042,false,false,false,false,true" --convert-to "csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,true,false,false" --outdir /tmp/dmg raw.csv >/dev/null 2>&1
cp /tmp/dmg/raw.csv /w/damaged.csv
soffice --version | cut -d" " -f1-2 > /w/soffice-version.txt
chown -R '"$(id -u):$(id -g)"' /w
'
printf '\357\273\277' | cat - orders-utf8.csv > orders-utf8-bom.csv
iconv -f UTF-8 -t CP949 orders-utf8.csv > orders-cp949.csv
