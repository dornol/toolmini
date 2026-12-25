#!/bin/sh
# /ssh 키 탭의 OpenSSH 암호 키(openssh-key-v1, bcrypt KDF) 정답:
#  - kdf.json: Python bcrypt.kdf (pyca/bcrypt) 가 낸 bcrypt_pbkdf 값 (비밀번호·솔트·길이·반복 여러 가지)
#  - <종류>-<암호>.key: ssh-keygen 이 그 암호로 건 키 (비밀번호 test-pass-1, 주석 fixture-<종류>-<암호>)
#    <종류>.pub 의 정답은 ssh-keygen -y -P 로 푼 공개키. 키는 시험용으로 새로 만든 것
# 사용: sh tests/fixtures/sshenc/make.sh
set -e
cd "$(dirname "$0")"
docker run --rm -v "$(pwd)":/out alpine:3.22 sh -c '
  apk add -q openssh-keygen py3-bcrypt >/dev/null
  cd /out && rm -f *.key *.pub
  apk list -I openssh-keygen py3-bcrypt 2>/dev/null | cut -d" " -f1 > version.txt
  python3 -c "
import bcrypt, json
cases = [(b\"p\", b\"s\", 16, 1), (b\"password\", b\"salt\", 32, 4), (b\"test-pass-1\", bytes(range(16)), 48, 16), (b\"\\xed\\x95\\x9c\\xea\\xb8\\x80 \\xec\\x95\\x94\\xed\\x98\\xb8\", b\"0123456789abcdef\", 64, 2), (b\"x\" * 100, b\"long salt \" * 9, 77, 3)]
json.dump([{\"pass\": p.hex(), \"salt\": s.hex(), \"len\": n, \"rounds\": r, \"key\": bcrypt.kdf(password=p, salt=s, desired_key_bytes=n, rounds=r, ignore_few_rounds=True).hex()} for p, s, n, r in cases], open(\"kdf.json\", \"w\"), indent=1)
"
  for c in aes256-ctr aes128-ctr aes192-ctr aes128-cbc aes256-cbc aes128-gcm@openssh.com aes256-gcm@openssh.com chacha20-poly1305@openssh.com; do
    n=$(echo $c | cut -d@ -f1)
    for t in ed25519 rsa ecdsa; do
      [ $t = rsa ] && b="-b 2048" || b=""
      ssh-keygen -q -t $t $b -N test-pass-1 -Z $c -a 4 -C fixture-$t-$n -f $t-$n.key
      ssh-keygen -y -P test-pass-1 -f $t-$n.key > $t-$n.pub
      rm -f $t-$n.key.pub
    done
  done
  # 기본값 (OpenSSH 10.0: aes256-ctr, 24회): ssh-keygen -t ed25519 -N 만 준 것
  ssh-keygen -q -t ed25519 -N test-pass-1 -C fixture-default -f default.key && rm default.key.pub
  ssh-keygen -y -P test-pass-1 -f default.key > default.pub
  chown '"$(id -u):$(id -g)"' *.key *.pub kdf.json version.txt'
ls *.key | wc -l
