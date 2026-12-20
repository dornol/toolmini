#!/bin/sh
# sql.ts 의 "로그에 값 채우기"를 실제 DB 로 확인: PostgreSQL 17·MySQL 8.4·MariaDB 11.8·SQL Server 2022·Oracle Free 23 에
# Spring Boot 3.5 앱(app/)이 같은 값을 MyBatis·JdbcTemplate·Hibernate 로 넣으며 남긴 로그 → <출력>/logs/<db>.log,
# gen.mjs 가 그 로그를 채운 SQL → <출력>/<db>.lit.sql, 앱이 그것을 실행해 두 표를 비교 → <출력>/<db>.check.json
# 사용: sh run.sh <출력 폴더>
set -e
OUT=$(cd "$1" && pwd)
cd "$(dirname "$0")"
FX=$(pwd)
NET=toolmini-sqlbind-$$
PW='Tm1n1-Pass!'
docker network create $NET >/dev/null
cleanup() { docker rm -f sb-pg-$$ sb-my-$$ sb-ma-$$ sb-ms-$$ sb-or-$$ >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; }
trap cleanup EXIT
docker run -d --name sb-pg-$$ --network $NET --network-alias pg -e POSTGRES_USER=app -e POSTGRES_PASSWORD="$PW" -e POSTGRES_DB=app postgres:17 >/dev/null
docker run -d --name sb-my-$$ --network $NET --network-alias mysql -e MYSQL_ROOT_PASSWORD="$PW" -e MYSQL_DATABASE=app -e MYSQL_USER=app -e MYSQL_PASSWORD="$PW" mysql:8.4 >/dev/null
docker run -d --name sb-ma-$$ --network $NET --network-alias mariadb -e MARIADB_ROOT_PASSWORD="$PW" -e MARIADB_DATABASE=app -e MARIADB_USER=app -e MARIADB_PASSWORD="$PW" mariadb:11.8 >/dev/null
docker run -d --name sb-ms-$$ --platform linux/amd64 --network $NET --network-alias mssql -e ACCEPT_EULA=Y -e MSSQL_SA_PASSWORD="$PW" mcr.microsoft.com/mssql/server:2022-latest >/dev/null
docker run -d --name sb-or-$$ --network $NET --network-alias oracle -e ORACLE_PASSWORD="$PW" -e APP_USER=app -e APP_USER_PASSWORD="$PW" gvenzl/oracle-free:23-slim-faststart >/dev/null

B=$(mktemp -d)
cp -R app/. "$B/"
docker run --rm -v "$B":/w -v toolmini-m2:/root/.m2 -w /w maven:3.9-eclipse-temurin-21 sh -c 'mvn -q -DskipTests compile dependency:copy-dependencies -DoutputDirectory=target/lib && chmod -R a+rX target' > "$OUT/build.log" 2>&1 || { cat "$OUT/build.log"; exit 1; }

wait_for() { i=0; until docker exec "$1" sh -c "$2" >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 300 ] && { echo "$1 시작 안 됨" >&2; exit 1; }; sleep 2; done; }
wait_for sb-pg-$$ 'pg_isready -U app -d app'
wait_for sb-my-$$ "mysql -uapp -p'$PW' -e 'select 1' app"
wait_for sb-ma-$$ "mariadb -uapp -p'$PW' -e 'select 1' app"
wait_for sb-ms-$$ "/opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P '$PW' -Q 'select 1'"
wait_for sb-or-$$ 'healthcheck.sh'
docker exec sb-ms-$$ /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P "$PW" -b -Q "CREATE DATABASE app" >/dev/null
printf 'ALTER USER app QUOTA UNLIMITED ON users;\nEXIT\n' | docker exec -i sb-or-$$ sqlplus -s system/"$PW"@FREEPDB1 >/dev/null

url() { case $1 in
  postgresql) echo "jdbc:postgresql://pg:5432/app app" ;;
  mysql) echo "jdbc:mysql://mysql:3306/app app" ;;
  mariadb) echo "jdbc:mariadb://mariadb:3306/app app" ;;
  sqlserver) echo "jdbc:sqlserver://mssql:1433;databaseName=app;encrypt=false sa" ;;
  oracle) echo "jdbc:oracle:thin:@//oracle:1521/FREEPDB1 app" ;;
esac; }
DBS="postgresql mysql mariadb sqlserver oracle"
app() { # db mode
  set -- $1 $2 $(url $1)
  docker run --rm --network $NET -v "$B":/w:ro -v "$OUT":/out -v "$OUT":/g:ro -e DB=$1 -e MODE=$2 -e TZ=UTC \
    -e SPRING_DATASOURCE_URL="$3" -e SPRING_DATASOURCE_USERNAME=$4 -e SPRING_DATASOURCE_PASSWORD="$PW" \
    eclipse-temurin:21-jre java -Duser.timezone=UTC -cp "/w/target/classes:/w/target/lib/*" t.App > "$OUT/$1.$2.out" 2>&1 || { echo "$1 $2 실패" >&2; tail -30 "$OUT/$1.$2.out" >&2; }
}
mkdir -p "$OUT/logs"
for db in $DBS; do
  app $db log
  # 시작·끝 표시 사이만 남긴다
  sed -n '/=== 시작/,/=== 끝/p' "$OUT/$db.log.log" | sed '1d;$d' > "$OUT/logs/$db.log"
done
node "$FX/gen.mjs" "$OUT"
for db in $DBS; do app $db check; done
{
  docker exec sb-pg-$$ psql -U app -d app -tAc 'select version()' | cut -d' ' -f1-2
  docker exec sb-my-$$ mysql -uapp -p"$PW" -N -e 'select concat("MySQL ", version())' 2>/dev/null
  docker exec sb-ma-$$ mariadb -uapp -p"$PW" -N -e 'select concat("MariaDB ", version())'
  docker exec sb-ms-$$ /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P "$PW" -h -1 -Q "set nocount on; select left(@@version, 40)" | head -1
  echo "Oracle Free 23 (gvenzl/oracle-free:23-slim-faststart)"
  echo "Spring Boot 3.5.16, MyBatis Spring Boot 3.0.5"
} > "$OUT/versions.txt" 2>/dev/null
rm -rf "$B"
