#!/bin/sh
# JVM 옵션 풀이(src/lib/jvmflags.ts)의 판정 자료: Temurin JDK 8·11·17·21·25 에서 flags.txt 의 줄마다 `java <옵션> -version` 을 돌려
# 그대로 뜸(ok) / 경고를 내고 뜸(warn, 경고 첫 줄) / 뜨지 않음(error, 오류 첫 줄) 을 matrix.json 으로.
# 앱은 이 표를 그대로 싣는다 (src/lib/jvmflags-data.ts 는 gen.mjs 가 이 표로 만든다).
# 서버·CI 와 같게 x86-64 로 돈다 (arm64 의 JDK 11 은 ZGC 가 없다 — 「not supported」)
# 사용: sh tests/fixtures/jvmflags/make.sh [JDK 버전…]
set -e
cd "$(dirname "$0")"
HERE=$(pwd)
JDKS=${*:-8 11 17 21 25}
# 결과를 다른 곳에 (Docker 시험이 저장본과 맞춰 볼 때)
OUT=${JVMFLAGS_OUT:-$HERE}
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
: > "$T/versions.txt"
for v in $JDKS; do
  docker run --rm --platform linux/amd64 -v "$HERE":/fx:ro -v "$T":/out eclipse-temurin:$v-jdk sh -c '
    v='"$v"'
    echo "$v $(uname -m) $(java -version 2>&1 | head -1)" >> /out/versions.txt
    : > /out/r-$v.tsv
    grep -v "^#" /fx/flags.txt | grep -v "^\s*$" | while IFS= read -r line; do
      # shellcheck disable=SC2086
      if java $line -version > /tmp/out 2>&1; then
        w=$(grep -m1 -iE "warning|deprecated|ignoring|obsolete" /tmp/out || true)
        # PrintCommandLineFlags 를 함께 넘긴 줄: JVM 이 실제로 고른 최대 힙 (같은 옵션 두 번·-Xmx 와 MaxRAMPercentage)
        h=$(grep -o "MaxHeapSize=[0-9]*" /tmp/out | head -1 || true)
        if [ -n "$w" ]; then printf "%s\twarn\t%s\t%s\n" "$line" "$w" "$h"; else printf "%s\tok\t\t%s\n" "$line" "$h"; fi
      else
        # "Error occurred during initialization of VM" 다음 줄에 까닭이 있다: 빈 줄을 빼고 앞 두 줄
        e=$(grep -v "^\s*$" /tmp/out | grep -v "Could not create the Java Virtual Machine\|A fatal exception has occurred" | head -2 | tr "\n" " " | sed "s/ *$//")
        printf "%s\terror\t%s\t\n" "$line" "$e"
      fi >> /out/r-$v.tsv
    done'
done
node "$HERE/collect.mjs" "$T" "$OUT/matrix.json" $JDKS
cp "$T/versions.txt" "$OUT/versions.txt"
