#!/bin/sh
# /ssh 키 탭의 PuTTY .ppk 암호 풀기·Private-MAC 확인 정답: Debian 의 puttygen 이 만든 키 (비밀번호 test-pass-1)
#  - v2 (aes256-cbc, SHA-1 키 유도, HMAC-SHA1) · v3 (Argon2id·Argon2i·Argon2d, HMAC-SHA256) × ed25519·rsa·ecdsa, 암호 없는 것도
#  - <이름>.pub: 같은 키의 OpenSSH 공개키 (puttygen -O public-openssh)
#  키는 시험용으로 새로 만든 것. 사용: sh tests/fixtures/ppk/make.sh
set -e
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/out debian:trixie-slim sh -ec '
  apt-get update -qq >/dev/null && apt-get install -y -qq putty-tools >/dev/null
  cd /out && rm -f *.ppk *.pub
  dpkg-query -W putty-tools > version.txt
  echo test-pass-1 > /tmp/pw
  gen() { # 이름 종류 ppk-param [암호]
    n=$1; t=$2; p=$3
    case $t in rsa) tb="-t rsa -b 2048";; ecdsa) tb="-t ecdsa -b 256";; *) tb="-t $t";; esac
    if [ "$4" = nopass ]; then puttygen $tb -C fixture-$n -o $n.ppk --ppk-param $p --new-passphrase /dev/null
    else puttygen $tb -C fixture-$n -o $n.ppk --ppk-param $p --new-passphrase /tmp/pw; fi
    if [ "$4" = nopass ]; then puttygen $n.ppk -O public-openssh -o $n.pub; else puttygen $n.ppk -O public-openssh -o $n.pub --old-passphrase /tmp/pw; fi
  }
  for t in ed25519 rsa ecdsa; do
    gen $t-v2 $t version=2
    gen $t-v3-argon2id $t version=3,kdf=argon2id,memory=1024,passes=2,parallelism=1
    gen $t-v3-argon2i $t version=3,kdf=argon2i,memory=2048,passes=1,parallelism=2
    gen $t-v3-argon2d $t version=3,kdf=argon2d,memory=1024,passes=3,parallelism=1
  done
  # puttygen 기본값 (v3, Argon2id, 8192KiB, 시간 기준 passes)
  puttygen -t ed25519 -C fixture-default -o default.ppk --new-passphrase /tmp/pw
  puttygen default.ppk -O public-openssh -o default.pub --old-passphrase /tmp/pw
  gen ed25519-v2-plain ed25519 version=2 nopass
  gen ed25519-v3-plain ed25519 version=3 nopass
  chown -R '"$(id -u):$(id -g)"' /out'
ls *.ppk | wc -l
