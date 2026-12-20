#!/bin/bash
# 컨테이너 안: /k/<알고리즘>.{pem,pub.pem,sig,ct,ss} (pq.ts 가 무작위 seed 로 만든 것)을 OpenSSL 3.5 로 확인해
# "알고리즘<TAB>항목<TAB>OK|FAIL<TAB>메시지" 를 /out/check.tsv 에, openssl 서명을 /out/<알고리즘>.osig 에 쓴다
apt-get update -qq >/dev/null && apt-get install -y -qq openssl >/dev/null 2>&1
R=/out/check.tsv; : > $R
t() { a=$1; w=$2; shift 2; if o=$("$@" 2>&1); then printf '%s\t%s\tOK\t\n' $a $w >> $R; else printf '%s\t%s\tFAIL\t%s\n' $a $w "$(echo "$o" | tr '\n\t' '  ' | cut -c1-300)" >> $R; fi; }
cd /k
for f in *.pub.pem; do
  a=${f%.pub.pem}
  t $a read openssl pkey -in $a.pem -noout -text
  t $a pubout bash -c "openssl pkey -in $a.pem -pubout | cmp - $a.pub.pem"
  case $a in
    ML-KEM*) t $a decap bash -c "openssl pkeyutl -decap -inkey $a.pem -in $a.ct -secret /tmp/ss && cmp /tmp/ss $a.ss" ;;
    *) t $a verify openssl pkeyutl -verify -rawin -pubin -inkey $a.pub.pem -in /fx/msg.txt -sigfile $a.sig
       t $a sign openssl pkeyutl -sign -rawin -inkey $a.pem -in /fx/msg.txt -out /out/$a.osig ;;
  esac
done
