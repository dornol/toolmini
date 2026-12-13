#!/bin/sh
# SSH 키·설정 분석(sshkey.ts·sshconfig.ts) 시험 자료. Docker 의 Debian(OpenSSH·putty-tools) 안에서 만든다.
# - keys/: 종류별 시험용 키(이 스크립트가 만든 것, 어디에도 쓰지 않음)와 ssh-keygen -l 지문(정답표 keys/fingerprints.txt)
#   암호 걸린 키의 암호는 "test-pass". PuTTY .ppk(v2·v3)는 puttygen 으로 변환.
# - authorized_keys·known_hosts(해시 포함) 예시
# - config/: 시험용 ~/.ssh/config 와 호스트별 `ssh -G` 출력 (실제로 적용되는 값의 정답표)
# 사용: sh tests/fixtures/sshkey/make.sh
set -e
cd "$(dirname "$0")"
rm -rf keys config && mkdir -p keys config
docker run --rm -i -v "$PWD:/out" debian:trixie-slim sh -s <<'IN'
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null && apt-get install -y -qq openssh-client putty-tools >/dev/null
cd /out/keys
C=test@example.test
gen() { n=$1; shift; ssh-keygen -q "$@" -C "$C-$n" -f "$n"; }
gen ed25519 -t ed25519 -N ''
gen ed25519-enc -t ed25519 -N test-pass
gen ecdsa256 -t ecdsa -b 256 -N ''
gen ecdsa384 -t ecdsa -b 384 -N ''
gen ecdsa521 -t ecdsa -b 521 -N ''
gen rsa1024 -t rsa -b 1024 -N ''
gen rsa2048 -t rsa -b 2048 -N ''
gen rsa4096 -t rsa -b 4096 -N ''
gen rsa-enc -t rsa -b 3072 -N test-pass
gen rsa-pem -t rsa -b 2048 -N '' -m PEM
gen rsa-pem-enc -t rsa -b 2048 -N test-pass -m PEM
gen rsa-pkcs8 -t rsa -b 2048 -N '' -m PKCS8
gen ecdsa-pem -t ecdsa -b 256 -N '' -m PEM
gen ed25519-pkcs8 -t ed25519 -N '' -m PKCS8 2>/dev/null || true
puttygen ed25519 -O private -o ed25519-v3.ppk --ppk-param version=3 2>/dev/null
puttygen rsa2048 -O private -o rsa2048-v2.ppk --ppk-param version=2 2>/dev/null
printf test-pass > /tmp/pp
puttygen ed25519 -O private -o ed25519-enc-v3.ppk --new-passphrase /tmp/pp 2>/dev/null
# PuTTY 공개키 형식(SSH2/RFC4716) 과 ssh-keygen 의 RFC4716 내보내기
puttygen ed25519 -O public -o ed25519-putty.pub 2>/dev/null
ssh-keygen -e -f rsa2048.pub > rsa2048-rfc4716.pub
# 지문 정답표
for f in *.pub; do
  printf '%s\t%s\t%s\n' "$f" "$(ssh-keygen -l -f "$f")" "$(ssh-keygen -l -E md5 -f "$f" | awk '{print $2}')"
done > fingerprints.txt
ssh -V 2>&1 | sed 's/^/# /' >> fingerprints.txt
# authorized_keys: 옵션, 주석 줄, 같은 키 두 번, 약한 키
{
  echo '# 운영 서버 배포 키'
  cat ed25519.pub
  printf 'from="203.0.113.0/24,!203.0.113.9",no-port-forwarding,no-agent-forwarding %s\n' "$(cat rsa4096.pub)"
  printf 'command="/usr/local/bin/backup-only",restrict %s\n' "$(cat ecdsa256.pub)"
  printf 'restrict,pty,expiry-time="20271231" %s\n' "$(cat ecdsa384.pub)"
  cat rsa1024.pub
  cat ed25519.pub
  echo 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBROKEN-base64 broken@example.test'
} > ../authorized_keys
# known_hosts: 평문과 해시(ssh-keygen -H), @cert-authority, @revoked
{
  printf 'git.example.test,198.51.100.7 %s\n' "$(cut -d' ' -f1,2 ed25519.pub)"
  printf '[bastion.example.test]:2222 %s\n' "$(cut -d' ' -f1,2 ecdsa256.pub)"
  printf '@cert-authority *.corp.example.test %s\n' "$(cut -d' ' -f1,2 rsa2048.pub)"
  printf '@revoked old.example.test %s\n' "$(cut -d' ' -f1,2 rsa1024.pub)"
} > /tmp/kh
cp /tmp/kh ../known_hosts
cp /tmp/kh /tmp/kh2 && ssh-keygen -H -f /tmp/kh2 >/dev/null 2>&1 && cp /tmp/kh2 ../known_hosts-hashed
ssh-keygen -F git.example.test -f /tmp/kh2 > ../known_hosts-lookup.txt
# config 와 ssh -G
cd /out/config
cat > config <<'CFG'
# 시험용 ~/.ssh/config
Host bastion
    HostName bastion.example.test
    User ops
    Port 2222
    IdentityFile ~/.ssh/id_ed25519

Host app-* !app-legacy
    User deploy
    ProxyJump bastion
    IdentitiesOnly yes
    IdentityFile ~/.ssh/deploy_ed25519

Host app-legacy
    HostName 192.0.2.50
    User root
    HostKeyAlgorithms +ssh-rsa
    PubkeyAcceptedAlgorithms +ssh-rsa

Host git.example.test
    User git
    IdentityFile ~/.ssh/github_ed25519
    StrictHostKeyChecking accept-new

Match host db-*.example.test
    User dba
    LocalForward 15432 localhost:5432

Host *
    User nobody
    ServerAliveInterval 30
    ForwardAgent yes
    IdentityFile ~/.ssh/id_rsa
    ControlMaster auto
    ControlPath ~/.ssh/cm-%r@%h:%p
    ControlPersist 10m
CFG
for h in bastion app-web app-legacy git.example.test db-1.example.test other.example.test; do
  ssh -G -F config "$h" > "G-$h.txt"
done
ssh -V 2>&1 | sed 's/^/# /' > ssh-version.txt
chown -R $(stat -c %u /out) /out/keys /out/config /out/authorized_keys /out/known_hosts* 2>/dev/null || true
IN
ls keys config
