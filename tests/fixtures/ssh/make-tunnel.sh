#!/bin/sh
# SSH 연결 분석기(sshlog.ts)의 터널 시험 자료: -L·-R·-D 포워딩이 성공·실패할 때의 ssh -v/-vvv 출력을 실제 OpenSSH 로 남긴다.
# 터널은 ssh 가 떠 있는 동안 연결이 들어올 때 실패가 찍히므로, 백그라운드로 띄우고 curl 로 한 번 지나간 뒤 끝낸다.
# 클라이언트: OpenSSH 10.0(alpine 3.22)·9.6(ubuntu 24.04). 서버: alpine sshd (포워딩 켬·끔·PermitOpen 제한), 웹 서버 web.example.test:80
# 호스트 이름·계정·키는 모두 시험용. 결과: tests/fixtures/ssh/tunnel/<클라이언트>-<상황>.txt (첫 줄은 실행한 명령)
# 사용: sh tests/fixtures/ssh/make-tunnel.sh
set -e
cd "$(dirname "$0")"
OUT=$(pwd)/tunnel
P=toolmini-sshtun
NET=$P-net
W=$(mktemp -d)
cleanup() { docker rm -f $P-srv $P-nofwd $P-open $P-web >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; rm -rf "$W" 2>/dev/null || :; }
trap cleanup EXIT
cleanup; W=$(mktemp -d)
rm -rf "$OUT" && mkdir -p "$OUT"
docker network create $NET >/dev/null

ssh-keygen -q -t ed25519 -N '' -C app@laptop -f "$W/id"
cp "$W/id.pub" "$W/authorized_keys"
cat > "$W/Dockerfile" <<'D'
FROM alpine:3.22
RUN apk add --no-cache openssh-server && ssh-keygen -A && adduser -D app && passwd -u app >/dev/null 2>&1 || true
COPY authorized_keys /home/app/.ssh/authorized_keys
RUN chown -R app:app /home/app/.ssh && chmod 700 /home/app/.ssh && chmod 600 /home/app/.ssh/authorized_keys
D
docker build -q -t $P-sshd "$W" >/dev/null
srv() { n=$1; a=$2; shift 2; docker run -d --name $n --network $NET --network-alias $a $P-sshd /usr/sbin/sshd -D -e -o PerSourcePenalties=no "$@" >/dev/null; }
srv $P-srv ssh.example.test -o AllowTcpForwarding=yes
srv $P-nofwd nofwd.example.test                      # Alpine 기본: AllowTcpForwarding no
srv $P-open limited.example.test -o AllowTcpForwarding=yes -o PermitOpen=db.example.test:5432 -o PermitListen=9000
# 서버에서 127.0.0.1:18092 를 미리 잡아 둔다 (-R 포트 충돌용)
# 127.0.0.1 과 ::1 둘 다 잡아야 한다 (sshd 는 둘 중 하나라도 열리면 성공으로 알림)
docker exec -d $P-srv sh -c 'while true; do nc -l -s 127.0.0.1 -p 18092 </dev/null; done'
docker exec -d $P-srv sh -c 'while true; do nc -l -s ::1 -p 18092 </dev/null; done'
docker run -d --name $P-web --network $NET --network-alias web.example.test nginx:alpine >/dev/null

mkcli() { printf 'FROM %s\nRUN %s\n' "$2" "$3" | docker build -q -t $P-cli-$1 - >/dev/null; }
mkcli alpine alpine:3.22 'apk add --no-cache openssh-client curl python3 && adduser -D me'
mkcli u2404 ubuntu:24.04 'apt-get update -qq && apt-get install -y -qq openssh-client curl python3 >/dev/null && useradd -m me'
sleep 1

