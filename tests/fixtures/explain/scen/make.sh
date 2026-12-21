#!/bin/sh
# 시나리오(scenarios.mjs)를 PostgreSQL 17·MySQL 8.4·MariaDB 11.8 에서 실제로 EXPLAIN ANALYZE → <db>-<id>.<형식>
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"; docker rm -f toolmini-scen-pg toolmini-scen-my toolmini-scen-ma >/dev/null 2>&1 || true' EXIT
cat > "$T/w.mjs" <<JS
import fs from 'node:fs';
import { scripts } from '$HERE/scenarios.mjs';
const s = scripts();
for (const [k, v] of Object.entries(s)) fs.writeFileSync('$T/' + k + (k.endsWith('Run') ? '.sh' : '.sql'), v);
JS
node "$T/w.mjs"
cp "$HERE/../pg-schema.sql" "$HERE/../my-schema.sql" "$T/"
docker run -d --name toolmini-scen-pg -e POSTGRES_PASSWORD=t -v "$T":/w -v "$OUT":/out postgres:17 >/dev/null
docker run -d --name toolmini-scen-my -e MYSQL_ROOT_PASSWORD=t -e MYSQL_DATABASE=t -v "$T":/w -v "$OUT":/out mysql:8.4 >/dev/null
docker run -d --name toolmini-scen-ma -e MARIADB_ROOT_PASSWORD=t -e MARIADB_DATABASE=t -v "$T":/w -v "$OUT":/out mariadb:11.8 >/dev/null
wait_for() { i=0; until docker exec "$1" sh -c "$2" >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 120 ] && echo "timeout $1" && exit 1; sleep 2; done; }
wait_for toolmini-scen-pg 'pg_isready -U postgres && psql -U postgres -c "select 1"'
wait_for toolmini-scen-my 'mysql -uroot -pt -e "select 1" t'
wait_for toolmini-scen-ma 'mariadb -uroot -pt -e "select 1" t'
docker exec toolmini-scen-pg sh -c 'psql -X -q -U postgres -f /w/pg-schema.sql >/dev/null && psql -X -q -U postgres -f /w/pg.sql >/dev/null'
docker exec toolmini-scen-my sh -c 'mysql -uroot -pt t < /w/my-schema.sql >/dev/null 2>&1 && mysql -uroot -pt t < /w/my.sql >/dev/null 2>&1 && sh /w/myRun.sh'
docker exec toolmini-scen-ma sh -c 'sed s/cte_max_recursion_depth/max_recursive_iterations/ /w/my-schema.sql | mariadb -uroot -pt t >/dev/null && mariadb -uroot -pt t < /w/ma.sql >/dev/null && sh /w/maRun.sh'
{ docker exec toolmini-scen-pg psql -X -At -U postgres -c 'show server_version'; docker exec toolmini-scen-my mysql -uroot -pt -N -e 'select version()' 2>/dev/null; docker exec toolmini-scen-ma mariadb -uroot -pt -N -e 'select version()' 2>/dev/null; } > "$OUT/versions.txt"
docker exec toolmini-scen-pg chown -R "$(id -u):$(id -g)" /out
