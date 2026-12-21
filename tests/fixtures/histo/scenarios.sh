#!/bin/sh
# Scenarios.java 를 JDK 21·8 컨테이너에서 돌려 단계마다 히스토그램을 뜬다 → scenarios/<모드>-<도구>-<n>.txt
#   steady 는 live(jcmd GC.class_histogram)와 live 가 아닌 것(jmap -histo, 쓰레기 포함) 둘 다
# 사용: sh scenarios.sh [출력 폴더(기본: 이 폴더/scenarios)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HERE/scenarios}
mkdir -p "$OUT" && OUT=$(cd "$OUT" && pwd)
U="$(id -u):$(id -g)"
docker run --rm -v "$HERE":/src:ro -v "$OUT":/out eclipse-temurin:21-jdk sh -c '
  set -e
  mkdir /w && javac --release 17 -d /w /src/Scenarios.java
  grab() { # 모드 태그 명령
    mode=$1; tag=$2; shift 2
    java -Xmx512m -XX:+UseG1GC -cp /w demo.shop.Scenarios $mode > /tmp/o 2>&1 &
    pid=$!
    for ph in 1 2 3 4; do
      until grep -q "PHASE $ph" /tmp/o; do sleep 0.2; done
      case $tag in
        live) { echo "\$ jcmd 12345 GC.class_histogram"; echo "12345:"; jcmd $pid GC.class_histogram | sed 1d; } > /out/$mode-live-$ph.txt ;;
        all) { echo "\$ jmap -histo 12345"; jmap -histo $pid; } > /out/$mode-all-$ph.txt ;;
      esac
    done
    wait $pid
  }
  for m in steady plateau jdkleak listener; do grab $m live; done
  grab steady all
  java -version 2>&1 | head -1 > /out/version.txt
  chown -R '"$U"' /out'
