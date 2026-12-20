#!/bin/sh
# 실제 DB(PostgreSQL 17·MySQL 8.4·MariaDB 11.8·SQL Server 2022·Oracle Free 23)를 띄우고 tests/fixtures/ddl 의 DDL 을 넣은 뒤,
# 생성 폴더의 엔티티(java/)와 설정(cases/*.properties)으로 Spring Boot 3.5 앱을 사례마다 띄워 결과를 남긴다.
# 사용: sh run.sh <생성 폴더> <출력 폴더>   → <출력>/results.txt (사례<TAB>OK|FAIL<TAB>메시지), versions.txt
set -e
GEN=$(cd "$1" && pwd)
OUT=$(cd "$2" && pwd)
cd "$(dirname "$0")"
HERE=$(pwd)
DDL=$(cd ../ddl && pwd)
NET=toolmini-db-$$
PW='Tm1n1-Pass!'
docker network create $NET >/dev/null
cleanup() { docker rm -f tm-pg-$$ tm-mysql-$$ tm-maria-$$ tm-mssql-$$ tm-ora-$$ >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; }
trap cleanup EXIT
docker run -d --name tm-pg-$$ --network $NET --network-alias pg -e POSTGRES_USER=app -e POSTGRES_PASSWORD="$PW" -e POSTGRES_DB=app postgres:17 >/dev/null
docker run -d --name tm-mysql-$$ --network $NET --network-alias mysql -e MYSQL_ROOT_PASSWORD="$PW" -e MYSQL_DATABASE=app -e MYSQL_USER=app -e MYSQL_PASSWORD="$PW" mysql:8.4 >/dev/null
docker run -d --name tm-maria-$$ --network $NET --network-alias mariadb -e MARIADB_ROOT_PASSWORD="$PW" -e MARIADB_DATABASE=app -e MARIADB_USER=app -e MARIADB_PASSWORD="$PW" mariadb:11.8 >/dev/null
docker run -d --name tm-mssql-$$ --platform linux/amd64 --network $NET --network-alias mssql -e ACCEPT_EULA=Y -e MSSQL_SA_PASSWORD="$PW" mcr.microsoft.com/mssql/server:2022-latest >/dev/null
docker run -d --name tm-ora-$$ --network $NET --network-alias oracle -e ORACLE_PASSWORD="$PW" -e APP_USER=app -e APP_USER_PASSWORD="$PW" gvenzl/oracle-free:23-slim-faststart >/dev/null

# 앱 빌드 (DB 가 뜨는 동안)
B=$(mktemp -d)
mkdir -p "$B/src/main/java" && cp "$HERE/pom.xml" "$B/" && cp -R "$GEN/java/." "$B/src/main/java/"
docker run --rm -v "$B":/w -v toolmini-m2:/root/.m2 -w /w maven:3.9-eclipse-temurin-21 sh -c 'mvn -q -DskipTests compile dependency:copy-dependencies -DoutputDirectory=target/lib && chmod -R a+rX target' > "$OUT/build.log" 2>&1 || { cat "$OUT/build.log"; exit 1; }

wait_for() { i=0; until docker exec "$1" sh -c "$2" >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 300 ] && { echo "$1 시작 안 됨" >&2; docker logs "$1" | tail -20 >&2; exit 1; }; sleep 2; done; }
wait_for tm-pg-$$ 'pg_isready -U app -d app'
wait_for tm-mysql-$$ "mysql -uapp -p'$PW' -e 'select 1' app"
wait_for tm-maria-$$ "mariadb -uapp -p'$PW' -e 'select 1' app"
wait_for tm-mssql-$$ "/opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P '$PW' -Q 'select 1'"
wait_for tm-ora-$$ 'healthcheck.sh'

# 스키마
docker exec -i tm-pg-$$ psql -q -v ON_ERROR_STOP=1 -U app -d app < "$DDL/postgres.sql" >/dev/null
docker exec -i tm-mysql-$$ mysql -uapp -p"$PW" app < "$DDL/mysql.sql" 2>/dev/null
docker exec tm-mssql-$$ /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P "$PW" -b -Q "CREATE DATABASE app; CREATE LOGIN app WITH PASSWORD = '$PW', CHECK_POLICY = OFF" >/dev/null
docker exec tm-mssql-$$ /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P "$PW" -d app -b -Q "CREATE USER app FOR LOGIN app; ALTER ROLE db_owner ADD MEMBER app" >/dev/null
docker exec -i tm-mssql-$$ sh -c "cat > /tmp/s.sql && /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P '$PW' -d app -b -i /tmp/s.sql" < "$DDL/sqlserver.sql" >/dev/null
docker exec -i tm-ora-$$ sqlplus -s system/"$PW"@FREEPDB1 >/dev/null <<SQL
ALTER USER app QUOTA UNLIMITED ON users;
EXIT
SQL
docker exec -i tm-ora-$$ sh -c "cat > /tmp/s.sql; (echo 'WHENEVER SQLERROR EXIT FAILURE'; cat /tmp/s.sql; echo; echo 'EXIT') | sqlplus -s app/'$PW'@FREEPDB1" < "$DDL/oracle.sql" >/dev/null

# 사례마다 앱 띄우기: cases.txt 한 줄 = 이름<TAB>메인 클래스
: > "$OUT/results.txt"
CP="/w/target/classes:/w/target/lib/*"
while IFS="$(printf '\t')" read -r name main; do
  log=$(docker run --rm --network $NET -v "$B":/w:ro -v "$GEN/cases":/cases:ro -e DB_PASSWORD="$PW" eclipse-temurin:21-jre \
    java -cp "$CP" "$main" --spring.config.location=file:/cases/$name.properties 2>&1) && rc=0 || rc=$?
  if echo "$log" | grep -q '^CHECK-OK'; then st=OK; msg=$(echo "$log" | grep '^CHECK-OK' | head -1); else st=FAIL; msg=$(echo "$log" | grep 'Caused by:' | grep -v -E 'Caused by: org\.(hibernate|springframework)' | head -1 | cut -c1-400); [ -n "$msg" ] || msg=$(echo "$log" | grep -E 'Caused by:|Exception' | tail -1 | cut -c1-400); fi
  printf '%s\t%s\t%s\n' "$name" "$st" "$msg" >> "$OUT/results.txt"
  echo "$log" > "$OUT/$name.log"
done < "$GEN/cases.txt"
{
  docker exec tm-pg-$$ psql -U app -d app -tAc 'select version()' | cut -d' ' -f1-2
  docker exec tm-mysql-$$ mysql -uapp -p"$PW" -N -e 'select concat("MySQL ", version())' 2>/dev/null
  docker exec tm-maria-$$ mariadb -uapp -p"$PW" -N -e 'select concat("MariaDB ", version())'
  docker exec tm-mssql-$$ /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P "$PW" -h -1 -Q "set nocount on; select left(@@version, 40)" | head -1
  docker exec -i tm-ora-$$ sqlplus -s system/"$PW"@FREEPDB1 <<'SQL' | grep -v '^$'
set heading off feedback off
select banner_full from v$version where rownum = 1;
SQL
  ls "$B/target/lib" | grep -E '^(spring-boot-3|hibernate-core|postgresql|mysql-connector|mariadb-java|mssql-jdbc|ojdbc11|h2-)' | sed 's/\.jar$//'
} > "$OUT/versions.txt" 2>/dev/null
rm -rf "$B"
