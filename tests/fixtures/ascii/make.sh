#!/bin/sh
# /ascii 기준: cases.json(우리 "문자 → 코드" 출력)을
#  Python 3.13(ast·urllib·html·tinycss2)이 읽은 결과와 Python 이 찍는 표기·표 기준값 → ref-python.json
#  Java 21 이 문자열 리터럴로 컴파일한 결과 → ref-java.json
#  git 이 core.quotepath 로 찍은 한글 파일 이름 → ref-git.txt
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ALIASES="NUL SOH STX ETX EOT ENQ ACK BEL BS HT LF VT FF CR SO SI DLE DC1 DC2 DC3 DC4 NAK SYN ETB CAN EM SUB ESC FS GS RS US DEL"
docker run --rm -v "$HERE":/fx:ro -v "$OUT":/out -v toolmini-hashpip:/root/.cache/pip python:3.13-slim sh -c "
  pip install -q --root-user-action=ignore tinycss2==1.4.0 >/dev/null 2>&1
  python /fx/ref.py /fx/cases.json $ALIASES > /out/ref-python.json
  python -c 'import sys, tinycss2; print(\"Python\", sys.version.split()[0], \"tinycss2\", tinycss2.__version__)' > /out/versions.txt"
python3 -c "import json,sys; [print(c['out']['\\\\u']) for c in json.load(open('$HERE/cases.json'))]" > "$OUT/.java-in.txt"
docker run --rm -v "$HERE":/fx:ro -v "$OUT":/out eclipse-temurin:21-jdk sh -c "java /fx/Ref.java /out/.java-in.txt > /out/ref-java.json && java -version 2>&1 | head -1 | sed 's/^/Java: /' >> /out/versions.txt"
rm -f "$OUT/.java-in.txt"
docker run --rm --entrypoint sh -v "$OUT":/out alpine/git:2.47.2 -c "
  cd /tmp && git init -q r && cd r && printf x > 한글 && printf x > 'a\"b' && git add . && git -c core.quotepath=true ls-files > /out/ref-git.txt
  git --version >> /out/versions.txt"
