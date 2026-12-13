#!/usr/bin/env bash
# 힙 히스토그램 고정 자료: Leak.java 를 JDK 8·21·25 로 돌리며 단계마다 히스토그램을 뜬다.
#  - j8-histo-{1,2,3}.txt      : jmap -histo:live (JDK 8)
#  - j21-jcmd-{1,2,3}.txt      : jcmd PID GC.class_histogram (JDK 21, 모듈 열 있음)
#  - j25-jmap-{1,3}.txt        : jmap -histo:live (JDK 25)
# 필요: JDK8·JDK21·JDK25 (JAVA8, JAVA21, JAVA25 환경 변수로 JAVA_HOME 지정)
set -euo pipefail
cd "$(dirname "$0")"
: "${JAVA8:?JAVA8 를 JDK 8 의 JAVA_HOME 으로}" "${JAVA21:?}" "${JAVA25:?}"
W=$(mktemp -d)
"$JAVA21/bin/javac" --release 8 -d "$W" Leak.java

run() { # jdk tag tool phases...
  local jdk=$1 tag=$2 tool=$3; shift 3
  local out="$W/out-$tag"; : > "$out"
  "$jdk/bin/java" -Xmx256m -cp "$W" demo.shop.Leak > "$out" &
  local pid=$!
  for ph in 1 2 3; do
    until grep -q "PHASE $ph" "$out"; do sleep 0.2; done
    if [[ " $* " == *" $ph "* ]]; then
      if [ "$tool" = jcmd ]; then
        { echo "\$ jcmd $pid GC.class_histogram"; "$jdk/bin/jcmd" $pid GC.class_histogram | sed "1s/^$pid:/12345:/"; } | sed "s/jcmd $pid/jcmd 12345/" > "$tag-$ph.txt"
      else
        { echo "\$ jmap -histo:live 12345"; "$jdk/bin/jmap" -histo:live $pid; } > "$tag-$ph.txt"
      fi
      echo "  $tag-$ph.txt"
    fi
  done
  wait $pid || true
}
run "$JAVA8" j8-histo jmap 1 2 3
run "$JAVA21" j21-jcmd jcmd 1 2 3
run "$JAVA25" j25-jmap jmap 1 3
rm -rf "$W"
