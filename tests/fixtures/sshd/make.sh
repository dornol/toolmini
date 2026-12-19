#!/bin/sh
# sshd_config 분석(sshdconfig.ts) 시험 자료: 상황별 sshd_config 와 sshd_config.d 를 실제 sshd 에 넣고
#   paste.txt          — 사용자가 붙여 넣을 `head -n 1000 /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf` 출력
#   t-<이미지>.txt      — `sshd -t` 결과 (오류·Deprecated 경고, 통과면 빈 파일)
#   T-<이미지>-<계정>@<주소>.txt — `sshd -T -C user=…,host=…,addr=…` (그 접속에 실제로 적용되는 값의 정답표)
# 이미지: OpenSSH 10.0(Debian trixie·Alpine 3.22), 9.6(Ubuntu 24.04). 계정·주소·호스트 이름은 모두 시험용.
# 사용: sh tests/fixtures/sshd/make.sh
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
P=toolmini-sshdfx
mk() { printf 'FROM %s\nRUN %s\n' "$2" "$3" | docker build -q -t $P-$1 - >/dev/null; }
mk trixie debian:trixie-slim 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-server >/dev/null && mkdir -p /run/sshd'
mk u2404 ubuntu:24.04 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-server >/dev/null && mkdir -p /run/sshd'
mk alpine alpine:3.22 'apk add --no-cache openssh-server >/dev/null'

