#!/bin/sh
# sshd 로그 분석(sshdlog.ts) 시험 자료: 실제 sshd 를 syslog 와 함께 띄우고 상황별로 접속해 서버 로그를 남긴다.
#   Debian trixie(OpenSSH 10.0)·Ubuntu 24.04(9.6): rsyslog → /var/log/auth.log (배포판 기본과 같은 ISO 시각)
#   Rocky 9(8.7): rsyslog → /var/log/secure (전통 형식, journalctl -u sshd 와 같은 모양)
#   Alpine 3.22(10.0): busybox syslogd → /var/log/messages
# 접속마다 클라이언트 주소를 바꾼다 (203.0.113.0/24, 문서용 주소). 계정·호스트 이름·키·비밀번호는 모두 시험용.
# 결과: tests/fixtures/sshd/log/<이미지>-<상황>.txt (상황 하나의 로그), <이미지>-all.txt (전체, 하루치 로그처럼)
# 사용: sh tests/fixtures/sshd/make-log.sh
set -e
cd "$(dirname "$0")"
OUT=$(pwd)/log
P=toolmini-sshdlog
NET=$P-net
W=$(mktemp -d)
cleanup() { docker rm -f $P-srv $P-web >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; }
trap 'cleanup; rm -rf "$W" 2>/dev/null || :' EXIT
cleanup
rm -rf "$OUT" && mkdir -p "$OUT"
docker network create --subnet 203.0.113.0/24 $NET >/dev/null

ssh-keygen -q -t ed25519 -N '' -C app@laptop -f "$W/good"
for k in other other2 other3 other4; do ssh-keygen -q -t ed25519 -N '' -C $k@laptop -f "$W/$k"; done
ssh-keygen -q -t rsa -b 2048 -N '' -C rsa@laptop -f "$W/rsa"

cat > "$W/sshd_config" <<'CFG'
Port 22
Port 2222
Port 2223
HostKey /etc/ssh/ssh_host_ed25519_key
PasswordAuthentication yes
KbdInteractiveAuthentication no
PermitRootLogin no
MaxAuthTries 3
MaxStartups 3:100:3
LoginGraceTime 20
DenyUsers bob
DenyGroups blocked
AllowTcpForwarding no
KexAlgorithms curve25519-sha256,curve25519-sha256@libssh.org
PubkeyAcceptedAlgorithms ssh-ed25519,rsa-sha2-512,rsa-sha2-256
Subsystem sftp internal-sftp
Match User app
	AllowTcpForwarding yes
	PermitOpen web.example.test:80
Match LocalPort 2222
	AllowUsers app
Match LocalPort 2223
	LogLevel VERBOSE
Match User sftp
	ChrootDirectory /srv/sftp
	ForceCommand internal-sftp
CFG

