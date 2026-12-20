#!/bin/sh
# ERD 기준: schema-*.sql 을 PostgreSQL 17·MySQL 8.4 에 넣고 pg_dump·mysqldump 가 낸 DDL(dump-*.sql)과
# 카탈로그에서 읽은 외래 키(필수·유일·식별, fk-*.json)를 남긴다
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
FX=$(pwd)
docker rm -f toolmini-erd-pg toolmini-erd-my >/dev/null 2>&1 || true
docker run -d --name toolmini-erd-pg -e POSTGRES_PASSWORD=pw -v "$FX":/fx:ro postgres:17 >/dev/null
docker run -d --name toolmini-erd-my -e MYSQL_ROOT_PASSWORD=pw -e MYSQL_DATABASE=erd -v "$FX":/fx:ro mysql:8.4 --character-set-server=utf8mb4 >/dev/null
trap 'docker rm -f toolmini-erd-pg toolmini-erd-my >/dev/null 2>&1' EXIT
for i in $(seq 1 60); do docker exec toolmini-erd-pg pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 2
docker exec toolmini-erd-pg psql -q -U postgres -v ON_ERROR_STOP=1 -f /fx/schema-pg.sql
docker exec toolmini-erd-pg pg_dump -U postgres --schema-only --no-owner --no-privileges postgres | grep -v -E '^-- Dumped (from|by)|^\\(un)?restrict ' > "$OUT/dump-pg.sql"
docker exec toolmini-erd-pg psql -At -U postgres -f /fx/fk-pg.sql | python3 -m json.tool --sort-keys > "$OUT/fk-pg.json"
for i in $(seq 1 90); do docker exec toolmini-erd-my mysql -uroot -ppw -e 'SELECT 1' erd >/dev/null 2>&1 && break; sleep 1; done
docker exec toolmini-erd-my sh -c 'mysql -uroot -ppw --default-character-set=utf8mb4 erd < /fx/schema-mysql.sql' 2>/dev/null
docker exec toolmini-erd-my sh -c 'mysqldump -uroot -ppw --no-data --skip-comments --default-character-set=utf8mb4 erd' 2>/dev/null > "$OUT/dump-mysql.sql"
docker exec toolmini-erd-my sh -c 'mysql -uroot -ppw -N --raw --default-character-set=utf8mb4 erd < /fx/fk-mysql.sql' 2>/dev/null | python3 -m json.tool --sort-keys > "$OUT/fk-mysql.json"
{ docker exec toolmini-erd-pg postgres --version; docker exec toolmini-erd-my mysqld --version; } > "$OUT/versions.txt"
