#!/bin/sh
# jasypt-spring-boot 6.0.0 기본과 같은 설정(SecureRandom salt·IV, 6.x 기본 반복)으로 만든 값
cd /w
CP=jasypt-1.9.3.jar:jsb-6.0.0.jar
E=com.ulisesbocchio.jasyptspringboot.encryptor
for x in PBEWITHHMACSHA512ANDAES_256:210000 PBEWITHHMACSHA256ANDAES_256:600000 PBEWithMD5AndDES:600000; do
  alg=${x%%:*}; it=${x##*:}
  v=$(java -cp $CP org.jasypt.intf.cli.JasyptPBEStringEncryptionCLI input="$INPUT" password="$PW" algorithm=$alg keyObtentionIterations=$it saltGeneratorClassName=$E.SecureRandomSaltGenerator ivGeneratorClassName=$E.SecureRandomIvGenerator verbose=false 2>&1)
  echo "$alg|RandomIvGenerator|base64|$it|$v"
done
