#!/bin/sh
set -e
cd /w
P=changeit
for st in PKCS12 JKS JCEKS; do
  lc=$(echo $st | tr A-Z a-z)
  keytool -genkeypair -keystore $V-$lc.ks -storetype $st -storepass $P -keypass $P -alias server -keyalg RSA -keysize 2048 -validity 365 -dname "CN=localhost, OU=Dev, O=Example, C=KR" -ext "SAN=dns:localhost,ip:127.0.0.1" 2>/dev/null
  keytool -genkeypair -keystore $V-$lc.ks -storetype $st -storepass $P -keypass $P -alias ec-key -keyalg EC -groupname secp256r1 -validity 30 -dname "CN=ec.example.com" 2>/dev/null
  keytool -exportcert -keystore $V-$lc.ks -storepass $P -alias ec-key -rfc -file /tmp/ec.pem 2>/dev/null
  keytool -importcert -noprompt -keystore $V-$lc.ks -storetype $st -storepass $P -alias trusted-ec -file /tmp/ec.pem 2>/dev/null
done
keytool -genkeypair -keystore $V-jks-keypass.ks -storetype JKS -storepass $P -keypass keypass1 -alias server -keyalg RSA -keysize 2048 -dname "CN=kp" 2>/dev/null
keytool -J-Dkeystore.pkcs12.legacy -genkeypair -keystore $V-pkcs12-legacy.ks -storetype PKCS12 -storepass $P -alias server -keyalg RSA -keysize 2048 -dname "CN=legacy" 2>/dev/null
keytool -genseckey -keystore $V-pkcs12.ks -storetype PKCS12 -storepass $P -keypass $P -alias aes-secret -keyalg AES -keysize 256 2>/dev/null
keytool -J-Dkeystore.pkcs12.certProtectionAlgorithm=NONE -J-Dkeystore.pkcs12.macAlgorithm=NONE -importcert -noprompt -keystore $V-truststore-nopass.p12 -storetype PKCS12 -storepass $P -alias root -file /tmp/ec.pem 2>/dev/null
if [ $V = j21 ]; then
  keytool -genseckey -keystore j21-jceks-secret.ks -storetype JCEKS -storepass $P -keypass $P -alias aes-key -keyalg AES -keysize 128 2>/dev/null
  keytool -genseckey -keystore j21-jceks-secret.ks -storetype JCEKS -storepass $P -keypass hmacpass -alias hmac-key -keyalg HmacSHA256 -keysize 256 2>/dev/null
  echo "db-p@ss-123" | keytool -importpass -keystore j21-jceks-secret.ks -storetype JCEKS -storepass $P -keypass $P -alias db.password 2>/dev/null
fi
# 기준값: 별칭·종류·SHA-256
for f in $V-*.ks $V-*.p12 j21-jceks-secret.ks; do [ -f $f ] || continue; keytool -list -keystore $f -storepass $P 2>/dev/null | awk -v f=$f '/Entry/{split($0,a,","); al=a[1]; ty=a[4]; gsub(/ /,"",ty); if (ty=="SecretKeyEntry") print f" "al" "ty" -"} /SHA-256/{print f" "al" "ty" "$NF}'; done > /w/$V-expected.txt
