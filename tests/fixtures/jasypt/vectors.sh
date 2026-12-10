#!/bin/sh
# 컨테이너 안: 알고리즘 × IV × 출력 형식마다 jasypt 로 암호화한 값을 만든다 (Java 쪽 기준값)
cd /w
J="java -cp jasypt-1.9.3.jar"
for alg in PBEWITHHMACSHA512ANDAES_256 PBEWithMD5AndDES PBEWITHHMACSHA256ANDAES_128 PBEWITHHMACSHA1ANDAES_256 PBEWITHHMACSHA384ANDAES_256 PBEWITHHMACSHA224ANDAES_128 PBEWithMD5AndTripleDES PBEWithSHA1AndDESede PBEWithSHA1AndRC2_40 PBEWithSHA1AndRC2_128; do
  case $alg in PBEWITH*AES*) ivs="RandomIvGenerator" ;; *) ivs="NoIvGenerator RandomIvGenerator" ;; esac
  for iv in $ivs; do for out in base64 hexadecimal; do for it in 1000 7; do
    v=$($J org.jasypt.intf.cli.JasyptPBEStringEncryptionCLI input="$INPUT" password="$PW" algorithm=$alg ivGeneratorClassName=org.jasypt.iv.$iv stringOutputType=$out keyObtentionIterations=$it verbose=false 2>&1)
    echo "$alg|$iv|$out|$it|$v"
  done; done; done
done
