#!/bin/sh
# docker system df 읽기(dockerdf.ts) 시험 자료: 빈 Docker(docker:29-dind) 안에 가상 이미지·컨테이너·볼륨·빌드 캐시를 만들고
#   df.txt · df-v.txt · df.json(--format json)            처음 상태
#   steps/<n>-<명령>.sum.txt / .before.txt / .out.txt     정리 명령마다 바로 앞의 df·df -v 와 그 명령의 출력(Total reclaimed space)
# 이 컴퓨터의 Docker 는 건드리지 않는다 (이미지·볼륨 이름이 남지 않도록). 판정은 check.mjs 의 checkDfDir. 인터넷 필요(busybox·docker:dind)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HERE}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
C=toolmini-dind-df
trap 'docker rm -f $C >/dev/null 2>&1 || :' EXIT
docker rm -f $C >/dev/null 2>&1 || :
docker run -d --privileged --name $C -e DOCKER_TLS_CERTDIR= docker:29-dind >/dev/null
d() { docker exec $C docker "$@"; }
until d info >/dev/null 2>&1; do sleep 1; done
docker exec -i $C sh -e <<'X'
docker pull -q busybox:1.37 >/dev/null
mkdir -p /b && cd /b
# app:1 · app:2 (busybox 위에 20MB·30MB), app:2 를 다시 빌드하면 예전 것은 <none> (dangling)
printf 'FROM busybox:1.37\nRUN head -c 20000000 /dev/urandom > /a\n' > Dockerfile.1
printf 'FROM busybox:1.37\nARG V=1\nRUN echo $V > /v && head -c 30000000 /dev/urandom > /b\n' > Dockerfile.2
printf 'FROM busybox:1.37\nRUN head -c 15000000 /dev/urandom > /tool\n' > Dockerfile.3
docker build -q -t app:1 -f Dockerfile.1 . >/dev/null
docker build -q -t app:2 --build-arg V=1 -f Dockerfile.2 . >/dev/null
docker build -q -t app:2 --build-arg V=2 -f Dockerfile.2 . >/dev/null
docker build -q -t tool:1 -f Dockerfile.3 . >/dev/null
# 태그 없이 빌드한 것 (dangling, 7MB)
printf 'FROM busybox:1.37\nRUN head -c 7000000 /dev/urandom > /tmp/x\n' > Dockerfile.4
docker build -q -f Dockerfile.4 . >/dev/null
# 컨테이너: app:1 실행 중(이름 붙은 볼륨 db-data 사용), app:2 멈춤(쓰기 층 10MB), tool:1 멈춤
docker volume create db-data >/dev/null
docker run -d --name web -v db-data:/data app:1 sh -c 'head -c 8000000 /dev/urandom > /data/x; sleep 1d' >/dev/null
docker run --name job app:2 sh -c 'head -c 10000000 /dev/urandom > /scratch' >/dev/null
docker run --name once tool:1 true >/dev/null
# 볼륨: 쓰지 않는 이름 붙은 볼륨(old-cache 12MB), 컨테이너를 지우고 남은 익명 볼륨(6MB)
docker run --rm -v old-cache:/c busybox:1.37 sh -c 'head -c 12000000 /dev/urandom > /c/x'
docker run --name anon -v /data busybox:1.37 sh -c 'head -c 6000000 /dev/urandom > /data/x'
docker rm anon >/dev/null
sleep 2
X
d system df > "$OUT/df.txt"
d system df -v > "$OUT/df-v.txt"
d system df --format json > "$OUT/df.json"
d version --format '{{.Server.Version}}' > "$OUT/version.txt"
rm -rf "$OUT/steps" && mkdir -p "$OUT/steps"
n=1
for cmd in "container prune -f" "image prune -f" "volume prune -f" "volume prune -a -f" "builder prune -f" "image prune -a -f" "builder prune -f"; do
	f=$(echo "$cmd" | sed 's/ -f$//; s/ /-/g')
	d system df > "$OUT/steps/$n-$f.sum.txt"
	d system df -v > "$OUT/steps/$n-$f.before.txt"
	d $cmd > "$OUT/steps/$n-$f.out.txt" 2>&1
	n=$((n + 1))
done
d system df > "$OUT/steps/$n-after.sum.txt"
d system df -v > "$OUT/steps/$n-after.txt"
