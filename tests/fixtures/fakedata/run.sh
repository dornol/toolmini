#!/bin/sh
# gen.mjs 가 만든 <db>.insert.sql 을 실제 PostgreSQL 17·MySQL 8.4·MariaDB 11.8·SQL Server 2022·Oracle Free 23 에 넣고
# <db>.select.sql 로 한 행씩 JSON 으로 읽어 <출력>/<db>.rows.jsonl 에 쓴다. 넣다 실패하면 <db>.load.log 에 남기고 계속한다
# 사용: sh run.sh <생성 폴더> <출력 폴더>
set -e
GEN=$(cd "$1" && pwd)
OUT=$(cd "$2" && pwd)
cd "$(dirname "$0")"
FX=$(pwd)
NET=toolmini-fake-$$
PW='Tm1n1-Pass!'
docker network create $NET >/dev/null
cleanup() { docker rm -f fd-pg-$$ fd-my-$$ fd-ma-$$ fd-ms-$$ fd-or-$$ >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; }
trap cleanup EXIT
V="-v $GEN:/g:ro -v $FX:/fx:ro"
docker run -d --name fd-pg-$$ --network $NET $V -e POSTGRES_USER=app -e POSTGRES_PASSWORD="$PW" -e POSTGRES_DB=app postgres:17 >/dev/null
docker run -d --name fd-my-$$ --network $NET $V -e MYSQL_ROOT_PASSWORD="$PW" -e MYSQL_DATABASE=app -e MYSQL_USER=app -e MYSQL_PASSWORD="$PW" mysql:8.4 >/dev/null
docker run -d --name fd-ma-$$ --network $NET $V -e MARIADB_ROOT_PASSWORD="$PW" -e MARIADB_DATABASE=app -e MARIADB_USER=app -e MARIADB_PASSWORD="$PW" mariadb:11.8 >/dev/null
docker run -d --name fd-ms-$$ --platform linux/amd64 --network $NET $V -e ACCEPT_EULA=Y -e MSSQL_SA_PASSWORD="$PW" mcr.microsoft.com/mssql/server:2022-latest >/dev/null
docker run -d --name fd-or-$$ --network $NET $V -e ORACLE_PASSWORD="$PW" -e APP_USER=app -e APP_USER_PASSWORD="$PW" gvenzl/oracle-free:23-slim-faststart >/dev/null
wait_for() { i=0; until docker exec "$1" sh -c "$2" >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 300 ] && { echo "$1 시작 안 됨" >&2; exit 1; }; sleep 2; done; }
wait_for fd-pg-$$ 'pg_isready -U app -d app'
wait_for fd-my-$$ "mysql -uapp -p'$PW' -e 'select 1' app"
wait_for fd-ma-$$ "mariadb -uapp -p'$PW' -e 'select 1' app"
wait_for fd-ms-$$ "/opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P '$PW' -Q 'select 1'"
wait_for fd-or-$$ 'healthcheck.sh'

run() { # db 컨테이너 load명령 select명령
  db=$1; c=$2
  if docker exec $c sh -c "$3" > "$OUT/$db.load.log" 2>&1; then :; else echo "LOAD-FAILED" >> "$OUT/$db.load.log"; fi
  docker exec $c sh -c "$4" > "$OUT/$db.rows.jsonl" 2>> "$OUT/$db.load.log" || true
}
run postgresql fd-pg-$$ "psql -q -v ON_ERROR_STOP=1 -U app -d app -f /fx/postgresql.sql -f /g/postgresql.insert.sql" \
  "psql -tA -U app -d app -f /g/postgresql.select.sql"
run mysql fd-my-$$ "mysql --default-character-set=utf8mb4 -uapp -p'$PW' app < /fx/mysql.sql && mysql --default-character-set=utf8mb4 -uapp -p'$PW' app < /g/mysql.insert.sql" \
  "mysql --default-character-set=utf8mb4 -N -B --raw -uapp -p'$PW' app < /g/mysql.select.sql"
run mariadb fd-ma-$$ "mariadb --default-character-set=utf8mb4 -uapp -p'$PW' app < /fx/mysql.sql && mariadb --default-character-set=utf8mb4 -uapp -p'$PW' app < /g/mariadb.insert.sql" \
  "mariadb --default-character-set=utf8mb4 -N -B --raw -uapp -p'$PW' app < /g/mariadb.select.sql"
Q=/opt/mssql-tools18/bin/sqlcmd
run sqlserver fd-ms-$$ "$Q -C -S localhost -U sa -P '$PW' -b -Q 'CREATE DATABASE app' && $Q -C -S localhost -U sa -P '$PW' -d app -b -f 65001 -i /fx/sqlserver.sql -i /g/sqlserver.insert.sql > /dev/null" \
  "$Q -C -S localhost -U sa -P '$PW' -d app -f 65001 -y 0 -i /g/sqlserver.select.sql | grep '^{'"
run oracle fd-or-$$ "export NLS_LANG=AMERICAN_AMERICA.AL32UTF8; (echo 'WHENEVER SQLERROR EXIT FAILURE'; cat /fx/oracle.sql; echo; cat /g/oracle.insert.sql; echo 'COMMIT;'; echo 'EXIT') | sqlplus -s app/'$PW'@FREEPDB1 | grep -v '^\s*$' | head -50" \
  "export NLS_LANG=AMERICAN_AMERICA.AL32UTF8; (echo 'SET PAGESIZE 0 LINESIZE 32767 LONG 1000000 LONGCHUNKSIZE 1000000 TRIMSPOOL ON TRIMOUT ON FEEDBACK OFF HEADING OFF'; cat /g/oracle.select.sql; echo 'EXIT') | sqlplus -s app/'$PW'@FREEPDB1"
docker run --rm -v "$GEN":/g:ro -v "$FX":/fx:ro -v "$OUT":/out python:3.13-slim sh -c 'pip install -q --root-user-action=ignore python-stdnum==2.2 >/dev/null 2>&1; python /fx/ref.py' > "$OUT/versions.txt"
{
  docker exec fd-pg-$$ psql -U app -d app -tAc 'select version()' | cut -d' ' -f1-2
  docker exec fd-my-$$ mysql -uapp -p"$PW" -N -e 'select concat("MySQL ", version())' 2>/dev/null
  docker exec fd-ma-$$ mariadb -uapp -p"$PW" -N -e 'select concat("MariaDB ", version())'
  docker exec fd-ms-$$ $Q -C -S localhost -U sa -P "$PW" -h -1 -Q "set nocount on; select left(@@version, 40)" | head -1
  echo "Oracle Free 23 (gvenzl/oracle-free:23-slim-faststart)"
} >> "$OUT/versions.txt" 2>/dev/null
