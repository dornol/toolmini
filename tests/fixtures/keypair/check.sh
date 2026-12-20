#!/bin/sh
# 컨테이너 안: /k/<이름>.{pem,pub.pem,jwk.json,pub.jwk.json,ssh,ssh.pub,fp} (keys.ts generateKey 결과)를 실제 도구로 확인하고
# 결과를 "이름<TAB>항목<TAB>OK|FAIL<TAB>메시지" 로 /out/check.tsv 에 쓴다. 서명 교차 확인용으로 openssl 서명을 /out/<이름>.sig 에 남긴다
apt-get update -qq >/dev/null && apt-get install -y -qq openssh-client openssh-server openssl python3-cryptography python3-jwcrypto >/dev/null 2>&1
R=/out/check.tsv; : > $R
ok() { printf '%s\t%s\tOK\t%s\n' "$1" "$2" "$3" >> $R; }
no() { printf '%s\t%s\tFAIL\t%s\n' "$1" "$2" "$(echo "$3" | tr '\n\t' '  ' | cut -c1-300)" >> $R; }
t() { n=$1; what=$2; shift 2; if out=$("$@" 2>&1); then ok $n "$what" "$(echo "$out" | head -1 | cut -c1-120)"; else no $n "$what" "$out"; fi; }
mkdir -p /run/sshd /root/.ssh /tmp/ssh && chmod 700 /root/.ssh
cp -R /k /tmp/k && chmod 600 /tmp/k/*
cd /tmp/k
printf 'hello toolmini\n' > /tmp/msg
for f in *.pem; do
  case $f in *.pub.pem) continue ;; esac
  n=${f%.pem}
  t $n openssl-priv openssl pkey -in $n.pem -noout -check
  [ "$n" = x25519 ] || t $n openssl-pair sh -c "openssl pkey -in $n.pem -pubout | cmp - $n.pub.pem"
  [ "$n" = x25519 ] && t $n openssl-pair sh -c "openssl pkey -in $n.pem -pubout | cmp - $n.pub.pem"
  t $n jwk-vs-pem python3 -c "
import json, sys
from jwcrypto import jwk
from cryptography.hazmat.primitives import serialization as S
priv = jwk.JWK(**json.load(open('$n.jwk.json')))
pub = jwk.JWK(**json.load(open('$n.pub.jwk.json')))
pem = S.load_pem_private_key(open('$n.pem','rb').read(), None)
a = priv.export_to_pem(private_key=True, password=None)
assert S.load_pem_private_key(a, None).public_key().public_bytes(S.Encoding.DER, S.PublicFormat.SubjectPublicKeyInfo) == pem.public_key().public_bytes(S.Encoding.DER, S.PublicFormat.SubjectPublicKeyInfo), 'JWK 개인키와 PEM 이 다른 키'
assert pub.export_to_pem() == open('$n.pub.pem','rb').read(), 'JWK 공개키와 PEM 공개키가 다름'
assert pub.thumbprint() == json.load(open('$n.pub.jwk.json'))['kid'], 'kid 가 RFC 7638 지문과 다름'
print('ok')"
  [ -f $n.ssh ] || continue
  t $n ssh-keygen-y sh -c "[ \"\$(ssh-keygen -y -f $n.ssh | cut -d' ' -f1-2)\" = \"\$(cut -d' ' -f1-2 $n.ssh.pub)\" ]"
  t $n ssh-keygen-l sh -c "[ \"\$(ssh-keygen -l -E sha256 -f $n.ssh.pub | cut -d' ' -f2)\" = \"\$(cat $n.fp)\" ]"
  t $n ssh-keygen-l-priv sh -c "[ \"\$(ssh-keygen -l -E sha256 -f $n.ssh | cut -d' ' -f2)\" = \"\$(cat $n.fp)\" ]"
  # ssh-keygen -i -m PKCS8 은 Ed25519 를 못 읽는다 (그 짝은 아래 python-ssh 가 확인)
  [ "$n" = ed25519 ] || t $n ssh-pem-pair sh -c "[ \"\$(ssh-keygen -i -m PKCS8 -f $n.pub.pem | cut -d' ' -f1-2)\" = \"\$(cut -d' ' -f1-2 $n.ssh.pub)\" ]"
  t $n sshsig sh -c "ssh-keygen -Y sign -q -f $n.ssh -n file /tmp/msg && echo 'me '\"\$(cut -d' ' -f1-2 $n.ssh.pub)\" > /tmp/allowed && ssh-keygen -Y verify -f /tmp/allowed -I me -n file -s /tmp/msg.sig < /tmp/msg; rm -f /tmp/msg.sig"
  t $n python-ssh python3 -c "
from cryptography.hazmat.primitives import serialization as S
k = S.load_ssh_private_key(open('$n.ssh','rb').read(), None)
p = S.load_pem_private_key(open('$n.pem','rb').read(), None)
assert k.private_bytes(S.Encoding.DER, S.PrivateFormat.PKCS8, S.NoEncryption()) == p.private_bytes(S.Encoding.DER, S.PrivateFormat.PKCS8, S.NoEncryption()), 'OpenSSH 개인키와 PEM 개인키가 다름'
print('ok')"
  case $n in ed*) openssl pkeyutl -sign -rawin -inkey $n.pem -in /tmp/msg -out /out/$n.sig ;; *) openssl dgst -sha256 -sign $n.pem -out /out/$n.sig /tmp/msg ;; esac
  cat $n.ssh.pub >> /root/.ssh/authorized_keys
done
chmod 600 /root/.ssh/authorized_keys
ssh-keygen -q -A
/usr/sbin/sshd -o PermitRootLogin=prohibit-password -o PubkeyAcceptedAlgorithms=+ssh-rsa
sleep 1
for f in *.ssh; do
  n=${f%.ssh}
  t $n sshd-login ssh -i $n.ssh -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR root@127.0.0.1 echo login-ok
done
{ ssh -V 2>&1; openssl version; dpkg-query -W python3-jwcrypto python3-cryptography; } > /out/versions.txt
