#!/bin/sh
# keytool 출력 읽기의 정답. tests/fixtures/keystore 의 키스토어(JDK 17·21·25 가 만든 것)를 그 JDK 의 keytool 로 영어·한국어 출력:
#  <JDK>-<en|ko>-<키스토어>.v.txt : keytool -list -v,  .txt : keytool -list (항목마다 SHA-256 지문 한 줄)
#  <JDK>-<en|ko>-printcert.txt    : keytool -printcert -file (leaf.crt·int.crt·ca.crt 를 이은 체인)
# JDK 8·11 은 JKS 만 (j17-jks.ks): 옛 JDK 의 출력 꼴. 정답(별칭·항목 유형·지문)은 ../keystore/j*-expected.txt 와 키스토어 파일 자체
# 사용: sh tests/fixtures/keytooltext/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
K="$(cd ../keystore && pwd)"
for V in 8 11 17 21 25; do
  docker run --rm -e V=$V -e U="$(id -u):$(id -g)" -v "$K":/k:ro -v "$(pwd)":/out eclipse-temurin:$V-jre sh -c '
    cd /out
    java -version 2>&1 | head -1 > jdk-$V-version.txt
    cat /k/leaf.crt /k/int.crt /k/ca.crt > /tmp/chain.pem
    for L in en ko; do
      [ $L = ko ] && J="-J-Duser.language=ko -J-Duser.country=KR" || J="-J-Duser.language=en -J-Duser.country=US"
      if [ $V -lt 17 ]; then files=/k/j17-jks.ks; else files=$(ls /k/j$V-*.ks /k/j$V-*.p12 2>/dev/null); fi
      for f in $files; do
        n=$(basename $f); n=${n%.*}
        keytool $J -list -v -keystore $f -storepass changeit > $V-$L-$n.v.txt 2>/dev/null || true
        keytool $J -list -keystore $f -storepass changeit > $V-$L-$n.txt 2>/dev/null || true
      done
      keytool $J -printcert -file /tmp/chain.pem > $V-$L-printcert.txt 2>/dev/null
    done
    chown $U /out/*.txt'
done
