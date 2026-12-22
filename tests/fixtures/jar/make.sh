#!/bin/sh
# JAR·class 검사(jar.ts) 시험 자료.
#  - hello-<N>.class: javac --release N 으로 만든 클래스 (major 52·55·61·65·69)
#  - mrjar.jar: Multi-Release(META-INF/versions/17), module-info, Main-Class 가 있는 평범한 jar (jar 도구)
#  - boot-trimmed.jar: ../spring/app 을 -Pconflicts 로 만든 Spring Boot 실행 jar 를 줄인 것. 구조(BOOT-INF/lib·classpath.idx·layers.idx·
#    MANIFEST)와 모든 항목 이름은 그대로 두고, 라이브러리 안 클래스는 앞 10바이트(매직·버전)만 남김. 중복 클래스 확인용으로
#    spring-jcl·commons-logging·slf4j 구현체의 클래스 이름은 남기고, 나머지 라이브러리는 META-INF 만 남김.
# 필요: JDK 8·17·21·25 (JAVA8_HOME·JAVA17_HOME·JAVA21_HOME·JAVA25_HOME), Gradle 9 (GRADLE), python3. 사용: sh tests/fixtures/jar/make.sh
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
W=$(mktemp -d); trap 'rm -rf "$W" 2>/dev/null || :' EXIT
GRADLE=${GRADLE:-gradle}
J21=${JAVA21_HOME:?JAVA21_HOME}/bin
J25=${JAVA25_HOME:?JAVA25_HOME}/bin
for r in 8 11 17 21; do mkdir -p "$W/c$r"; "$J21/javac" -nowarn --release $r -d "$W/c$r" src/Hello.java 2>/dev/null; cp "$W/c$r/Hello.class" "$OUT/hello-$r.class"; done
mkdir -p "$W/c25"; "$J25/javac" --release 25 -d "$W/c25" src/Hello.java; cp "$W/c25/Hello.class" "$OUT/hello-25.class"

# Multi-Release jar
mkdir -p "$W/mr/base" "$W/mr/v17"
"$J21/javac" --release 11 -d "$W/mr/base" src/mr/module-info.java src/mr/demo/util/Strings.java src/mr/demo/Main.java
"$J21/javac" --release 17 -cp "$W/mr/base" -d "$W/mr/v17" src/mr17/demo/util/Strings.java
printf 'Automatic-Module-Name: demo.util\nImplementation-Version: 1.2.0\n' > "$W/mf"
rm -f mrjar.jar
"$J21/jar" --create --file mrjar.jar --manifest "$W/mf" --main-class demo.Main -C "$W/mr/base" . --release 17 -C "$W/mr/v17" .

( cd ../spring/app && JAVA_HOME=${JAVA21_HOME} $GRADLE -q bootJar --no-daemon -Pconflicts && cp build/libs/demo-0.0.1.jar "$W/boot.jar" && $GRADLE -q bootJar --no-daemon )
python3 - "$W/boot.jar" "$OUT/boot-trimmed.jar" <<'PY'
import io, re, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
KEEP = re.compile(r'^(spring-jcl|commons-logging|slf4j-simple|logback-classic|jakarta\.servlet-api|javax\.servlet-api|tomcat-embed-core)-')
def trim_nested(data, name):
    zin = zipfile.ZipFile(io.BytesIO(data)); out = io.BytesIO()
    keep_classes = bool(KEEP.match(name))
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for i in zin.infolist():
            n = i.filename
            if n.startswith('META-INF/') and not n.endswith('.class') and (n.endswith('MANIFEST.MF') or n.endswith('pom.properties') or '/services/' in n or n.endswith('/')):
                z.writestr(i, zin.read(n))
            elif n.endswith('.class') and (keep_classes or n.startswith('META-INF/versions/') and n.endswith('module-info.class') or n == 'module-info.class'):
                z.writestr(i, zin.read(n)[:10])
    return out.getvalue()
zin = zipfile.ZipFile(src)
with zipfile.ZipFile(dst, 'w') as z:
    for i in zin.infolist():
        d = zin.read(i.filename)
        if i.filename.startswith('BOOT-INF/lib/') and i.filename.endswith('.jar'):
            d = trim_nested(d, i.filename[len('BOOT-INF/lib/'):])
        elif i.filename.startswith('org/springframework/boot/loader/') and i.filename.endswith('.class'):
            d = d[:10]
        zi = zipfile.ZipInfo(i.filename, i.date_time); zi.compress_type = i.compress_type; zi.external_attr = i.external_attr
        z.writestr(zi, d)
PY
ls -la "$OUT"
