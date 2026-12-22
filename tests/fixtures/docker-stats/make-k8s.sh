#!/bin/sh
# kubectl top pods 읽기(dockerstats.ts) 시험 자료: Docker 안의 k3s(metrics-server 켬)에 한도를 여러 가지로 건 busybox 파드를 띄우고 출력을 남긴다 → 이 폴더(또는 첫 인자)에
#   k8s-top.txt              kubectl top pods -n shop
#   k8s-top-containers.txt   kubectl top pods -n shop --containers
#   k8s-top-all.txt          kubectl top pods -A (NAMESPACE 열)
#   k8s-limits.txt           화면이 안내하는 jsonpath 명령 (파드마다 컨테이너=한도)
# 판정은 check.mjs 의 checkK8sDir. metrics-server 가 값을 모으기까지 1~2분 걸린다
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HERE}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
C=toolmini-k3s-top
IMG=busybox:1.37
trap 'docker rm -f $C >/dev/null 2>&1 || :' EXIT
docker rm -f $C >/dev/null 2>&1 || :
docker pull -q $IMG >/dev/null
docker run -d --name $C --privileged --hostname node-1 rancher/k3s:latest server --disable=traefik --node-name node-1 >/dev/null
k() { docker exec $C kubectl "$@"; }
until k get nodes 2>/dev/null | grep -q ' Ready'; do sleep 2; done
docker save --platform linux/$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/') $IMG | docker exec -i $C ctr images import - >/dev/null
k create namespace shop >/dev/null
until k -n shop get serviceaccount default >/dev/null 2>&1; do sleep 1; done
docker exec -i $C kubectl apply -f - >/dev/null <<'YAML'
# 컨테이너 둘: app(64Mi, /dev/shm 에 50MB → 위험) + sidecar(32Mi)
apiVersion: apps/v1
kind: Deployment
metadata: { name: api, namespace: shop }
spec:
  replicas: 1
  selector: { matchLabels: { app: api } }
  template:
    metadata: { labels: { app: api } }
    spec:
      containers:
      - name: app
        image: busybox:1.37
        imagePullPolicy: IfNotPresent
        command: ["sh", "-c", "head -c 50000000 /dev/zero > /dev/shm/x; sleep 1d"]
        resources: { limits: { memory: 64Mi } }
      - name: sidecar
        image: busybox:1.37
        imagePullPolicy: IfNotPresent
        command: ["sleep", "1d"]
        resources: { limits: { memory: 32Mi } }
---
# 한도 없음
apiVersion: apps/v1
kind: Deployment
metadata: { name: batch, namespace: shop }
spec:
  replicas: 1
  selector: { matchLabels: { app: batch } }
  template:
    metadata: { labels: { app: batch } }
    spec:
      containers:
      - name: batch
        image: busybox:1.37
        imagePullPolicy: IfNotPresent
        command: ["sleep", "1d"]
---
# 하나는 한도, 하나는 없음 → 파드 전체로는 한도 없음
apiVersion: apps/v1
kind: Deployment
metadata: { name: web, namespace: shop }
spec:
  replicas: 2
  selector: { matchLabels: { app: web } }
  template:
    metadata: { labels: { app: web } }
    spec:
      containers:
      - name: web
        image: busybox:1.37
        imagePullPolicy: IfNotPresent
        command: ["sleep", "1d"]
        resources: { limits: { memory: 100M } }
      - name: log
        image: busybox:1.37
        imagePullPolicy: IfNotPresent
        command: ["sleep", "1d"]
YAML
# Deployment 가 파드를 만들 때까지 (wait 은 아직 없는 파드를 기다리지 않는다)
until [ "$(k -n shop get pods --no-headers 2>/dev/null | wc -l)" -ge 4 ]; do sleep 2; done
k -n shop wait --for=condition=Ready pod --all --timeout=180s >/dev/null
# metrics-server 가 모든 파드의 값을 낼 때까지
i=0
until [ $i -ge 60 ]; do
	if k top pods -n shop --containers 2>/dev/null | grep -q sidecar && [ "$(k top pods -n shop 2>/dev/null | tail -n +2 | wc -l)" -ge 4 ]; then break; fi
	i=$((i + 1)); sleep 5
done
sleep 20
k top pods -n shop > "$OUT/k8s-top.txt"
k top pods -n shop --containers > "$OUT/k8s-top-containers.txt"
k top pods -A > "$OUT/k8s-top-all.txt"
k get pods -n shop -o jsonpath='{range .items[*]}{.metadata.name}{range .spec.containers[*]}{" "}{.name}={.resources.limits.memory}{end}{"\n"}{end}' > "$OUT/k8s-limits.txt"
k version 2>/dev/null | head -2 > "$OUT/k8s-version.txt"
