#!/bin/sh
# naming.ts·entity.ts 기준: Hibernate 7.1(Boot 4)·6.6(Boot 3) CamelCaseToUnderscoresNamingStrategy 와 Java 21 SourceVersion(Ref.java),
# Kotlin 2.5.0 컴파일러(생성자 프로퍼티 이름으로 못 쓰는 말), Python inflection 0.5.1·staticcheck 2025.1.1 의 Go 약어(ref.py)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
OUT=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"
W=$(mktemp -d); chmod 777 "$W"
for v in 7.1.10.Final 6.6.33.Final; do
  mkdir -p "$W/$v"
  sed "s/7.1.10.Final/$v/" pom.xml > "$W/$v/pom.xml"
  docker run --rm -v "$W/$v":/w -v toolmini-m2:/root/.m2 maven:3.9-eclipse-temurin-21 sh -c 'cd /w && mvn -q dependency:copy-dependencies -DoutputDirectory=/w/lib' >/dev/null
  docker run --rm -v "$(pwd)":/fx:ro -v "$W/$v":/w -v "$W":/out eclipse-temurin:21-jdk java -cp "/w/lib/*" /fx/Ref.java 2>/dev/null
  mv "$W/ref-java.json" "$W/ref-java-$v.json"
done > "$OUT/versions.txt"
python3 - "$W" "$OUT" <<'PY'
import json, sys
w, out = sys.argv[1:]
a = json.load(open(f'{w}/ref-java-7.1.10.Final.json'))
b = json.load(open(f'{w}/ref-java-6.6.33.Final.json'))
a['physical6'] = b['physical']
json.dump(a, open(f'{out}/ref-java.json', 'w'), indent=1, sort_keys=True)
PY
# Kotlin: 말마다 class K<i>(val <말>: Int) 한 파일, 한꺼번에 컴파일해서 오류가 난 파일을 모은다
mkdir -p "$W/kt"
python3 -c "
import json, sys
for i, w in enumerate(json.load(open('cases.json'))['kotlinWords']):
    open(f'$W/kt/K{i}.kt', 'w').write(f'class K{i}(val {w}: Int)\\n')
"
docker run --rm -v "$W":/w -v toolmini-kotlin:/kc eclipse-temurin:21-jdk sh -c '
set -e
if [ ! -x /kc/kotlinc/bin/kotlinc ]; then
  cd /tmp && curl -fsSL https://github.com/JetBrains/kotlin/releases/download/v2.5.0/kotlin-compiler-2.5.0.zip -o k.zip
  echo "eed3e0c994d7588d27f74e80c5623a97118006d78ed2c5bb756af97903815a27  k.zip" | sha256sum -c - >/dev/null
  apt-get -qq update >/dev/null && apt-get -qq install -y unzip >/dev/null && unzip -q k.zip -d /kc
fi
/kc/kotlinc/bin/kotlinc /w/kt -d /tmp/o > /w/kt.log 2>&1 || true
/kc/kotlinc/bin/kotlinc -version 2>&1 | head -1' >> "$OUT/versions.txt"
python3 - "$W" "$OUT" <<'PY'
import json, re, sys
w, out = sys.argv[1:]
words = json.load(open('cases.json'))['kotlinWords']
bad = sorted({words[int(i)] for i in re.findall(r'/K(\d+)\.kt:\d+:\d+: error', open(f'{w}/kt.log').read())})
json.dump({'notPropertyNames': bad}, open(f'{out}/ref-kotlin.json', 'w'), indent=1)
PY
curl -fsSL https://raw.githubusercontent.com/dominikh/go-tools/2025.1.1/config/config.go -o "$W/config.go"
docker run --rm -v "$(pwd)":/fx:ro -v "$W":/w -v "$OUT":/out python:3.13-slim sh -c 'pip install -q --target /pip inflection==0.5.1 >/dev/null 2>&1; python -I /fx/ref.py' >> "$OUT/versions.txt"
rm -rf "$W"
cat "$OUT/versions.txt"
