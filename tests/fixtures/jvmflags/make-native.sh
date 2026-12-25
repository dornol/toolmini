#!/bin/sh
# 힙 밖 메모리의 정답 (src/lib/jvmflags.ts 의 nativeFor): Temurin JDK 8·11·17·21·25 를 CPU 2개로 띄워
#   - PrintFlagsFinal: ThreadStackSize · ReservedCodeCacheSize · MaxDirectMemorySize · CompressedClassSpaceSize · MaxMetaspaceSize
#   - Native Memory Tracking 요약: GC 가 잡은 자리(reserved · committed) · 코드 캐시 · 스레드 스택
# 을 GC × 최대 힙 × 옵션마다 native.json 으로. CPU 수에 따라 GC 자료(작업 큐 등)가 달라져 --cpus=2 로 고정
# 최대 힙은 4g 까지: ZGC 는 -Xms 만큼 바로 잡아 Docker VM(8GB)에서 8g 는 「Failed to commit memory」
# 사용: sh tests/fixtures/jvmflags/make-native.sh [JDK 버전…]
set -e
cd "$(dirname "$0")"
HERE=$(pwd)
JDKS=${*:-8 11 17 21 25}
OUT=${JVMFLAGS_OUT:-$HERE}
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
cat > "$T/opts.txt" <<'O'
-XX:+UseSerialGC
-XX:+UseParallelGC
-XX:+UseG1GC
-XX:+UseZGC
-XX:+UseShenandoahGC
-XX:+UseG1GC -XX:-TieredCompilation
-XX:+UseG1GC -Xss512k -XX:ReservedCodeCacheSize=128m -XX:MaxDirectMemorySize=256m -XX:MaxMetaspaceSize=200m
O
for v in $JDKS; do
  docker run --rm --platform linux/amd64 --cpus=2 --memory=6g -v "$T":/t eclipse-temurin:$v-jdk sh -c '
    while IFS= read -r o; do
      for h in 512m 1g 2g 4g; do
        # shellcheck disable=SC2086
        if ! java -XX:+UnlockExperimentalVMOptions -Xmx$h -Xms$h $o -XX:NativeMemoryTracking=summary -XX:+UnlockDiagnosticVMOptions -XX:+PrintNMTStatistics -XX:+PrintFlagsFinal -version > /tmp/o 2>&1; then
          printf "%s\t%s\t%s\terror\n" '"$v"' "$h" "$o"; continue
        fi
        f() { awk -v n="$1" "\$2==n{print \$4; exit}" /tmp/o; }
        # NMT: JDK 8 은 KB, 11+ 는 바이트 (scale 표시가 없음) — 어느 쪽인지 같이 남긴다
        nmt() { grep -E "^-[[:space:]]+$1 \(" /tmp/o | head -1 | sed -E "s/.*reserved=([0-9]+)(KB)?, committed=([0-9]+)(KB)?.*/\1 \3 \2/"; }
        printf "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n" '"$v"' "$h" "$o" "$(f ThreadStackSize)" "$(f ReservedCodeCacheSize)" "$(f MaxDirectMemorySize)" "$(f CompressedClassSpaceSize)" "$(f MaxMetaspaceSize)" "$(nmt GC)" "$(nmt Code)" "$(grep -m1 -oE "Java Heap \(reserved=[0-9]+" /tmp/o | grep -oE "[0-9]+$")"
      done
    done < /t/opts.txt' >> "$T/n.tsv"
done
node -e '
const fs = require("fs");
const rows = fs.readFileSync(process.argv[1], "utf8").trim().split("\n").map((l) => l.split("\t"));
const kb = (s) => { const [r, c, u] = (s || "").split(" "); const k = u === "KB" ? 1024 : 1; return r ? [+r * k, +c * k] : null; };
const out = rows.map(([jdk, heap, opts, tss, code, direct, ccs, meta, gc, codeN]) => (tss === "error" ? { jdk: +jdk, heap, opts, error: true } : { jdk: +jdk, heap, opts, threadStackKB: +tss, codeCache: +code, maxDirect: +direct, compressedClass: +ccs, maxMetaspace: +meta, gcNmt: kb(gc), codeNmt: kb(codeN) }));
fs.writeFileSync(process.argv[2], out.map((x) => JSON.stringify(x)).join(",\n").replace(/^/, "[\n") + "\n]\n");
console.log(out.length, "줄");
' "$T/n.tsv" "$OUT/native.json"
