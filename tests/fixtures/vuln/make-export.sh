#!/bin/sh
# 브라우저가 내려받은 CSV·Markdown(browser-chromium.json 의 fake.exports)을 실제 프로그램으로 연다 → export-readers.json
#   CSV: LibreOffice Calc 로 열어 xlsx 로 저장한 셀(openpyxl): 수식이 아니라 글인지, 한글·따옴표·줄바꿈이 그대로인지. Python csv 의 줄·칸 수.
#        대조군: 막지 않은 =HYPERLINK(…) 칸은 LibreOffice 가 정말 수식으로 읽는다 (그래야 막은 것이 의미가 있다)
#   엑셀: 우리가 만든 xlsx 를 openpyxl 로 직접 읽고, LibreOffice 로 열어 다시 저장한 것도 읽는다 (칸 형식·틀 고정·필터·굵은 머리줄)
#   Markdown: cmark-gfm(GFM 표 확장)이 그린 HTML 의 표·줄·칸 수와 링크
# 사용: sh make-export.sh [browser-*.json 이 있는 폴더(기본: 이 폴더)] [출력 폴더(기본: 같은 곳)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
IN=$(cd "${1:-$HERE}" && pwd)
OUT=$(cd "${2:-$IN}" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
node -e '
const fs = require("fs");
const [src, dir] = process.argv.slice(1);
const j = JSON.parse(fs.readFileSync(src, "utf8"));
const e = j.fake.exports;
fs.writeFileSync(dir + "/vuln.csv", e.csv.text);
fs.writeFileSync(dir + "/kev.csv", e.kev.text);
fs.writeFileSync(dir + "/vuln.md", e.md.text);
fs.writeFileSync(dir + "/compare.md", e.compareMd.text);
fs.writeFileSync(dir + "/ours.xlsx", Buffer.from(j.files[e.xlsx.file], "base64"));
fs.writeFileSync(dir + "/ours-compare.xlsx", Buffer.from(j.files[e.compareXlsx.file], "base64"));
fs.writeFileSync(dir + "/control.csv", "﻿a,b\r\nx,=HYPERLINK(\"http://example.invalid\",\"y\")\r\n");
' "$IN/browser-chromium.json" "$T"
# 같은 까다로운 값을 사이트의 코드로 CSV 와 xlsx 둘 다 (probe): 두 마디 버전·0 으로 시작·날짜 꼴·지수 꼴·참거짓·수식 꼴
ROOT=$(cd "$HERE/../../.." && pwd)
printf 'export { xlsx } from "%s/src/lib/xlsx-write.ts";\nexport { csv } from "%s/src/lib/vuln-export.ts";\n' "$ROOT" "$ROOT" > "$T/entry.ts"
(cd "$ROOT" && npx rolldown "$T/entry.ts" --format esm --file "$T/probe-lib.mjs" >/dev/null 2>&1)
node --input-type=module -e '
const [lib, dir] = process.argv.slice(1);
const { xlsx, csv } = await import(lib);
const fs = await import("node:fs");
const rows = [["값", "숫자"], ["2.10", 9.8], ["2.0", 0.97], ["1.10", null], ["00123", 1], ["2099-01-05", 2], ["1e5", 3], ["TRUE", 4], ["=1+1", 5], ["9.0.80", 6]];
fs.writeFileSync(dir + "/probe.csv", csv(rows));
fs.writeFileSync(dir + "/probe.xlsx", await xlsx([{ name: "probe", rows }], new Date(2026, 0, 1)));
' "$T/probe-lib.mjs" "$T"
printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends libreoffice-calc-nogui python3-openpyxl fonts-noto-cjk >/dev/null && rm -rf /var/lib/apt/lists/*\n' | docker build -q -t toolmini-csvfx - >/dev/null
printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends python3 cmark-gfm >/dev/null && rm -rf /var/lib/apt/lists/*\n' | docker build -q -t toolmini-cmarkgfm - >/dev/null
docker run --rm -e HOME=/tmp -e LANG=C.UTF-8 -v "$T":/w -w /w toolmini-csvfx sh -c '
  mkdir -p /w/csv && for f in vuln kev control probe; do soffice --headless --infilter="CSV:44,34,76,1" --convert-to xlsx --outdir /w/csv /w/$f.csv >/dev/null 2>&1; done
  # 우리가 만든 xlsx 를 LibreOffice 가 열 수 있는지: 다시 xlsx 로 저장해 본다 (ours-lo.xlsx)
  mkdir -p /w/lo && for f in ours ours-compare probe; do soffice --headless --convert-to xlsx --outdir /w/lo /w/$f.xlsx >/dev/null 2>&1; done
  python3 - <<"P" > /w/csv.json
import csv, json, openpyxl
out = {}
for f in ["vuln", "kev", "control", "probe"]:
    wb = openpyxl.load_workbook(f"/w/csv/{f}.xlsx")
    ws = wb.active
    # 셀 값은 글로 (날짜로 읽힌 것은 ISO 꼴), 형식은 openpyxl 의 data_type (s 글 · n 숫자 · d 날짜 · f 수식)
    cells = [[[c.value if isinstance(c.value, (str, int, float, type(None))) else c.value.isoformat(), c.data_type] for c in row] for row in ws.iter_rows()]
    with open(f"/w/{f}.csv", encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.reader(fh))
    out[f] = {"calc": cells, "python": rows}
def book(path):
    wb = openpyxl.load_workbook(path)
    return {ws.title: {"cells": [[[c.value, c.data_type] for c in row] for row in ws.iter_rows()], "freeze": ws.freeze_panes, "filter": ws.auto_filter.ref, "bold": ws["A1"].font.b} for ws in wb.worksheets}
for f in ["ours", "ours-compare", "probe"]:
    out["xlsx-" + f] = {"openpyxl": book(f"/w/{f}.xlsx"), "libreoffice": book(f"/w/lo/{f}.xlsx")}
print(json.dumps(out, ensure_ascii=False, default=str))
P'
docker run --rm -v "$T":/w -w /w toolmini-cmarkgfm sh -c '
  for f in vuln compare; do cmark-gfm -e table -e autolink /w/$f.md > /w/$f.html; done
  python3 - <<"P" > /w/md.json
import json
from html.parser import HTMLParser
class P(HTMLParser):
    def __init__(s):
        super().__init__(); s.tables = []; s.row = None; s.cell = None; s.links = []; s.heads = []; s.h = None
    def handle_starttag(s, t, a):
        if t == "table": s.tables.append([])
        elif t == "tr": s.row = []; s.tables[-1].append(s.row)
        elif t in ("td", "th"): s.cell = ""
        elif t == "a": s.links.append(dict(a).get("href"))
        elif t in ("h1", "h2"): s.h = ""
    def handle_endtag(s, t):
        if t in ("td", "th"): s.row.append(s.cell); s.cell = None
        elif t in ("h1", "h2"): s.heads.append(s.h); s.h = None
    def handle_data(s, d):
        if s.cell is not None: s.cell += d
        if s.h is not None: s.h += d
out = {}
for f in ["vuln", "compare"]:
    p = P(); p.feed(open(f"/w/{f}.html", encoding="utf-8").read())
    out[f] = {"tables": p.tables, "links": p.links, "heads": p.heads}
print(json.dumps(out, ensure_ascii=False))
P'
node -e '
const fs = require("fs");
const [dir, out] = process.argv.slice(1);
const r = { csv: JSON.parse(fs.readFileSync(dir + "/csv.json", "utf8")), md: JSON.parse(fs.readFileSync(dir + "/md.json", "utf8")) };
fs.writeFileSync(out + "/export-readers.json", JSON.stringify(r, null, 1) + "\n");
' "$T" "$OUT"
