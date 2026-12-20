#!/bin/sh
# 컨테이너 안에서: /w/ossl.tsv 사례를 openssl enc 로 암호화 (salt 고정 -S) → /out/<이름>.json, 그리고 /w/cmds.sh 가 있으면 실행
set -e
name=$1
out=/out/$name.json
echo '{' > $out
first=1
while IFS="$(printf '\t')" read -r id mode bits kdf iter salt; do
  case $kdf in
    pbkdf2-sha256) k="-pbkdf2 -iter $iter -md sha256" ;;
    pbkdf2-sha512) k="-pbkdf2 -iter $iter -md sha512" ;;
    evp-md5) k="-md md5" ;;
    evp-sha256) k="-md sha256" ;;
  esac
  b64=$(openssl enc -aes-$bits-$mode $k -S $salt -pass file:/w/pw/$id.txt -a -A -in /w/pt/$id.bin 2>/dev/null)
  [ $first = 1 ] || echo ',' >> $out
  first=0
  printf ' "%s": "%s"' "$id" "$b64" >> $out
done < /w/ossl.tsv
printf '\n}\n' >> $out
if [ -f /w/cmds.sh ]; then mkdir -p /out/$name-cmd; cd /out/$name-cmd && sh /w/cmds.sh; fi
openssl version