# 서버 이미지: 계정과 홈·키 권한 상황을 미리 만든다
setup='
for u in app pw bob carol lax lax2 nosh locked expired sftp; do (useradd -m -s /bin/sh $u || adduser -D -s /bin/sh $u) >/dev/null 2>&1; done
(groupadd blocked || addgroup blocked) >/dev/null 2>&1; (usermod -aG blocked carol || addgroup carol blocked) >/dev/null 2>&1
for u in app pw bob carol lax lax2 nosh expired sftp; do echo "$u:Pw-$u-1x" | chpasswd; done
echo "pw:pw-secret-1" | chpasswd
for h in /root /home/*; do mkdir -p $h/.ssh && cp /w/good.pub $h/.ssh/authorized_keys && chmod 700 $h/.ssh && chmod 600 $h/.ssh/authorized_keys; done
for u in app pw bob carol lax lax2 nosh locked expired sftp; do chown -R $u /home/$u; done
cat /w/rsa.pub >> /home/app/.ssh/authorized_keys
chmod 777 /home/lax
chmod 666 /home/lax2/.ssh/authorized_keys
(usermod -s /bin/nonexistent nosh || sed -i "s#^nosh:\(.*\):/bin/sh#nosh:\1:/bin/nonexistent#" /etc/passwd) 2>/dev/null
passwd -l locked >/dev/null 2>&1 || true
chage -E 0 expired
mkdir -p /srv/sftp && chown sftp /srv/sftp
ssh-keygen -A >/dev/null
mkdir -p /run/sshd /var/empty
cp /w/sshd_config /etc/ssh/sshd_config.test
'
mk() {
  img=$1; base=$2; pkgs=$3; extra=$4
  mkdir -p "$W/b-$img" && cp "$W"/good.pub "$W"/rsa.pub "$W"/sshd_config "$W/b-$img/"
  printf '%s\n%s\n' "$setup" "${extra:-true}" > "$W/b-$img/setup.sh"
  printf 'FROM %s\nRUN %s\nCOPY . /w\nRUN sh -e /w/setup.sh\n' "$base" "$pkgs" > "$W/b-$img/Dockerfile"
  docker build -q -t $P-$img "$W/b-$img" >/dev/null
}
DEB='apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-server rsyslog passwd >/dev/null'
# 컨테이너에서는 loginuid 를 쓸 수 없어 세션이 끊기므로 optional 로 (실제 서버에서는 required 여도 됨)
PAMFIX='sed -i "s/^session\s*required\s*pam_loginuid.so/session optional pam_loginuid.so/" /etc/pam.d/sshd; sed -i "1i UsePAM yes" /etc/ssh/sshd_config.test'
mk trixie debian:trixie-slim "$DEB" "$PAMFIX; printf 'module(load=\"imuxsock\")\nauth,authpriv.* /var/log/auth.log\n' > /etc/rsyslog.conf"
mk u2404 ubuntu:24.04 "$DEB" "$PAMFIX; printf 'module(load=\"imuxsock\")\nauth,authpriv.* /var/log/auth.log\n' > /etc/rsyslog.conf"
mk rocky9 rockylinux:9 'dnf install -y -q openssh-server rsyslog shadow-utils passwd >/dev/null' "$PAMFIX; printf 'module(load=\"imuxsock\")\n\$ActionFileDefaultTemplate RSYSLOG_TraditionalFileFormat\nauth,authpriv.* /var/log/secure\n' > /etc/rsyslog.conf"
mk alpine alpine:3.22 'apk add --no-cache openssh-server shadow >/dev/null' 'true'
printf 'FROM alpine:3.22\nRUN apk add --no-cache openssh-client openssh-sftp-server sshpass netcat-openbsd curl >/dev/null\n' | docker build -q -t $P-cli - >/dev/null

LOG=
start() {
  img=$1
  docker rm -f $P-srv >/dev/null 2>&1 || true
  docker run -d --name $P-srv --hostname srv01 --network $NET --ip 203.0.113.2 --network-alias ssh.example.test $P-$img sleep infinity >/dev/null
  case $img in
    alpine) LOG=/var/log/messages; docker exec $P-srv syslogd -O $LOG ;;
    rocky9) LOG=/var/log/secure; docker exec $P-srv rsyslogd ;;
    *) LOG=/var/log/auth.log; docker exec $P-srv rsyslogd ;;
  esac
  sleep 1
  docker exec $P-srv /usr/sbin/sshd -f /etc/ssh/sshd_config.test
  sleep 1
  docker exec $P-srv sh -c ": > $LOG"
}
# cli 주소끝자리 "셸" : 그 주소의 클라이언트에서 셸을 실행
N=10
cli() { ip=$1; shift; docker run --rm --network $NET --ip 203.0.113.$ip -v "$W":/k:ro $P-cli sh -c '
  mkdir -p ~/.ssh && cp /k/good /k/other* /k/rsa ~/.ssh/ && chmod 600 ~/.ssh/*
  printf "Host *\n  StrictHostKeyChecking no\n  UserKnownHostsFile /dev/null\n  IdentitiesOnly yes\n  ConnectTimeout 5\n  LogLevel ERROR\n" > ~/.ssh/config
  '"$*" >/dev/null 2>&1 || true; }
# case 이름 "셸" [주소끝자리]: 로그를 비우고 실행한 뒤 남은 서버 로그를 저장
case_() {
  name=$1; sh_=$2; N=$((N + 1)); ip=${3:-$N}
  cli "$ip" "$sh_"
  sleep 2
  docker exec $P-srv sh -c "cat $LOG; : > $LOG" > "$OUT/$img-$name.txt"
  cat "$OUT/$img-$name.txt" >> "$OUT/$img-all.txt"
  echo "  $img-$name $(wc -l < "$OUT/$img-$name.txt")"
}
K='ssh -i ~/.ssh/good -o BatchMode=yes'
PW='sshpass -p'
PO='-o PreferredAuthentications=password -o PubkeyAuthentication=no'

for img in trixie u2404 rocky9 alpine; do
  echo "$img"
  N=10
  start $img
  : > "$OUT/$img-all.txt"
  case_ ok-key "$K app@ssh.example.test true"
  case_ ok-pw "$PW pw-secret-1 ssh $PO pw@ssh.example.test true"
  case_ bad-pw "$PW wrong ssh $PO -o NumberOfPasswordPrompts=1 pw@ssh.example.test true"
  # 맞지 않는 키 4개 (MaxAuthTries 3)
  case_ max-tries "ssh -i ~/.ssh/other -i ~/.ssh/other2 -i ~/.ssh/other3 -i ~/.ssh/other4 -o BatchMode=yes app@ssh.example.test true"
  case_ invalid-user "$PW wrong ssh $PO -o NumberOfPasswordPrompts=1 admin@ssh.example.test true"
  case_ unknown-key "ssh -i ~/.ssh/other -o BatchMode=yes app@ssh.example.test true"
  case_ unknown-key-verbose "ssh -p 2223 -i ~/.ssh/other -o BatchMode=yes app@ssh.example.test true"
  case_ deny-users "$K bob@ssh.example.test true"
  case_ deny-groups "$K carol@ssh.example.test true"
  case_ allow-users "$K -p 2222 pw@ssh.example.test true"
  case_ root "$K root@ssh.example.test true"
  case_ bad-home "$K lax@ssh.example.test true"
  case_ bad-akeys "$K lax2@ssh.example.test true"
  case_ no-shell "$K nosh@ssh.example.test true"
  case_ locked "$K locked@ssh.example.test true"
  case_ expired "$K expired@ssh.example.test true"
  case_ chroot "echo ls | sftp -b - -i ~/.ssh/good sftp@ssh.example.test"
  case_ kex "$K -o KexAlgorithms=diffie-hellman-group14-sha256 app@ssh.example.test true"
  case_ hostkey-alg "$K -o HostKeyAlgorithms=rsa-sha2-512 app@ssh.example.test true"
  case_ cipher "$K -c aes128-cbc app@ssh.example.test true"
  case_ rsa-sha1 "ssh -p 2223 -i ~/.ssh/rsa -o BatchMode=yes -o PubkeyAcceptedAlgorithms=ssh-rsa app@ssh.example.test true"
  case_ fwd-denied "$K -N -L 18080:web.example.test:80 pw@ssh.example.test & sleep 2; nc -z -w 2 127.0.0.1 18080; sleep 1; kill %1"
  case_ permitopen "$K -N -L 18080:db.example.test:5432 app@ssh.example.test & sleep 2; nc -z -w 2 127.0.0.1 18080; sleep 1; kill %1"
  case_ scanner "printf \"GET / HTTP/1.0\r\n\r\n\" | nc -w 2 ssh.example.test 22; nc -z -w 2 ssh.example.test 22"
  # 같은 주소에서 빠르게 반복 실패 (10.0 은 PerSourcePenalties 로 끊음)
  case_ penalty "for i in 1 2 3 4 5 6 7 8; do ssh -i ~/.ssh/other -o BatchMode=yes app@ssh.example.test true; done"
  case_ maxstartups "for i in 1 2 3 4 5 6; do (sleep 4 | nc ssh.example.test 22 &) ; done; sleep 5"
  # 무차별 대입: 세 주소에서 여러 계정·비밀번호. 10.0 은 같은 주소의 반복 실패를 PerSourcePenalties 로 끊음
  N=$((N + 1)); b=$N
  for ip in $b $((b + 1)) $((b + 2)); do
    cli $ip "for u in admin test oracle root pw ubuntu; do $PW wrong ssh $PO -o NumberOfPasswordPrompts=2 \$u@ssh.example.test true; done"
  done
  N=$((N + 2))
  case_ brute-done "true" 99
  # 시작 실패: systemd 는 sshd 의 stderr 도 journal 에 sshd 로 남긴다 (여기서는 logger -t sshd 로 같은 모양을 만듦)
  #   같은 설정으로 하나 더 (포트 사용 중), 호스트 키 없음, 설정 오타
  docker exec $P-srv sh -c '
    err() { tr -d "\r" | logger -p auth.err -t sshd; }
    /usr/sbin/sshd -f /etc/ssh/sshd_config.test 2>&1 | err
    printf "Port 2299\nHostKey /etc/ssh/nonexistent_key\n" > /tmp/nokey.conf; /usr/sbin/sshd -f /tmp/nokey.conf 2>&1 | err
    printf "Port 2299\nPermitRootLogin no\nPasswordAuthentification no\n" > /tmp/typo.conf; /usr/sbin/sshd -f /tmp/typo.conf 2>&1 | err
    true' >/dev/null 2>&1 || true
  sleep 2
  docker exec $P-srv sh -c "cat $LOG; : > $LOG" > "$OUT/$img-start-fail.txt"
  cat "$OUT/$img-start-fail.txt" >> "$OUT/$img-all.txt"
  docker exec $P-srv /usr/sbin/sshd -V 2>&1 | head -1 | sed "s/^/$img: /" >> "$OUT/versions.txt"
done
ls "$OUT" | wc -l
