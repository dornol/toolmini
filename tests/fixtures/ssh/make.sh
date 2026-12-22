#!/bin/sh
# SSH 연결 분석기(sshlog.ts) 시험 자료: 실제 OpenSSH 클라이언트·서버를 Docker 로 띄워 상황별 ssh -v/-vvv 출력을 남긴다.
# 호스트 이름·계정·키는 모두 시험용 (*.example.test, app, 이 스크립트가 만든 키). 다시 만들면 지문·난수가 바뀐다.
# 클라이언트: OpenSSH 8.2(ubuntu 20.04)·9.6(ubuntu 24.04)·alpine 3.22, 그리고 이 컴퓨터의 ssh(macOS 면 mac-*.txt)
# 사용: sh tests/fixtures/ssh/make.sh   (몇 분 걸림)
set -e
cd "$(dirname "$0")"
OUT=$(pwd)
P=toolmini-sshfx
NET=$P-net
W=$(mktemp -d)
cleanup() { docker rm -f $P-srv $P-srv-rsa $P-srv-max $P-srv-pen $P-srv-close >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; rm -rf "$W" 2>/dev/null || :; }
trap cleanup EXIT
cleanup; W=$(mktemp -d)
docker network create $NET >/dev/null

# 키: 등록된 키(good), 등록 안 된 키(other1~3), 등록된 RSA 키(rsa)
mkdir -p "$W/keys"
ssh-keygen -q -t ed25519 -N '' -C app@laptop -f "$W/keys/good"
ssh-keygen -q -t rsa -b 2048 -N '' -C app@laptop-rsa -f "$W/keys/rsa"
for i in 1 2 3; do ssh-keygen -q -t ed25519 -N '' -C other$i -f "$W/keys/other$i"; done
ssh-keygen -q -t ed25519 -N '' -C fake -f "$W/fake"
cat "$W/keys/good.pub" "$W/keys/rsa.pub" > "$W/authorized_keys"

# 서버: alpine + openssh, 계정 app
cat > "$W/Dockerfile" <<'D'
FROM alpine:3.22
RUN apk add --no-cache openssh-server && ssh-keygen -A && adduser -D app && echo 'app:secret-pass' | chpasswd \
 && mkdir -p /home/app/.ssh && chmod 700 /home/app/.ssh
COPY authorized_keys /home/app/.ssh/authorized_keys
RUN chown -R app:app /home/app/.ssh && chmod 600 /home/app/.ssh/authorized_keys
D
docker build -q -t $P-sshd "$W" >/dev/null
srv() { # 컨테이너 별칭 [docker 옵션 --] sshd 옵션...
  n=$1; a=$2; shift 2
  docker run -d --name $n --network $NET --network-alias $a $DOPT $P-sshd /usr/sbin/sshd -D -e "$@" >/dev/null
}
# OpenSSH 9.8+ sshd 는 인증 실패가 쌓인 주소를 잠시 막는다(PerSourcePenalties). 시나리오가 서로 섞이지 않게 끄고, guarded 서버만 켜 둔다
DOPT="-p 127.0.0.1:22022:22" srv $P-srv ssh.example.test -o PasswordAuthentication=yes -o PerSourcePenalties=no -o AllowTcpForwarding=yes
DOPT= srv $P-srv-rsa legacy.example.test -o HostKey=/etc/ssh/ssh_host_rsa_key -o PubkeyAcceptedAlgorithms=ssh-rsa -o HostKeyAlgorithms=ssh-rsa,rsa-sha2-256,rsa-sha2-512 -o PerSourcePenalties=no
DOPT= srv $P-srv-max strict.example.test -o MaxAuthTries=2 -o PasswordAuthentication=no -o PerSourcePenalties=no
DOPT= srv $P-srv-pen guarded.example.test
# 접속은 받고 SSH 배너 없이 바로 끊는 포트 (fail2ban·TCP wrapper·다른 서비스 흉내)
docker run -d --name $P-srv-close --network $NET --network-alias closed.example.test alpine:3.22 sh -c 'while true; do nc -l -p 22 </dev/null; done' >/dev/null

