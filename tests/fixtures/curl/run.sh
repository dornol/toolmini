#!/bin/sh
# 같은 요청을 실제 클라이언트로 보내고 capture.py 가 받은 그대로를 runner 마다 JSON 으로 남긴다.
# 사용: sh run.sh <출력 폴더> [생성 코드 폴더]
#   curl: cases.txt 의 명령을 curlimages/curl 로 그대로 실행 → curl.json (생성 코드 폴더 없이도 됨)
#   생성 코드 폴더에 fetch/ python/ java/ spring6/ spring7/ 이 있으면 각각 Node 22·Python requests·JDK 21 HttpClient·Spring 6.2·7.0 RestClient 로 실행
set -e
OUT=$(cd "$1" && pwd)
GEN=${2:+$(cd "$2" && pwd)}
cd "$(dirname "$0")"
HERE=$(pwd)
CURL_IMG=curlimages/curl:8.17.0
NET=toolmini-curl-$$
docker network create $NET >/dev/null
trap 'docker rm -f toolmini-capture-$$ >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1' EXIT
docker run -d --name toolmini-capture-$$ --network $NET --network-alias capture -v "$HERE/capture.py":/capture.py:ro python:3.13-slim python -u /capture.py >/dev/null
CTL="docker run --rm --network $NET $CURL_IMG -s"
until $CTL -o /dev/null http://capture:8081/log; do :; done
reset() { $CTL -X DELETE http://capture:8081/ >/dev/null; }
save() { $CTL http://capture:8081/log > "$OUT/$1.json"; }
run() { docker run --rm --network $NET -v "$HERE/data":/data:ro "$@"; }

reset
run -v "$HERE/cases.txt":/cases.txt:ro --entrypoint sh $CURL_IMG -c '
  grep -v "^#" /cases.txt | while IFS="|" read -r id cmd; do
    curl -s -X POST http://capture:8081/case/$id
    eval "$cmd" >/dev/null 2>&1 || true
  done'
save curl
run --entrypoint curl $CURL_IMG --version | head -1 > "$OUT/versions.txt"
[ -n "$GEN" ] || exit 0

if [ -d "$GEN/fetch" ]; then
  reset
  run -v "$GEN/fetch":/gen:ro -w /gen node:22-slim node driver.mjs > "$OUT/fetch.log" 2>&1 || true
  save fetch
  run node:22-slim node --version | sed 's/^/node /' >> "$OUT/versions.txt"
fi
if [ -d "$GEN/python" ]; then
  reset
  docker build -q -t toolmini-requests - >/dev/null <<'D'
FROM python:3.13-slim
RUN pip install -q --root-user-action=ignore requests==2.32.5
D
  run -v "$GEN/python":/gen:ro -w /gen toolmini-requests python -I driver.py > "$OUT/python.log" 2>&1 || true
  save python
  run toolmini-requests python -c 'import requests; print("requests", requests.__version__)' >> "$OUT/versions.txt"
fi
if [ -d "$GEN/java" ]; then
  reset
  run -v "$GEN/java":/gen:ro eclipse-temurin:21-jdk sh -c 'mkdir /o && javac -nowarn -d /o /gen/*.java && java -cp /o Main' > "$OUT/java.log" 2>&1 || true
  save java
  run eclipse-temurin:21-jdk java -version 2>&1 | sed -n 2p >> "$OUT/versions.txt"
fi
for s in spring6:6.2.12 spring7:7.0.1; do
  name=${s%%:*}; ver=${s#*:}
  [ -d "$GEN/$name" ] || continue
  mkdir -p "$OUT/.m2"
  reset
  run -v "$GEN/$name":/gen:ro -v toolmini-m2:/root/.m2 maven:3.9-eclipse-temurin-21 sh -c "
    mkdir /w && cd /w && cat > pom.xml <<P
<project><modelVersion>4.0.0</modelVersion><groupId>t</groupId><artifactId>t</artifactId><version>1</version>
<dependencies><dependency><groupId>org.springframework</groupId><artifactId>spring-web</artifactId><version>$ver</version></dependency></dependencies></project>
P
    mvn -q dependency:copy-dependencies -DoutputDirectory=/w/lib >/dev/null && mkdir /o && javac -nowarn -cp '/w/lib/*' -d /o /gen/*.java && java -cp '/o:/w/lib/*' Main" > "$OUT/$name.log" 2>&1 || true
  save $name
  echo "spring-web $ver" >> "$OUT/versions.txt"
done
