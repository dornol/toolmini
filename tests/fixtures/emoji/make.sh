#!/bin/sh
# 글자 정보 기준: Java 21(리터럴·length·codePointCount·UTF-8·BreakIterator) → ref-java.tsv, Python 3.13 + regex(리터럴·len·UTF-16·\X) → ref-python.tsv,
# MySQL 8.4 utf8mb3·utf8mb4 열에 넣기·CHAR_LENGTH·LENGTH → ref-mysql.tsv, 버전 → versions.txt, Java·Python 에 넣은 이스케이프 → literals.json
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
DB=toolmini-emoji-$$
trap 'docker rm -f $DB >/dev/null 2>&1; rm -rf "$T" 2>/dev/null || :' EXIT
"$ROOT/node_modules/.bin/jiti" "$HERE/gen.mjs" "$T"
docker run -d --name $DB -e MYSQL_ROOT_PASSWORD=t -e MYSQL_DATABASE=t mysql:8.4 >/dev/null
docker run --rm -v "$T":/w -w /w eclipse-temurin:21-jdk sh -c 'java Ref.java samples.txt; java -version 2>&1 | head -1 > jv.txt' > "$OUT/ref-java.tsv"
docker run --rm -v "$T":/w -w /w python:3.13-slim sh -c 'pip install -q --disable-pip-version-check --root-user-action=ignore regex==2025.11.3 >/dev/null 2>&1 || { echo "pip install regex 실패 (네트워크?)" >&2; exit 1; }; python3 -I ref.py samples.txt; python3 -c "import sys,regex;print(\"Python\",sys.version.split()[0],\"regex\",regex.__version__)" > py.txt' > "$OUT/ref-python.tsv"
# 이미지의 첫 기동은 임시 서버(port: 0)를 띄웠다 다시 켠다: 3306 으로 준비된 뒤에 (CI 에서 끝없이 기다리지 않게 3분까지)
n=0
until docker logs $DB 2>&1 | grep -q 'ready for connections.*port: 3306'; do
  n=$((n+1)); [ $n -gt 90 ] && { echo "MySQL 이 3분 안에 뜨지 않음" >&2; docker logs $DB 2>&1 | tail -5 >&2; exit 1; }
  sleep 2
done
{
  echo "CREATE TABLE c (id INT PRIMARY KEY, m3 VARCHAR(20) CHARACTER SET utf8mb3, m4 VARCHAR(20) CHARACTER SET utf8mb4); SET SESSION sql_mode='STRICT_ALL_TABLES';"
  i=0; while read -r h; do i=$((i+1)); echo "INSERT INTO c (id, m4) VALUES ($i, CONVERT(X'$h' USING utf8mb4));"; done < "$T/samples.txt"
} > "$T/load.sql"
docker exec -i $DB mysql -uroot -pt t < "$T/load.sql" 2>/dev/null
i=0
while read -r h; do
  i=$((i+1))
  r=$(docker exec $DB mysql -uroot -pt -N t -e "SET SESSION sql_mode='STRICT_ALL_TABLES'; UPDATE c SET m3 = m4 WHERE id = $i;" 2>&1 | grep -o 'ERROR [0-9]*' || echo ok)
  l=$(docker exec $DB mysql -uroot -pt -N t -e "SELECT CHAR_LENGTH(m4), LENGTH(m4) FROM c WHERE id = $i" 2>/dev/null | tr '\t' ' ')
  printf "%s\t%s\t%s\n" "$h" "$r" "$l"
done < "$T/samples.txt" > "$OUT/ref-mysql.tsv"
{ cat "$T/jv.txt" "$T/py.txt"; docker exec $DB mysql -V; } > "$OUT/versions.txt"
cp "$T/literals.json" "$OUT/literals.json"
