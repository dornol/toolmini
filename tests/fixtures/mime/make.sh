#!/bin/sh
# /http MIME 표 기준: nginx(conf/mime.types), Tomcat(conf/web.xml 의 mime-mapping), Spring(spring-web 의 org/springframework/http/mime.types)
# 가 exts.txt 의 확장자를 어떤 Content-Type 으로 보내는지 → ref.json · versions.txt
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
docker run --rm --entrypoint cat nginx:1.29-alpine /etc/nginx/mime.types > "$T/nginx.types"
docker run --rm --entrypoint nginx nginx:1.29-alpine -v 2>&1 | sed 's/.*: //' > "$T/nginx.ver"
docker run --rm tomcat:10.1-jre21 sh -c 'cat conf/web.xml' > "$T/tomcat.xml"
docker run --rm tomcat:10.1-jre21 sh -c 'bin/version.sh 2>/dev/null | grep "Server version"' | sed 's/.*: *//' > "$T/tomcat.ver"
docker run --rm -v toolmini-m2:/root/.m2 -v "$T":/t maven:3.9-eclipse-temurin-21 sh -c '
  mvn -q -B dependency:copy -Dartifact=org.springframework:spring-web:6.2.12 -DoutputDirectory=/t >/dev/null 2>&1
  cd /t && jar xf spring-web-6.2.12.jar org/springframework/http/mime.types && mv org/springframework/http/mime.types spring.types && rm -rf org && echo "spring-web 6.2.12" > spring.ver && rm -f spring-web-6.2.12.jar'
python3 - "$T" "$HERE/exts.txt" > "$OUT/ref.json" <<'PY'
import json, re, sys
t, exts = sys.argv[1], open(sys.argv[2]).read().split()
def mime_types(path):
    m = {}
    body = open(path).read()
    body = re.sub(r"#.*", "", body)
    inner = body[body.find("{") + 1: body.rfind("}")] if "{" in body else body
    for stmt in re.split(r";|\n" if "{" not in body else r";", inner):
        parts = stmt.split()
        if len(parts) >= 2:
            for e in parts[1:]: m.setdefault(e.lower(), parts[0])
    return m
def tomcat(path):
    x = open(path).read()
    return {e.lower(): v for e, v in re.findall(r"<extension>\s*([^<\s]+)\s*</extension>\s*<mime-type>\s*([^<\s]+)\s*</mime-type>", x)}
ng, tc, sp = mime_types(f"{t}/nginx.types"), tomcat(f"{t}/tomcat.xml"), mime_types(f"{t}/spring.types")
print(json.dumps({e: {"nginx": ng.get(e), "tomcat": tc.get(e), "spring": sp.get(e)} for e in exts}, indent=1))
PY
{ echo "nginx $(cat "$T/nginx.ver")"; echo "$(cat "$T/tomcat.ver")"; cat "$T/spring.ver"; } > "$OUT/versions.txt"
