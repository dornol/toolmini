#!/bin/sh
# 구조 그림(topology.ts) 고정 자료: compose/*.yml 과 k8s/*.yaml 은 직접 쓴 시험용 설정이고,
# 이 스크립트는 그것을 실제로 돌려 정답표를 남긴다.
# - compose/*.config.txt: docker compose config 의 결과(오류 메시지 포함)
# - compose/port-conflict.up.txt, compose/localhost.logs.txt: 실제로 띄운 결과
# - k8s/*.txt: k3s 에 올린 뒤 get endpoints·describe ingress·describe hpa·get pods·events, bad-selector 의 apply 오류
# 필요: Docker (compose v2), rancher/k3s, nginx:alpine, redis:7-alpine
set -u
cd "$(dirname "$0")"
OUT=$PWD
W=$(mktemp -d)
# compose
for f in compose/*.yml; do
  b=${f%.yml}
  cp "$f" "$W/compose.yml"; : > "$W/db_password.txt"
  (cd "$W" && docker compose -p tm-topo config 2>&1 >/dev/null | sed "s|$W|.|g" | head -5) > "$b.config.txt"
  [ -s "$b.config.txt" ] || echo "(오류 없음)" > "$b.config.txt"
done
cp compose/port-conflict.yml "$W/compose.yml"
(cd "$W" && docker compose -p tm-topo up -d 2>&1 | grep -iE "error|allocated|Started|Running" | sed -E "s|$W|.|g; s/\(([0-9a-f]{64})\)/(…)/"; docker compose -p tm-topo down -v >/dev/null 2>&1) > compose/port-conflict.up.txt
cp compose/localhost.yml "$W/compose.yml"
(cd "$W" && docker compose -p tm-topo up --abort-on-container-exit --exit-code-from app 2>/dev/null | grep -E "app-1 +\| " | sed 's/^.*app-1 *| //'; docker compose -p tm-topo down -v >/dev/null 2>&1) > compose/localhost.logs.txt
rm -rf "$W"

# k8s
C=toolmini-k3s-topo
docker rm -f $C >/dev/null 2>&1 || true
docker run -d --name $C --privileged --hostname node-1 rancher/k3s:latest server --disable=traefik --node-name node-1 >/dev/null
k() { docker exec $C kubectl "$@"; }
until k get nodes 2>/dev/null | grep -q ' Ready'; do sleep 2; done
docker save --platform linux/$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/') nginx:alpine | docker exec -i $C ctr images import - >/dev/null
k create namespace shop >/dev/null
until k -n shop get serviceaccount default >/dev/null 2>&1; do sleep 1; done
docker exec -i $C kubectl apply -f - < k8s/shop.yaml >/dev/null
docker exec -i $C kubectl apply -f - < k8s/bad-selector.yaml > k8s/bad-selector.apply.txt 2>&1
echo "기다리는 중 (120초)"; sleep 120
{ echo '$ kubectl get endpoints -n shop'; k get endpoints -n shop 2>&1 | sed 's/  *[0-9]*[smh][0-9]*s*$//'; } > k8s/endpoints.txt
{ echo '$ kubectl describe ingress -n shop shop'; k describe ingress -n shop shop; } > k8s/describe-ingress.txt
{ echo '$ kubectl describe hpa -n shop web'; k describe hpa -n shop web; } > k8s/describe-hpa.txt
{ echo '$ kubectl get pods -n shop'; k get pods -n shop; } > k8s/pods.txt
{ echo '$ kubectl get events -n shop'; k get events -n shop; } > k8s/events.txt
docker rm -f $C >/dev/null
