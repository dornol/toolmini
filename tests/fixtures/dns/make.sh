#!/bin/sh
# dns.ts 기준 결과: BIND 9.20 에 합성 영역(example.test)을 올려 dig +short TXT 출력(표시 형식), checkdmarc 의 SPF·DMARC 해석,
# Python ipaddress 역방향 이름, libidn2(idn2) 의 IDN 변환, openssl 이 읽은 DKIM 키 비트 수
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]   keys/ 가 없을 때만 키를 새로 만든다
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
FX=$(pwd)
if [ ! -f keys/keys.json ]; then
  mkdir -p keys
  docker run --rm -v "$FX":/fx:ro -v "$FX/keys":/k debian:trixie-slim sh -c 'apt-get update -qq >/dev/null && apt-get install -y -qq openssl >/dev/null 2>&1; sh /fx/keys.sh'
fi
W=$(mktemp -d)
chmod 755 "$W"
docker run --rm -v "$FX":/fx:ro -v "$W":/w node:22-slim node /fx/prep.mjs
chmod -R a+rX "$W"
cat > "$W/named.conf" <<'CONF'
options { directory "/var/cache/bind"; listen-on { any; }; listen-on-v6 { none; }; recursion no; allow-query { any; }; };
zone "example.test" { type primary; file "/w/example.test.zone"; };
CONF
NET=toolmini-dns-$$
docker network create $NET >/dev/null
trap 'docker rm -f tm-bind-$$ >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; rm -rf "$W" 2>/dev/null || :' EXIT
docker run -d --name tm-bind-$$ --network $NET -v "$W":/w:ro internetsystemsconsortium/bind9:9.20 -g -c /w/named.conf >/dev/null
IP=$(docker inspect -f "{{(index .NetworkSettings.Networks \"$NET\").IPAddress}}" tm-bind-$$)
docker run --rm --network $NET -v "$FX":/fx:ro -v "$W":/w:ro -v "$OUT":/out debian:trixie-slim sh -c '
  apt-get update -qq >/dev/null && apt-get install -y -qq bind9-dnsutils idn2 python3 >/dev/null 2>&1
  i=0; until dig +short @'"$IP"' SOA example.test | grep -q ns; do i=$((i+1)); [ $i -gt 30 ] && exit 1; sleep 1; done
  : > /out/dig.txt
  while read -r n; do dig +short @'"$IP"' TXT "$n.example.test" | sort | while IFS= read -r l; do printf "%s\t%s\n" "$n" "$l"; done >> /out/dig.txt; done < /w/names.txt
  python3 -c "
import json, subprocess
R = json.load(open(\"/fx/records.json\"))
out = {}
for d in R[\"domains\"]:
    p = subprocess.run([\"idn2\", \"--\", d], capture_output=True, text=True)
    out[d] = p.stdout.strip() if p.returncode == 0 else None
json.dump(out, open(\"/out/ref-idn2.json\", \"w\"), indent=1, ensure_ascii=False)
open(\"/out/ref-idn2.json\", \"a\").write(\"\n\")
" 
  dig -v 2>&1 | head -1; idn2 --version | head -1' > "$W/versions.txt" 2>&1 || { cat "$W/versions.txt"; exit 1; }
docker run --rm --network $NET -v "$FX":/fx:ro -v "$OUT":/out python:3.13-slim sh -c 'pip install -q --root-user-action=ignore checkdmarc==6.0.4 >/dev/null 2>&1; python -W ignore /fx/ref.py '"$IP" >> "$W/versions.txt"
docker exec tm-bind-$$ named -v >> "$W/versions.txt"
cat keys/openssl-version.txt >> "$W/versions.txt"
cp "$W/versions.txt" "$OUT/versions.txt"
cat "$OUT/versions.txt"
