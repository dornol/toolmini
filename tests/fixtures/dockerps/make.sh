#!/bin/sh
# /docker 컨테이너 상태 탭의 정답: 종료 이유가 정해진 컨테이너 열네 개를 만들고 docker ps -a·docker inspect 를 찍는다
# (라벨 toolmini.fixture=dockerps 로 거른다: 이 컴퓨터의 다른 컨테이너는 섞이지 않는다)
#  ps.txt             : docker ps -a (기본 표)
#  ps-names.txt       : docker ps -a --format 'table {{.Names}}\t{{.Status}}'
#  ps-json.txt        : docker ps -a --format json (한 줄에 하나)
#  inspect.json       : docker inspect (열네 개 전부, 배열 하나)
#  inspect-oom.json   : docker inspect 하나만
#  answers.txt        : 정답 — 이름, 만든 방법대로의 State.Status·ExitCode·OOMKilled (docker inspect 로 다시 확인)
#  version.txt        : docker 판
# 사용: sh tests/fixtures/dockerps/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt *.json
L='--label toolmini.fixture=dockerps'
IMG=alpine:3.20
docker rm -f $(docker ps -aq --filter label=toolmini.fixture=dockerps) >/dev/null 2>&1 || true
docker pull -q $IMG >/dev/null
n() { name=$1; shift; docker run -d $L --name "tm-$name" "$@" >/dev/null 2>&1 || true; }
n running $IMG sleep 100000
n exit0 $IMG true
n exit1 $IMG sh -c 'echo "fatal: config missing" >&2; exit 1'
n cmd127 $IMG sh -c 'nosuch-command'
n perm126 $IMG sh -c '/etc/passwd'
n oom137 --memory=16m --memory-swap=16m $IMG sh -c 'tail /dev/zero'
n kill137 $IMG sleep 100000
n term143 $IMG sh -c 'trap "exit 143" TERM; while sleep 1; do :; done'
n stop137 $IMG sleep 100000
# PID 1 은 처리기 없는 시그널을 무시한다: 자식이 SEGV 로 죽고 셸이 그 139 를 넘긴다 (exit $? 가 없으면 셸이 exec 해 자식이 PID 1 이 됨)
n segv139 $IMG sh -c 'sh -c "kill -SEGV \$\$"; exit $?'
n restarting --restart=always $IMG sh -c 'exit 3'
n unhealthy --health-cmd=false --health-interval=1s --health-retries=1 --health-start-period=0s $IMG sleep 100000
n badentry $IMG /opt/app/missing-binary
docker create $L --name tm-created $IMG true >/dev/null
sleep 4
docker kill tm-kill137 >/dev/null
docker stop -t 10 tm-term143 >/dev/null
docker stop -t 1 tm-stop137 >/dev/null
sleep 3
F=label=toolmini.fixture=dockerps
docker ps -a --filter $F > ps.txt
docker ps -a --filter $F --format 'table {{.Names}}\t{{.Status}}' > ps-names.txt
docker ps -a --filter $F --format json > ps-json.txt
docker inspect $(docker ps -aq --filter $F) > inspect.json
docker inspect tm-oom137 > inspect-oom.json
for c in running exit0 exit1 cmd127 perm126 oom137 kill137 term143 stop137 segv139 restarting unhealthy badentry created; do
  docker inspect -f "tm-$c {{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}} {{.RestartCount}}{{if .State.Health}} {{.State.Health.Status}}{{end}}" "tm-$c"
done > answers.txt
docker version --format '{{.Server.Version}}' > version.txt
docker rm -f $(docker ps -aq --filter $F) >/dev/null
