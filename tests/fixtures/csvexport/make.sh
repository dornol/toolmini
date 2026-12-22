#!/bin/sh
# csv.ts 의 SQL 내보내기를 실제 DB 로, 다른 내보내기를 읽는 쪽 프로그램으로 확인하는 기준을 만든다.
#  reserved: PostgreSQL 17·MySQL 8.4·MariaDB 11.8·SQL Server 2022·Oracle Free 23 이 아는 키워드(카탈로그·JDBC·T-SQL 문서 목록)를
#            따옴표 없이 열·표 이름으로 써 보고 실패한 단어 → reserved/<db>.txt
#  export  : gen.mjs 가 만든 표를 우리 코드로 내보내
#            SQL → 5개 DB 에 CREATE·INSERT 후 다시 읽은 값 → db/<db>.json
#            CSV(쉼표·탭·세미콜론·CRLF·="0" 보존) → Python csv·LibreOffice 가 읽은 값 → csv/python.json, csv/libreoffice.json
#            Markdown → cmark-gfm 이 그린 HTML → md/*.html
# 사용: sh make.sh <출력 폴더> [reserved|export|all(기본)]
set -e
OUT=$(cd "$1" && pwd)
WHAT=${2:-all}
cd "$(dirname "$0")"
FX=$(pwd)
ROOT=$(cd ../../.. && pwd)
NET=toolmini-csvx-$$
PW='Tm1n1-Pass!'
G=$(mktemp -d)
B=$(mktemp -d)
cleanup() { docker rm -f cx-pg-$$ cx-my-$$ cx-ma-$$ cx-ms-$$ cx-or-$$ >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; rm -rf "$G" "$B" 2>/dev/null || :; }
trap cleanup EXIT

db_up() {
docker network create $NET >/dev/null
docker run -d --name cx-pg-$$ --network $NET --network-alias pg -e POSTGRES_USER=app -e POSTGRES_PASSWORD="$PW" -e POSTGRES_DB=app postgres:17 >/dev/null
docker run -d --name cx-my-$$ --network $NET --network-alias mysql -e MYSQL_ROOT_PASSWORD="$PW" -e MYSQL_DATABASE=app -e MYSQL_USER=app -e MYSQL_PASSWORD="$PW" mysql:8.4 >/dev/null
docker run -d --name cx-ma-$$ --network $NET --network-alias mariadb -e MARIADB_ROOT_PASSWORD="$PW" -e MARIADB_DATABASE=app -e MARIADB_USER=app -e MARIADB_PASSWORD="$PW" mariadb:11.8 >/dev/null
docker run -d --name cx-ms-$$ --platform linux/amd64 --network $NET --network-alias mssql -e ACCEPT_EULA=Y -e MSSQL_SA_PASSWORD="$PW" mcr.microsoft.com/mssql/server:2022-latest >/dev/null
docker run -d --name cx-or-$$ --network $NET --network-alias oracle -e ORACLE_PASSWORD="$PW" -e APP_USER=app -e APP_USER_PASSWORD="$PW" gvenzl/oracle-free:23-slim-faststart >/dev/null
cp -R pom.xml src "$B/"
docker run --rm -v "$B":/w -v toolmini-m2:/root/.m2 -w /w maven:3.9-eclipse-temurin-21 sh -c 'mvn -q -DskipTests compile dependency:copy-dependencies -DoutputDirectory=target/lib && chmod -R a+rX target' > "$G/build.log" 2>&1 || { cat "$G/build.log"; exit 1; }
wait_for() { i=0; until docker exec "$1" sh -c "$2" >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 300 ] && { echo "$1 시작 안 됨" >&2; exit 1; }; sleep 2; done; }
wait_for cx-pg-$$ 'pg_isready -U app -d app'
wait_for cx-my-$$ "mysql -uapp -p'$PW' -e 'select 1' app"
wait_for cx-ma-$$ "mariadb -uapp -p'$PW' -e 'select 1' app"
wait_for cx-ms-$$ "/opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P '$PW' -Q 'select 1'"
wait_for cx-or-$$ 'healthcheck.sh'
docker exec cx-ms-$$ /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P "$PW" -b -Q "CREATE DATABASE app" >/dev/null
printf 'ALTER USER app QUOTA UNLIMITED ON users;\nEXIT\n' | docker exec -i cx-or-$$ sqlplus -s system/"$PW"@FREEPDB1 >/dev/null
printf 'ALTER SESSION SET CONTAINER=FREEPDB1;\nGRANT SELECT ON sys.v_$reserved_words TO app;\nEXIT\n' | docker exec -i cx-or-$$ sqlplus -s / as sysdba >/dev/null
}

