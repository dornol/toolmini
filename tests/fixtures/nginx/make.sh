#!/bin/sh
# nginx 설정 분석기 정답표: site.conf·site2.conf 를 nginx:alpine 에 올리고 requests.txt·requests2.txt 의 "Host 경로" 를 curl 로 보내
# 상태 코드, Location, X-Loc, 본문을 expected.tsv·expected2.tsv 에 남긴다. site2 용으로 /srv/www·/srv/data 에 작은 파일을 둔다.
# 사용: sh tests/fixtures/nginx/make.sh
set -e
cd "$(dirname "$0")"
run() { conf=$1; reqs=$2; out=$3
docker rm -f ngx-fx >/dev/null 2>&1 || true
docker run -d --name ngx-fx -v "$PWD/$conf:/etc/nginx/conf.d/default.conf:ro" nginx:alpine sh -c '
  mkdir -p /srv/www /srv/data && echo -n INDEX > /srv/www/index.html && echo -n A-HTML > /srv/www/a.html && echo -n DATA-F > /srv/data/f.txt
  exec nginx -g "daemon off;"' >/dev/null
sleep 1
docker exec ngx-fx nginx -v 2>&1 | sed 's/^/# /' > $out
printf '# host\tpath\tstatus\tlocation\tx-loc\tbody\n' >> $out
while read -r host p; do
  [ -n "$host" ] || continue
  docker exec ngx-fx sh -c "curl -s --path-as-is -o /tmp/b -D /tmp/h -H 'Host: $host' 'http://127.0.0.1:8080$p'; \
    st=\$(head -1 /tmp/h | cut -d' ' -f2); loc=\$(grep -i '^location:' /tmp/h | cut -d' ' -f2 | tr -d '\r'); \
    xl=\$(grep -i '^x-loc:' /tmp/h | cut -d' ' -f2 | tr -d '\r'); \
    case \"\$(cat /tmp/b)\" in *'<html>'*) body='(html)';; *) body=\$(cat /tmp/b);; esac; \
    printf '%s\t%s\t%s\t%s\t%s\t%s\n' '$host' '$p' \"\$st\" \"\$loc\" \"\$xl\" \"\$body\"" >> $out
done < $reqs
docker rm -f ngx-fx >/dev/null
}
run site.conf requests.txt expected.tsv
run site2.conf requests2.txt expected2.tsv
cat expected2.tsv
