#!/bin/sh
# 날짜 포맷 패턴 테스터(datefmt.ts) 정답표: patterns.tsv 의 패턴을 samples.txt 의 시각마다 실제 구현으로 포맷해 expected.tsv 에 남긴다.
#   java·sdf  JDK 의 DateTimeFormatter·SimpleDateFormat (Locale.KOREA, Locale.US)    mysql  MySQL 8.4 DATE_FORMAT (DATETIME(6))
#   pg        PostgreSQL 16 to_char (timestamptz, 세션 시간대를 샘플 시간대로)           python strftime (zoneinfo)
#   dayjs·datefns  dayjs·date-fns (TZ 를 샘플 시간대로 둔 node)
# 필요: JDK 17+, Docker, python3, node (date-fns 는 임시 폴더에 받음). 사용: sh tests/fixtures/datefmt/make.sh
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
W=$(mktemp -d)
trap 'rm -rf "$W"; docker rm -f dfmt-my dfmt-pg >/dev/null 2>&1 || true' EXIT
{
  echo "# $(java -version 2>&1 | head -1)"
  java Fmt.java
} > "$W/java.tsv"

# MySQL
docker run -d --name dfmt-my -e MYSQL_ALLOW_EMPTY_PASSWORD=1 mysql:8.4 >/dev/null
docker run -d --name dfmt-pg -e POSTGRES_PASSWORD=x postgres:16-alpine >/dev/null
for i in $(seq 1 60); do docker exec dfmt-my mysql -uroot -e 'select 1' >/dev/null 2>&1 && break; sleep 2; done
for i in $(seq 1 30); do docker exec dfmt-pg psql -U postgres -c 'select 1' >/dev/null 2>&1 && break; sleep 1; done
sq() { printf "%s" "$1" | sed "s/'/''/g"; }
{
  echo "# mysql $(docker exec dfmt-my mysql -uroot -N -e 'select version()')"
  echo "# pg $(docker exec dfmt-pg psql -U postgres -At -c 'show server_version')"
} > "$W/db.tsv"
grep -E '^(mysql|pg)	' patterns.tsv | while IFS="$(printf '\t')" read -r d p; do
  line="$d	$p"
  while read -r s; do
    [ -n "$s" ] || continue
    local_ts=$(echo "$s" | sed -E 's/T/ /; s/[+-][0-9]{2}:[0-9]{2}\[.*$//')
    zone=$(echo "$s" | sed -E 's/.*\[(.*)\]/\1/')
    off=$(echo "$s" | sed -E 's/^.{29}([+-][0-9]{2}:[0-9]{2}).*/\1/')
    if [ "$d" = mysql ]; then
      v=$(docker exec dfmt-my mysql -uroot -N -B -e "select date_format(cast('$(echo "$local_ts" | cut -c1-26)' as datetime(6)), '$(sq "$p")')")
    else
      pat=$p
      v=$(docker exec dfmt-pg psql -U postgres -At -c "set timezone='$zone'; select '[' || to_char(timestamptz '$(echo "$local_ts" | cut -c1-26)$off', '$(sq "$pat")') || ']'" | tail -1 | sed 's/^\[//; s/\]$//')
    fi
    line="$line	$v"
  done < samples.txt
  echo "$line"
done >> "$W/db.tsv"

# Python
python3 - > "$W/py.tsv" <<'PY'
import sys, datetime, zoneinfo
print('# python', sys.version.split()[0])
samples = []
for s in open('samples.txt'):
    s = s.strip()
    if not s: continue
    dt, zone = s[:-1].split('[')
    d = datetime.datetime.fromisoformat(dt[:26] + dt[29:])  # 나노 → 마이크로
    samples.append(d.astimezone(zoneinfo.ZoneInfo(zone)))
for line in open('patterns.tsv'):
    d, p = line.rstrip('\n').split('\t', 1)
    if d != 'python': continue
    print('\t'.join([d, p] + [x.strftime(p) for x in samples]))
PY

# dayjs · date-fns (TZ 를 샘플마다 바꿔 새 node 로)
mkdir -p "$W/js" && (cd "$W/js" && npm init -y >/dev/null && npm i --silent date-fns@4 dayjs@1 >/dev/null)
cat > "$W/js/run.mjs" <<'JS'
import { readFileSync } from 'node:fs';
import dayjs from 'dayjs';
import { format } from 'date-fns';
const [d, p, s] = process.argv.slice(2);
const iso = s.replace(/\[.*$/, '').replace(/(\.\d{3})\d+/, '$1');
let out;
try { out = d === 'dayjs' ? dayjs(iso).format(p) : format(new Date(iso), p); } catch (e) { out = '!' + e.name; }
process.stdout.write(out);
JS
{
  echo "# dayjs $(node -p "require('$W/js/node_modules/dayjs/package.json').version") date-fns $(node -p "require('$W/js/node_modules/date-fns/package.json').version")"
  grep -E '^(dayjs|datefns)	' patterns.tsv | while IFS="$(printf '\t')" read -r d p; do
    line="$d	$p"
    while read -r s; do
      [ -n "$s" ] || continue
      zone=$(echo "$s" | sed -E 's/.*\[(.*)\]/\1/')
      line="$line	$(cd "$W/js" && TZ=$zone node run.mjs "$d" "$p" "$s")"
    done < samples.txt
    echo "$line"
  done
} > "$W/js.tsv"
cat "$W/java.tsv" "$W/db.tsv" "$W/py.tsv" "$W/js.tsv" > "$OUT/expected.tsv"
cat "$OUT/expected.tsv"
