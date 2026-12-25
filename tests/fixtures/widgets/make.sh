#!/bin/sh
# 큰 입력칸(BigText)·이모지 격자 키보드를 Chromium·Firefox·WebKit 에서 (page.mjs) → <출력 폴더>/widgets-<브라우저>.json
# 판정은 tests/unit/widgets.test.mjs (Docker 시험 widgets)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "${1:-$HERE}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
(cd "$ROOT" && npx vite build >/dev/null 2>&1)
cp "$HERE/page.mjs" "$T/"
# /jwt 헤더 점검: 자기 공개 키를 jwk 헤더에 넣고 그 키로 서명한 토큰 (tests/fixtures/jwtkeys/p256.pem 으로 만든 것)
cp "$HERE/self-jwk.txt" "$HERE/detached.txt" "$T/"
# /jwt 의 암호 걸린 개인 키 (OpenSSL 3 이 scrypt 로 암호화한 P-256 키, 비밀번호 test-pass-1)
cp "$HERE/../jwtkeys/p256-scrypt.pem" "$T/"
cp "$HERE/../jwtkeys/p256.crt" "$T/"
cp "$HERE/../jwtkeys/p256.pem" "$HERE/../jwtkeys/rsa.pem" "$T/"
cp "$HERE/../keystore/leaf.key" "$HERE/../keystore/leaf.csr" "$HERE/../keystore/int.crt" "$T/"
cp "$HERE/../jwtkeys/ed25519-default.pem" "$T/"
cp "$HERE/../sshenc/ed25519-chacha20-poly1305.key" "$HERE/../sshenc/ed25519-chacha20-poly1305.pub" "$HERE/../sshenc/rsa-aes256-ctr.pub" "$T/"
cp "$HERE/../ppk/default.ppk" "$HERE/../ppk/ed25519-v3-plain.ppk" "$T/"
# /x509 의 openssl -text 출력 읽기 (PEM 없이 -noout 으로 찍은 것, OpenSSL 1.1 의 「C = KR」 꼴)
cp "$HERE/../x509text/openssl11/ec-leaf.txt" "$T/x509text-ec-leaf.txt"
# /keystore 의 keytool 출력 읽기: JDK 21 한국어 -list -v, 첫 인증서에서 멈춘 JDK 25 한국어
cp "$HERE/../keytooltext/21-ko-j21-jks.v.txt" "$HERE/../keytooltext/25-ko-j25-jks.v.txt" "$T/"
# /docker JVM 메모리 탭의 -XshowSettings 붙여 넣기: 1 GiB·1 CPU 컨테이너의 JDK 17 출력 (Serial GC)
cp "$HERE/../showsettings/17-mem1g-cpu1.all.txt" "$T/showsettings-17-mem1g-cpu1.txt"
# /gclog jstat 붙여 넣기: JDK 21 Parallel 누수 부하의 -gcutil -t
cp "$HERE/../jstat/21-Parallel-leak.gcutil.txt" "$T/jstat-21-Parallel-leak.txt"
# /gclog GC.heap_info 붙여 넣기: JDK 21 Serial 누수 부하 (Old 약 90%)
cp "$HERE/../heapinfo/21-Serial-leak.txt" "$T/heapinfo-21-Serial-leak.txt"
# /server-tools 소켓 붙여 넣기: Rocky 9 ss -tanp
cp "$HERE/../sockets/rocky-9.ss-tanp.txt" "$T/sockets-rocky.txt"
cp "$HERE/../oomkill/java-xmx.dmesg-T.txt" "$T/oom-java.txt"
cp "$HERE/../systemctl/ubuntu-24.04.many.txt" "$T/svc-many.txt"
cp "$HERE/../dockerps/inspect.json" "$T/docker-inspect.json"
cp "$HERE/../lsof/rocky-9.lsof-nP.txt" "$T/lsof-rocky.txt"
cp "$HERE/../netstat/ubuntu-24.04.overflow.before.nstat.txt" "$T/tcp-before.txt"
cp "$HERE/../netstat/ubuntu-24.04.overflow.nstat.txt" "$T/tcp-after.txt"
cp "$HERE/../sysctl/alpine-3.20.bad.sysctl-keys.txt" "$T/sysctl-alpine.txt"
cp "$HERE/../cgroup/java.grep.txt" "$T/cgroup-java.txt"
cp "$HERE/../procstatus/threads.status.txt" "$T/procstatus-threads.txt"
cp "$HERE/../nginxerr/nginx-1.28-debian.error.txt" "$T/nginx-error.txt"
# /server-tools iostat 붙여 넣기: Ubuntu 24.04 -xz (w_await 105ms)
cp "$HERE/../iostat/ubuntu-24.04.xz.txt" "$T/iostat-ubuntu.txt"
# /server-tools top 붙여 넣기: busybox (좀비의 부모 PID)
cp "$HERE/../top/busybox.2.txt" "$T/top-busybox.txt"
# /server-tools vmstat 붙여 넣기: Rocky 9
cp "$HERE/../vmstat/rocky-9.txt" "$T/vmstat-rocky-9.txt"
# /vuln java -version 붙여 넣기: Temurin 8
cp "$HERE/../javaversion/temurin-8.version.txt" "$T/javaversion-temurin-8.txt"
# /gclog NMT 붙여 넣기: JDK 21 G1
cp "$HERE/../nmt/21-G1.summary.txt" "$T/nmt-21-G1.txt"
# /server-tools 메모리 탭: ubuntu 20.04 의 free -k (단위 글자 없음 → KiB 로 짐작)
cp "$HERE/../linuxmem/ubuntu-20.04.free-k.txt" "$T/free-ubuntu-20.04-k.txt"
# /server-tools 디스크 탭: debian 의 df -hT
cp "$HERE/../df/debian-bookworm.df-hT.txt" "$T/df-debian-hT.txt"
# /server-tools 한도 탭: dash 의 ulimit -a 와 -aH
cp "$HERE/../ulimit/dash.ulimit-a.txt" "$HERE/../ulimit/dash.ulimit-aH.txt" "$T/"
docker run --rm --ipc=host -v "$T":/w -v "$ROOT/build":/site:ro -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 >/dev/null 2>&1
  for b in chromium firefox webkit; do node page.mjs /site /out $b || echo "$b failed"; done
  chown '"$(id -u):$(id -g)"' /out/widgets-*.json 2>/dev/null || true'