url() { case $1 in
  postgresql) echo "jdbc:postgresql://pg:5432/app app" ;;
  mysql) echo "jdbc:mysql://mysql:3306/app app" ;;
  mariadb) echo "jdbc:mariadb://mariadb:3306/app app" ;;
  sqlserver) echo "jdbc:sqlserver://mssql:1433;databaseName=app;encrypt=false sa" ;;
  oracle) echo "jdbc:oracle:thin:@//oracle:1521/FREEPDB1 app" ;;
esac; }
DBS="postgresql mysql mariadb sqlserver oracle"
java_run() { # db mode out
  set -- $1 $2 $3 $(url $1)
  docker run --rm --network $NET -v "$B":/w:ro -v "$3":/out -v "$G":/g:ro -e URL="$4" -e USER=$5 -e PW="$PW" -e TZ=UTC \
    eclipse-temurin:21-jre java -Duser.timezone=UTC -cp "/w/target/classes:/w/target/lib/*" t.Run $1 $2 > "$G/$1.$2.out" 2>&1 || { echo "$1 $2 실패" >&2; tail -20 "$G/$1.$2.out" >&2; exit 1; }
}

db_up

if [ "$WHAT" = reserved ] || [ "$WHAT" = all ]; then
  mkdir -p "$OUT/reserved"
  for db in $DBS; do java_run $db catalog "$G"; done
  cat "$G"/*.catalog.txt tsql-reserved.txt | tr ' ' '\n' | tr 'A-Z' 'a-z' | grep -E '^[a-z_][a-z0-9_]*$' | sort -u > "$G/candidates.txt"
  for db in $DBS; do java_run $db reserved "$OUT/reserved"; mv "$OUT/reserved/$db.reserved.txt" "$OUT/reserved/$db.txt"; done
  wc -l < "$G/candidates.txt" | tr -d ' ' > "$OUT/reserved/candidates-count.txt"
fi

if [ "$WHAT" = export ] || [ "$WHAT" = all ]; then
  mkdir -p "$OUT/db" "$OUT/csv" "$OUT/md"
  "$ROOT/node_modules/.bin/jiti" "$FX/gen.mjs" "$G"
  for db in $DBS; do java_run $db run "$G"; mv "$G/$db.rows.json" "$OUT/db/$db.json"; done
  # CSV: Python csv 와 LibreOffice(문자 그대로가 아니라 열 때 해석한 값)
  docker run --rm -v "$G":/g:ro -v "$OUT/csv":/out -v "$FX":/fx:ro python:3.13-slim python /fx/readcsv.py /g/csv /out/python.json
  printf 'FROM debian:trixie-slim\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends libreoffice-calc-nogui python3-openpyxl cmark-gfm >/dev/null && rm -rf /var/lib/apt/lists/*\n' | docker build -q -t toolmini-csvexport - >/dev/null
  docker run --rm -e HOME=/tmp -e LANG=C.UTF-8 -v "$G":/g:ro -v "$OUT":/out -v "$FX":/fx:ro toolmini-csvexport sh -c '
    set -e
    mkdir -p /tmp/x && cd /tmp/x
    for f in /g/csv/*.csv; do
      n=$(basename "$f" .csv)
      # 구분자: 이름에 적어 둠 (comma·tab·semicolon), 엑셀처럼 "특수 숫자 인식"은 끈 기본 열기
      case $n in *tab*) d=9 ;; *semicolon*) d=59 ;; *) d=44 ;; esac
      cp "$f" "$n.csv"
      soffice --headless --infilter="CSV:$d,34,76,1" --convert-to xlsx --outdir /tmp/x/o "$n.csv" >/dev/null 2>&1
    done
    python3 /fx/readxlsx.py /tmp/x/o /out/csv/libreoffice.json
    for f in /g/md/*.md; do cmark-gfm -e table --unsafe "$f" > /out/md/$(basename "$f" .md).html; done
    { soffice --version | cut -d" " -f1-2; cmark-gfm --version | head -1; } > /out/csv/tools.txt
    chown -R '"$(id -u):$(id -g)"' /out'
fi

{
  docker exec cx-pg-$$ psql -U app -d app -tAc 'select version()' | cut -d' ' -f1-2
  docker exec cx-my-$$ mysql -uapp -p"$PW" -N -e 'select concat("MySQL ", version())' 2>/dev/null
  docker exec cx-ma-$$ mariadb -uapp -p"$PW" -N -e 'select concat("MariaDB ", version())'
  docker exec cx-ms-$$ /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P "$PW" -h -1 -Q "set nocount on; select left(@@version, 40)" | head -1
  echo "Oracle Free 23 (gvenzl/oracle-free:23-slim-faststart)"
} > "$OUT/versions.txt" 2>/dev/null