# run 이름 "이미지들" "계정@주소 …" : 이름/etc/ssh 를 /etc/ssh 위에 얹어 sshd -t, sshd -T -C 를 남긴다
run() { name=$1; shift; rm -f "$OUT/$name"/t-*.txt "$OUT/$name"/T-*.txt "$OUT/$name/paste.txt"; scen2 "$name" "$@"; }
scen2() {
  name=$1; imgs=$2; conns=$3
  for img in $imgs; do
    docker run --rm -v "$OUT/$name/etc/ssh":/src:ro -v "$OUT/$name":/work $P-$img sh -c '
      (getent group ops || addgroup ops || groupadd ops) >/dev/null 2>&1
      (getent group sftponly || addgroup sftponly || groupadd sftponly) >/dev/null 2>&1
      u() { (adduser -D "$1" || useradd -m "$1") >/dev/null 2>&1; for g in $2; do (addgroup "$1" "$g" || usermod -aG "$g" "$1") >/dev/null 2>&1; done; }
      u alice ops; u deploy ops; u sam sftponly; u bob ""
      ssh-keygen -A >/dev/null
      if [ -f /src/sshd_config ]; then cp /src/sshd_config /etc/ssh/sshd_config; fi
      rm -rf /etc/ssh/sshd_config.d; mkdir -p /etc/ssh/sshd_config.d
      if [ -d /src/sshd_config.d ]; then cp /src/sshd_config.d/* /etc/ssh/sshd_config.d/ 2>/dev/null || true; fi
      mkdir -p /run/sshd
      if ls /etc/ssh/sshd_config.d/*.conf >/dev/null 2>&1; then head -n 1000 /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf > /work/paste.txt; else cp /etc/ssh/sshd_config /work/paste.txt; fi
      sshd -t > /work/t-'"$img"'.txt 2>&1 || true
      for c in '"$conns"'; do sshd -T -C "user=${c%@*},host=client.example.test,addr=${c#*@}" > "/work/T-'"$img"'-$c.txt" 2>&1 || true; done
      chown -R $(stat -c %u /work) /work'
  done
}
put() { mkdir -p "$(dirname "$OUT/$1")"; cat > "$OUT/$1"; }

# 1) Ubuntu 기본 설정 끝에 관리자가 비밀번호 로그인을 껐지만, 위의 Include 로 먼저 읽힌 cloud-init 파일이 이긴다
rm -rf "$OUT/cloudinit" && mkdir -p "$OUT/cloudinit/etc/ssh/sshd_config.d"
docker run --rm $P-u2404 cat /etc/ssh/sshd_config > "$OUT/cloudinit/etc/ssh/sshd_config"
printf '\n# 관리자 추가\nPasswordAuthentication no\nPermitRootLogin no\n' >> "$OUT/cloudinit/etc/ssh/sshd_config"
printf 'PasswordAuthentication yes\n' > "$OUT/cloudinit/etc/ssh/sshd_config.d/50-cloud-init.conf"
run cloudinit "u2404 trixie" "bob@203.0.113.7 root@203.0.113.7"

# 2) Match 블록: 그룹(sftp 전용)·계정+주소(! 제외)·주소, Include 안의 Match 는 그 파일에서 끝남, 맨 아래 덧붙인 줄은 Match 안에 들어감
rm -rf "$OUT/match"
put match/etc/ssh/sshd_config <<'CFG'
Include /etc/ssh/sshd_config.d/*.conf
Port 22
Port 2222
PermitRootLogin prohibit-password
PasswordAuthentication no
KbdInteractiveAuthentication no
UsePAM yes
AllowTcpForwarding no
X11Forwarding no
AllowGroups ops sftponly root
Subsystem sftp internal-sftp

Match Group sftponly
    ChrootDirectory /srv/sftp/%u
    ForceCommand internal-sftp
    PermitTTY no

Match User deploy Address 10.0.0.0/8,!10.9.0.0/16
    AllowTcpForwarding local
    PermitOpen db.internal:5432 cache.internal:6379

Match Address 192.168.0.0/16
    PasswordAuthentication yes

# 운영자가 나중에 덧붙임 (들여쓰기를 안 했지만 위 Match 안에 들어간다)
MaxAuthTries 3
ClientAliveInterval 300
CFG
put match/etc/ssh/sshd_config.d/10-forwarding.conf <<'CFG'
GatewayPorts clientspecified
Match User alice
    AllowTcpForwarding yes
CFG
put match/etc/ssh/sshd_config.d/20-banner.conf <<'CFG'
Banner /etc/issue.net
CFG
run match "trixie u2404" "alice@192.168.1.10 alice@203.0.113.7 deploy@10.1.2.3 deploy@10.9.0.5 sam@203.0.113.7 bob@192.168.5.5 root@10.1.2.3"

# 3) 약한 설정: root 비밀번호 로그인, 빈 비밀번호, PAM 으로 남은 비밀번호 로그인, 옛 알고리즘, 없어진 옵션
rm -rf "$OUT/weak"
put weak/etc/ssh/sshd_config <<'CFG'
Protocol 2
UsePrivilegeSeparation sandbox
PermitRootLogin yes
PermitEmptyPasswords yes
PasswordAuthentication no
ChallengeResponseAuthentication yes
UsePAM yes
StrictModes no
X11Forwarding yes
UseDNS yes
Ciphers +aes128-cbc
MACs +hmac-sha1-96
KexAlgorithms +diffie-hellman-group14-sha1
HostKeyAlgorithms +ssh-rsa
PubkeyAcceptedAlgorithms +ssh-rsa
MaxAuthTries 20
Subsystem sftp /usr/lib/openssh/sftp-server
CFG
run weak "trixie u2404" "root@203.0.113.7"

# 4) sshd 가 시작하지 못하는 설정: 오타, Match 뒤에 Match 에서 못 쓰는 옵션
rm -rf "$OUT/broken"
put broken/etc/ssh/sshd_config <<'CFG'
PermitRootLogn no
PasswordAuthentication no

Match User backup
    ForceCommand /usr/local/bin/backup-only

# 포트를 바꾸려고 맨 아래에 덧붙임
Port 2222
CFG
run broken "trixie u2404" "bob@203.0.113.7"

# 5) Alpine 기본 설정: AllowTcpForwarding no 라 -L·-R·ProxyJump 가 안 됨
rm -rf "$OUT/alpine"
mkdir -p "$OUT/alpine/etc/ssh"
docker run --rm $P-alpine cat /etc/ssh/sshd_config > "$OUT/alpine/etc/ssh/sshd_config"
run alpine "alpine" "bob@203.0.113.7"

for i in trixie u2404 alpine; do docker run --rm $P-$i sshd -V 2>&1 | sed "s/^/# $i: /"; done > "$OUT/versions.txt"
ls -R "$OUT" | head -60
