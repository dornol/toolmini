#!/bin/sh
# ../*.log 멈춤 통계의 정답표:
#   stats.json      ref.py (Python 3.13, gclog.ts 와 따로 쓴 정규식) 이 계산한 멈춤 수·합·최대·p50/p95/p99·처리량
#   gcviewer.json   GCViewer 1.36 (Maven Central com.github.chewiebug:gcviewer) 이 읽은 멈춤 하나하나 [이름, 시각 s, 길이 ms]
#                   ("Total time for which application threads were stopped" 줄은 GC 가 아니라 뺀다)
# 필요: Docker (python:3.13-slim, maven:3.9-eclipse-temurin-21, eclipse-temurin:21-jdk). 사용: sh tests/fixtures/gc/ref/make.sh [출력 폴더]
set -e
cd "$(dirname "$0")"
OUT=${1:-$(pwd)}
LOGS=$(cd .. && pwd)
W=$(mktemp -d)
trap 'rm -rf "$W" 2>/dev/null || :' EXIT
mkdir -p "$OUT"
docker run --rm -v "$(pwd)":/r:ro -v "$LOGS":/logs:ro python:3.13-slim python3 -I /r/ref.py /logs > "$OUT/stats.json"
docker run --rm -v toolmini-m2:/root/.m2 -v "$W":/o maven:3.9-eclipse-temurin-21 \
  mvn -q dependency:copy -Dartifact=com.github.chewiebug:gcviewer:1.36 -DoutputDirectory=/o
docker run --rm -v "$W":/g -v "$LOGS":/logs:ro eclipse-temurin:21-jdk sh -c '
  mkdir -p /g/ev; cd /logs
  for f in *.log; do timeout 120 java -Djava.awt.headless=true -jar /g/gcviewer-1.36.jar $f /g/ev/${f%.log}.txt -t SIMPLE > /dev/null 2>&1 || true; done
  chmod -R a+r /g/ev'
node -e '
const fs = require("fs"), d = process.argv[1], out = {};
for (const f of fs.readdirSync(d).sort()) out[f.replace(/\.txt$/, ".log")] = fs.readFileSync(d + "/" + f, "utf8").trim().split("\n").filter((l) => l && !/^Totaltime/.test(l)).map((l) => { const [n, t, s] = l.split(" "); return [n.split(";")[0], +t, Math.round(+s * 1e9) / 1e6]; });
process.stdout.write("{\n" + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ": " + JSON.stringify(v)).join(",\n") + "\n}\n");
' "$W/ev" > "$OUT/gcviewer.json"
ls -la "$OUT"
