#!/bin/sh
# /text 이스케이프 탭 기준: cases.json(우리 이스케이프·풀기 결과)을
#   Python 3.13 (ast·html·xml.etree·sqlite3·shlex·csv) 과 bash 가 읽은 결과 → ref-python.json
#   Java 21 이 리터럴로 컴파일한 결과와 Pattern 으로 맞춰 본 정규식 → ref-java.json
#   MySQL 8.4(기본 sql_mode) 가 읽은 문자열 리터럴 → ref-mysql.json
# cases.json 은 node_modules/.bin/jiti gen.mjs > cases.json. 사용: sh make.sh [출력 폴더]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"; docker rm -f toolmini-esc-mysql >/dev/null 2>&1 || :' EXIT
docker run --rm -v "$HERE":/fx:ro -v "$OUT":/out python:3.13-slim sh -c "python /fx/ref.py /fx/cases.json > /out/ref-python.json && python -c 'import sys, sqlite3; print(\"Python\", sys.version.split()[0], \"SQLite\", sqlite3.sqlite_version)' > /out/versions.txt && bash --version | head -1 >> /out/versions.txt"
python3 - "$HERE/cases.json" "$T" <<'PY'
import json, sys
c = json.load(open(sys.argv[1], encoding="utf-8"))
u16 = lambda s: " ".join(s.encode("utf-16-be", "surrogatepass")[i:i+2].hex() for i in range(0, len(s.encode("utf-16-be", "surrogatepass")), 2))
lits = [e["java"] for e in c["escaped"]] + [e["java-ascii"] for e in c["escaped"]] + ['"' + x["src"] + '"' for x in c["literals"]["java"]]
open(sys.argv[2] + "/java-in.txt", "w", encoding="utf-8").write("\n".join(lits) + "\n")
open(sys.argv[2] + "/regex.txt", "w", encoding="utf-8").write("\n".join(u16(e["regex-java"]) for e in c["escaped"]) + "\n")
open(sys.argv[2] + "/plain.txt", "w", encoding="utf-8").write("\n".join(u16(s) for s in c["strings"]) + "\n")
open(sys.argv[2] + "/mysql.sql", "w", encoding="utf-8").write("".join("SELECT HEX(CONVERT(" + e["mysql"] + " USING utf16));\n" for e in c["escaped"]))
PY
docker run --rm -v "$HERE":/fx:ro -v "$T":/t -v "$OUT":/out eclipse-temurin:21-jdk sh -c "java /fx/Ref.java /t/java-in.txt /t/regex.txt /t/plain.txt > /out/ref-java.json && java -version 2>&1 | head -1 >> /out/versions.txt"
docker rm -f toolmini-esc-mysql >/dev/null 2>&1 || :
docker run -d --name toolmini-esc-mysql -e MYSQL_ALLOW_EMPTY_PASSWORD=1 mysql:8.4 >/dev/null
until docker exec toolmini-esc-mysql mysql -uroot -e 'select 1' >/dev/null 2>&1; do sleep 1; done
docker exec -i toolmini-esc-mysql mysql -uroot --default-character-set=utf8mb4 -N -B < "$T/mysql.sql" | python3 -c "import json,sys; print(json.dumps([' '.join(l.strip().lower()[i:i+4] for i in range(0,len(l.strip()),4)) for l in sys.stdin]))" > "$OUT/ref-mysql.json"
docker exec toolmini-esc-mysql mysql -uroot -N -B -e 'select concat("MySQL ", version())' >> "$OUT/versions.txt"
