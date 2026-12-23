#!/bin/sh
# 우리가 만든 .htpasswd 를 nginx(Debian·Alpine)·Apache httpd 2.4 에 넣고 사용자마다 맞는·틀린 비밀번호로 curl → results.tsv,
# Apache htpasswd 로 만든 줄(-B·-m·-s·-2·-5) → theirs.htpasswd (우리 검증으로 확인), htpasswd -v 로 우리 줄 확인 → verify.tsv, 버전 → versions.txt
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
NET=toolmini-htpasswd-$$
trap 'docker rm -f ht-ngd-$$ ht-nga-$$ ht-httpd-$$ >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; rm -rf "$T" 2>/dev/null || :' EXIT
"$ROOT/node_modules/.bin/jiti" "$HERE/gen.mjs" "$T"
chmod 644 "$T/ours.htpasswd"
mkdir -p "$T/www" && echo ok > "$T/www/index.html" && chmod -R a+rX "$T"
cat > "$T/nginx.conf" <<'NG'
server {
  listen 80;
  root /h/www;
  location / { auth_basic "t"; auth_basic_user_file /h/ours.htpasswd; }
  # 함정: return 은 rewrite 단계라 auth_basic(access 단계)보다 먼저 돈다
  location = /ret { auth_basic "t"; auth_basic_user_file /h/ours.htpasswd; return 200 "ok\n"; }
}
NG
cat > "$T/httpd-auth.conf" <<'HT'
<Location "/">
  AuthType Basic
  AuthName "t"
  AuthBasicProvider file
  AuthUserFile "/h/ours.htpasswd"
  Require valid-user
</Location>
HT
docker network create $NET >/dev/null
docker run -d --name ht-ngd-$$ --network $NET -v "$T":/h:ro -v "$T/nginx.conf":/etc/nginx/conf.d/default.conf:ro nginx:latest >/dev/null
docker run -d --name ht-nga-$$ --network $NET -v "$T":/h:ro -v "$T/nginx.conf":/etc/nginx/conf.d/default.conf:ro nginx:alpine >/dev/null
docker run -d --name ht-httpd-$$ --network $NET -v "$T":/h:ro httpd:2.4 sh -c 'echo "Include /h/httpd-auth.conf" >> /usr/local/apache2/conf/httpd.conf; echo "ok" > /usr/local/apache2/htdocs/index.html; exec httpd-foreground' >/dev/null
sleep 3
docker run --rm --network $NET -v "$T":/h:ro curlimages/curl sh -c '
  for s in ht-ngd-'$$':nginx-debian ht-nga-'$$':nginx-alpine ht-httpd-'$$':httpd; do
    host=${s%%:*}; name=${s##*:}
    while IFS="	" read -r u a p; do
      ok=$(curl -s -o /dev/null -w "%{http_code}" -u "$u:$p" http://$host/)
      bad=$(curl -s -o /dev/null -w "%{http_code}" -u "$u:wrong-$p" http://$host/)
      printf "%s\t%s\t%s\t%s\t%s\n" "$name" "$u" "$a" "$ok" "$bad"
    done < /h/users.tsv
  done
  for h in ht-ngd-'$$' ht-nga-'$$'; do printf "return\t%s\t-\t%s\t%s\n" "${h%-*}" "$(curl -s -o /dev/null -w "%{http_code}" http://$h/ret)" "$(curl -s -o /dev/null -w "%{http_code}" -u u_bcrypt:wrong http://$h/ret)"; done' > "$OUT/results.tsv"
# Apache htpasswd: 우리 줄 확인(-v)과 그쪽이 만든 줄
docker run --rm -v "$T":/h httpd:2.4 sh -c '
  while IFS="	" read -r u a p; do
    if [ "$a" = plain ]; then continue; fi
    if htpasswd -vb /h/ours.htpasswd "$u" "$p" >/dev/null 2>&1; then r=ok; else r=fail; fi
    if htpasswd -vb /h/ours.htpasswd "$u" "x$p" >/dev/null 2>&1; then w=ok; else w=fail; fi
    printf "%s\t%s\t%s\n" "$u" "$r" "$w"
  done < /h/users.tsv > /h/verify.tsv
  htpasswd -nbB -C 10 r_bcrypt pw-real > /h/theirs.htpasswd
  htpasswd -nbm r_apr1 pw-real >> /h/theirs.htpasswd
  htpasswd -nbs r_sha1 pw-real >> /h/theirs.htpasswd
  htpasswd -nb2 r_sha256 pw-real >> /h/theirs.htpasswd 2>/dev/null || echo "#no -2" >> /h/theirs.htpasswd
  htpasswd -nb5 r_sha512 pw-real >> /h/theirs.htpasswd 2>/dev/null || echo "#no -5" >> /h/theirs.htpasswd
  sed -i "/^$/d" /h/theirs.htpasswd
  httpd -v | head -1 > /h/versions.txt'
cp "$T/verify.tsv" "$T/theirs.htpasswd" "$OUT/"
{ cat "$T/versions.txt"; docker exec ht-ngd-$$ nginx -v 2>&1 | sed 's/$/ (Debian)/'; docker exec ht-nga-$$ nginx -v 2>&1 | sed 's/$/ (Alpine)/'; } > "$OUT/versions.txt"
