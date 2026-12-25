#!/bin/sh
# 컨테이너 메모리·CPU 한도에서 JVM 이 고르는 힙·GC (src/lib/jvmflags.ts 의 heapFor 정답):
# Temurin JDK 8·11·17·21·25 를 `docker run --memory --cpus` 로 띄워 `java <옵션> -XX:+PrintFlagsFinal -version` 의
# MaxHeapSize·InitialHeapSize·고른 GC·ActiveProcessorCount 를 mem.json 으로.
# 사용: sh tests/fixtures/jvmflags/make-mem.sh [JDK 버전…]
set -e
cd "$(dirname "$0")"
HERE=$(pwd)
JDKS=${*:-8 11 17 21 25}
OUT=${JVMFLAGS_OUT:-$HERE}
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
# 옵션 묶음 (줄마다 하나, 빈 줄 = 옵션 없음)
cat > "$T/opts.txt" <<'O'
-
-XX:MaxRAMPercentage=75.0
-XX:MaxRAMPercentage=75.0 -XX:InitialRAMPercentage=50.0
-XX:MinRAMPercentage=50.0
-Xmx300m
-XX:+UseG1GC
-XX:MaxRAMPercentage=33.3
-XX:+UseG1GC -XX:MaxRAMPercentage=33.3
O
for v in $JDKS; do
  for mem in 128m 256m 333m 512m 1g 1791m 1792m 2g 3000m 4g; do
    for cpu in 1 2; do
      docker run --rm --platform linux/amd64 --memory=$mem --memory-swap=$mem --cpus=$cpu -v "$T":/t eclipse-temurin:$v-jdk sh -c '
        while IFS= read -r o; do
          [ "$o" = "-" ] && o=""
          # shellcheck disable=SC2086
          java $o -XX:+PrintFlagsFinal -version 2>/dev/null > /tmp/f || { printf "%s\t%s\t%s\t%s\terror\n" '"$v"' '"$mem"' '"$cpu"' "$o"; continue; }
          max=$(awk "\$2==\"MaxHeapSize\"{print \$4}" /tmp/f)
          ini=$(awk "\$2==\"InitialHeapSize\"{print \$4}" /tmp/f)
          gc=$(awk "\$2 ~ /^Use(Serial|Parallel|G1|Z|Shenandoah|ConcMarkSweep)GC\$/ && \$4==\"true\"{print \$2}" /tmp/f | grep -v ParallelOld | head -1)
          apc=$(awk "\$2==\"ActiveProcessorCount\"{print \$4}" /tmp/f)
          printf "%s\t%s\t%s\t%s\t%s\t%s\t%s\n" '"$v"' '"$mem"' '"$cpu"' "$o" "$max" "$ini" "$gc"
        done < /t/opts.txt' >> "$T/mem.tsv"
    done
  done
done
node -e '
const fs = require("fs");
const rows = fs.readFileSync(process.argv[1], "utf8").trim().split("\n").map((l) => l.split("\t"));
const out = rows.map(([jdk, mem, cpu, opts, max, init, gc]) => ({ jdk: +jdk, mem, cpu: +cpu, opts, ...(max === "error" ? { error: true } : { max: +max, init: +init, gc }) }));
fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 0).replace(/\},\{/g, "},\n{") + "\n");
console.log(out.length, "줄");
' "$T/mem.tsv" "$OUT/mem.json"