mkcli() { printf 'FROM %s\nRUN %s\n' "$2" "$3" | docker build -q -t $P-cli-$1 - >/dev/null; }
mkcli alpine alpine:3.22 'apk add --no-cache openssh-client'
mkcli u2404 ubuntu:24.04 'apt-get update -qq && apt-get install -y -qq openssh-client >/dev/null'
mkcli u2004 ubuntu:20.04 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-client >/dev/null'
sleep 1

# known_hosts: ok = 세 서버 등록, bad = ssh.example.test 를 다른 키로 등록
docker run --rm --network $NET $P-cli-alpine ssh-keyscan ssh.example.test legacy.example.test strict.example.test guarded.example.test > "$W/kh_ok" 2>/dev/null
echo "ssh.example.test $(cut -d' ' -f1,2 "$W/fake.pub")" > "$W/kh_bad"
: > "$W/kh_none"

# run 클라이언트 파일 known_hosts(ok|bad|none) ssh인자...
# 키는 /root/.ssh/{good,rsa,other1..3}. 파일 첫 줄에 실행한 명령을 프롬프트처럼 남긴다
run() {
  cli=$1; f=$2; kh=$3; shift 3
  perm=600; case $f in *badperm*) perm=644 ;; esac
  printf '$ ssh %s\n' "$*" > "$OUT/$f.txt"
  docker run --rm --network $NET -v "$W/keys":/k:ro -v "$W/kh_$kh":/kh:ro $P-cli-$cli sh -c '
    mkdir -p /root/.ssh && cp /k/* /root/.ssh/ && chmod 600 /root/.ssh/good /root/.ssh/rsa /root/.ssh/other? && chmod '$perm' /root/.ssh/good
    cp /kh /root/.ssh/known_hosts; exec ssh -o BatchMode=yes "$@"' sh "$@" >> "$OUT/$f.txt" 2>&1 || true
  echo "  $f"
}
K="-i /root/.ssh/good -o IdentitiesOnly=yes"
for c in u2404 u2004 alpine; do
  echo "$c"
  run $c $c-ok ok -vvv $K app@ssh.example.test true
  run $c $c-ok-v1 ok -v $K app@ssh.example.test true
  run $c $c-new-host none -vvv $K -o StrictHostKeyChecking=accept-new app@ssh.example.test true
  run $c $c-denied ok -vvv -i /root/.ssh/other1 -o IdentitiesOnly=yes app@ssh.example.test true
  run $c $c-denied-quiet ok -i /root/.ssh/other1 -o IdentitiesOnly=yes app@ssh.example.test true
  run $c $c-timeout ok -vvv -o ConnectTimeout=3 app@10.255.255.1
  run $c $c-refused ok -vvv -p 2222 app@ssh.example.test
  run $c $c-dns ok -vvv app@nosuch.example.invalid
  run $c $c-hostkey-changed bad -vvv $K app@ssh.example.test true
  run $c $c-hostkey-unknown none -vvv $K -o StrictHostKeyChecking=yes app@ssh.example.test true
  run $c $c-closed ok -vvv app@closed.example.test
  run $c $c-kex-mismatch ok -vvv -o KexAlgorithms=diffie-hellman-group1-sha1 app@ssh.example.test
  run $c $c-hostkey-type ok -vvv -o HostKeyAlgorithms=ssh-ed25519 app@legacy.example.test
  run $c $c-rsa-sha1 ok -vvv -i /root/.ssh/rsa -o IdentitiesOnly=yes app@legacy.example.test true
  run $c $c-too-many ok -vvv -i /root/.ssh/other1 -i /root/.ssh/other2 -i /root/.ssh/other3 -i /root/.ssh/good -o IdentitiesOnly=yes app@strict.example.test true
  run $c $c-badperm ok -vvv $K app@ssh.example.test true
  # -J 는 -i 를 점프 호스트에 넘기지 않아 기본 키로 시도하다 실패한다 (흔한 실수). 넘기면 성공.
  # strict 서버는 TCP 포워딩이 꺼져 있어(alpine 기본값) 점프 호스트로 쓰면 administratively prohibited
  run $c $c-jump ok -vvv $K -J app@ssh.example.test app@strict.example.test true
  run $c $c-jump-ok ok -vvv $K -o "ProxyCommand=ssh -vvv -i /root/.ssh/good -o IdentitiesOnly=yes -o BatchMode=yes -W %h:%p app@ssh.example.test" app@strict.example.test true
  run $c $c-jump-fwd-denied ok -vvv $K -o "ProxyCommand=ssh -vvv -i /root/.ssh/good -o IdentitiesOnly=yes -o BatchMode=yes -W %h:%p app@strict.example.test" app@ssh.example.test true
done

# 실패를 여러 번 한 뒤 맞는 키로 접속: 서버가 주소를 막아 배너 전에 끊김
echo penalty
for i in 1 2 3 4 5; do docker run --rm --network $NET -v "$W/keys":/k:ro $P-cli-alpine ssh -o BatchMode=yes -o StrictHostKeyChecking=no -i /k/other1 -o IdentitiesOnly=yes app@guarded.example.test true >/dev/null 2>&1 || true; done
run u2404 u2404-penalty ok -vvv $K app@guarded.example.test true

# 이 컴퓨터의 ssh (macOS 등): 설정 파일 없이(-F /dev/null), 홈 경로·사용자 이름은 지운다
if command -v ssh >/dev/null; then
  pre=$(uname -s | tr A-Z a-z | sed 's/darwin/mac/')
  chmod 600 "$W/keys/good"
  cp "$W/kh_ok" "$W/kh_local"; sed -i.bak 's/^ssh\.example\.test/[localhost]:22022/' "$W/kh_local"
  L="-F /dev/null -o BatchMode=yes -o UserKnownHostsFile=$W/kh_local -o GlobalKnownHostsFile=/dev/null"
  host() { printf '$ ssh %s\n' "$2" > "$OUT/$1.txt"; ssh $L $3 >> "$OUT/$1.txt" 2>&1 || true; echo "  $1"; }
  echo "$pre"
  host $pre-ok "-vvv -p 22022 -i ~/.ssh/id_ed25519 -o IdentitiesOnly=yes app@localhost true" "-vvv -p 22022 -i $W/keys/good -o IdentitiesOnly=yes app@localhost true"
  host $pre-denied "-vvv -p 22022 -i ~/.ssh/id_other -o IdentitiesOnly=yes app@localhost true" "-vvv -p 22022 -i $W/keys/other1 -o IdentitiesOnly=yes app@localhost true"
  host $pre-refused "-vvv -p 1 app@localhost" "-vvv -p 1 app@localhost"
  host $pre-timeout "-vvv -o ConnectTimeout=3 app@10.255.255.1" "-vvv -o ConnectTimeout=3 app@10.255.255.1"
  host $pre-dns "-vvv app@nosuch.example.invalid" "-vvv app@nosuch.example.invalid"
  # 작업 폴더·홈·사용자 이름 지우기
  for f in "$OUT"/$pre-*.txt; do
    sed -i.bak -e "s#$W/keys/good#/Users/app/.ssh/id_ed25519#g" -e "s#$W/keys/other1#/Users/app/.ssh/id_other#g" -e "s#$W/kh_local#/Users/app/.ssh/known_hosts#g" -e "s#$W#/tmp/w#g" -e "s#$HOME#/Users/app#g" -e "s#$(id -un)#app#g" "$f"; rm -f "$f.bak"
  done
fi
