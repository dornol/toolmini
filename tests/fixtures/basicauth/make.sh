#!/bin/sh
# /base64 Basic 인증 칸 기준: cases.json 의 아이디·비밀번호를 curl -u 로 보냈을 때 서버가 받은 Authorization 헤더 → ref-curl.json
# (Python http.server 하나와 curlimages/curl 을 Docker 네트워크로 잇는다. 가상 계정만)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
NET=toolmini-basic
trap 'docker rm -f toolmini-basic-srv >/dev/null 2>&1 || :; docker network rm $NET >/dev/null 2>&1 || :' EXIT
docker network create $NET >/dev/null 2>&1 || :
docker rm -f toolmini-basic-srv >/dev/null 2>&1 || :
docker run -d --name toolmini-basic-srv --network $NET python:3.13-slim python -c '
import http.server
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        v = (self.headers.get("Authorization") or "").encode()
        self.send_response(200); self.send_header("Content-Length", str(len(v))); self.end_headers(); self.wfile.write(v)
    def log_message(self, *a): pass
http.server.HTTPServer(("0.0.0.0", 8000), H).serve_forever()' >/dev/null
python3 - "$HERE/cases.json" > "$OUT/.args" <<'PY'
import json, shlex, sys
for u, p in json.load(open(sys.argv[1], encoding="utf-8")):
    print(shlex.quote(u + ":" + p))
PY
docker run --rm --network $NET -v "$OUT":/out --entrypoint sh curlimages/curl:8.17.0 -c '
  until curl -s http://toolmini-basic-srv:8000/ >/dev/null; do sleep 0.3; done
  first=1; printf "[" > /out/ref-curl.json
  while IFS= read -r a; do
    eval "v=\$(curl -s -u $a http://toolmini-basic-srv:8000/)"
    [ $first = 1 ] || printf "," >> /out/ref-curl.json; first=0
    printf "\"%s\"" "$v" >> /out/ref-curl.json
  done < /out/.args
  printf "]\n" >> /out/ref-curl.json
  curl --version | head -1 > /out/versions.txt'
rm -f "$OUT/.args"