# run 클라이언트 이름 "ssh 인자" "그 뒤에 할 일(셸)" [사용자]
# ssh 를 뒤에서 띄우고(-N), 할 일을 한 뒤 끝낸다. -f 처럼 ssh 가 스스로 끝나는 경우는 할 일 없이 기다림
run() {
  cli=$1; f=$2; args=$3; after=$4; who=${5:-root}
  printf '$ ssh %s\n' "$args" > "$OUT/$cli-$f.txt"
  # 1024 미만 포트는 root 만 (Docker 기본값은 누구나 열 수 있게 0)
  docker run --rm --network $NET --sysctl net.ipv4.ip_unprivileged_port_start=1024 -v "$W":/w:ro $P-cli-$cli sh -c '
    for h in /root /home/me; do mkdir -p $h/.ssh && cp /w/id $h/.ssh/id_ed25519 && chmod 700 $h/.ssh && chmod 600 $h/.ssh/id_ed25519; printf "Host *\n  StrictHostKeyChecking no\n  UserKnownHostsFile /dev/null\n  BatchMode yes\n" > $h/.ssh/config; done
    chown -R me /home/me/.ssh
    (cd /tmp && echo from-laptop > index.html && python3 -m http.server 3000 --bind 127.0.0.1 >/dev/null 2>&1 &)
    (cd /tmp && python3 -m http.server 3002 --bind :: >/dev/null 2>&1 &)
    cat > /tmp/go.sh <<EOF
ssh $2 > /tmp/log 2>&1 &
pid=\$!
sleep 2
{ ${3:-:} ; } >/dev/null 2>&1
sleep 1
kill \$pid 2>/dev/null
wait \$pid 2>/dev/null
cat /tmp/log
EOF
    chmod 755 /tmp/go.sh
    if [ "$1" = me ]; then su me -c /tmp/go.sh; else /tmp/go.sh; fi' sh "$who" "$args" "$after" >> "$OUT/$cli-$f.txt" 2>&1 || true
  echo "  $cli-$f"
}
CURL='curl -s -m 3 -o /dev/null -w "%{http_code}\n" http://127.0.0.1:18080/ || true'
for c in alpine u2404; do
  echo "$c"
  # -L 성공 (연결 하나 지나감)
  run $c L-ok "-vvv -N -L 18080:web.example.test:80 app@ssh.example.test" "$CURL"
  # -L 목적지 포트가 닫힘: 서버가 목적지에 연결하지 못함
  run $c L-refused "-vvv -N -L 18080:web.example.test:81 app@ssh.example.test" "$CURL"
  # -L 목적지 이름을 서버가 풀지 못함
  run $c L-nxdomain "-vvv -N -L 18080:db.internal.invalid:5432 app@ssh.example.test" "$CURL"
  # -L 서버 포워딩 꺼짐 (Alpine 기본)
  run $c L-prohibited "-vvv -N -L 18080:web.example.test:80 app@nofwd.example.test" "$CURL"
  # -L PermitOpen 에 없는 목적지
  run $c L-permitopen "-vvv -N -L 18080:web.example.test:80 app@limited.example.test" "$CURL"
  # -L 내 PC 포트가 이미 사용 중 (python 이 3000 을 잡고 있음): 경고만, ExitOnForwardFailure 면 끝남
  run $c L-inuse "-vvv -N -L 3000:web.example.test:80 app@ssh.example.test" ""
  run $c L-inuse-exit "-vvv -N -o ExitOnForwardFailure=yes -L 3000:web.example.test:80 app@ssh.example.test" ""
  # 3002 는 :: 로 잡혀 127.0.0.1·::1 둘 다 실패 → 포워딩 실패 (ExitOnForwardFailure 면 끝남)
  run $c L-inuse-all "-vvv -N -L 3002:web.example.test:80 app@ssh.example.test" ""
  run $c L-inuse-all-exit "-vvv -N -o ExitOnForwardFailure=yes -L 3002:web.example.test:80 app@ssh.example.test" ""
  # -L 1024 미만 포트를 root 가 아닌 사용자가
  run $c L-privileged "-vvv -N -L 80:web.example.test:80 app@ssh.example.test" "" me
  # -R 성공: 서버에서 127.0.0.1:18090 으로 내 PC 의 3000 에 닿음
  run $c R-ok "-vvv -N -R 18090:localhost:3000 app@ssh.example.test" "ssh app@ssh.example.test wget -qO- http://127.0.0.1:18090/index.html"
  # -R 내 PC 쪽 목적지가 닫힘 (3001 에 아무것도 없음)
  run $c R-refused "-vvv -N -R 18091:localhost:3001 app@ssh.example.test" "ssh app@ssh.example.test 'wget -qO- http://127.0.0.1:18091/ || true'"
  # -R 서버 포트가 이미 사용 중 (서버에서 다른 프로그램이 잡고 있음): 경고만, ExitOnForwardFailure 면 끝남
  run $c R-inuse "-vvv -N -R 18092:localhost:3000 app@ssh.example.test" ""
  run $c R-inuse-exit "-vvv -N -o ExitOnForwardFailure=yes -R 18092:localhost:3000 app@ssh.example.test" ""
  run $c R-prohibited "-vvv -N -R 18093:localhost:3000 app@nofwd.example.test" ""
  run $c R-permitlisten "-vvv -N -o ExitOnForwardFailure=yes -R 18094:localhost:3000 app@limited.example.test" ""
  # -D 성공·실패
  run $c D-ok "-vvv -N -D 1080 app@ssh.example.test" "curl -s -m 3 -o /dev/null -w '%{http_code}\n' --socks5-hostname 127.0.0.1:1080 http://web.example.test/ || true"
  run $c D-prohibited "-vvv -N -D 1080 app@nofwd.example.test" "curl -s -m 3 -o /dev/null -w '%{http_code}\n' --socks5-hostname 127.0.0.1:1080 http://web.example.test/ || true"
  # -f 만 있고 -N 없음
  run $c f-no-N "-v -f -L 18080:web.example.test:80 app@ssh.example.test" ""
  # -v 하나로 본 -L 실패 (적은 정보)
  run $c L-refused-v1 "-v -N -L 18080:web.example.test:81 app@ssh.example.test" "$CURL"
done
ls "$OUT" | wc -l
