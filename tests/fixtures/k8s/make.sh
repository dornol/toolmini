#!/usr/bin/env bash
# Kubernetes 파드 장애 고정 자료. Docker 안에 k3s 를 띄우고 상황별 파드를 만든 뒤
# kubectl get pods / describe pod / get events / logs --previous 출력을 상황마다 한 파일로 모은다 ($ 명령 줄 포함).
# 필요: Docker, rancher/k3s, alpine:3.22, nginx:alpine, python:3.13-alpine, eclipse-temurin:21-jre,
#       ../spring/app/build/libs/demo-0.0.1.jar (spring/make.sh 가 만든 시험용 Spring Boot 앱)
set -euo pipefail
cd "$(dirname "$0")"
C=toolmini-k3s
JAR=../spring/app/build/libs/demo-0.0.1.jar
[ -f "$JAR" ] || { echo "먼저 spring/make.sh 로 jar 를 만드세요"; exit 1; }

docker rm -f $C >/dev/null 2>&1 || true
docker run -d --name $C --privileged --hostname node-1 rancher/k3s:latest server \
  --disable=traefik,metrics-server --node-name node-1 >/dev/null
k() { docker exec $C kubectl "$@"; }
echo "k3s 기다리는 중"
until k get nodes 2>/dev/null | grep -q ' Ready'; do sleep 2; done

# 시험용 앱 이미지
W=$(mktemp -d); cp "$JAR" "$W/app.jar"
printf 'FROM eclipse-temurin:21-jre\nCOPY app.jar /app/app.jar\nWORKDIR /app\nENTRYPOINT ["java","-jar","/app/app.jar"]\n' > "$W/Dockerfile"
docker build -q -t registry.example.test/shop/api:1.4.2 "$W" >/dev/null
rm -rf "$W"
for img in alpine:3.22 nginx:alpine python:3.13-alpine registry.example.test/shop/api:1.4.2; do
  docker save --platform linux/$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/') "$img" | docker exec -i $C ctr images import - >/dev/null
done
k create namespace shop >/dev/null
until k -n shop get serviceaccount default >/dev/null 2>&1; do sleep 1; done

docker exec -i $C kubectl apply -f - >/dev/null <<'YAML'
apiVersion: v1
kind: ConfigMap
metadata: { name: api-config, namespace: shop }
data: { SPRING_PROFILES_ACTIVE: prod }
---
# 정상: nginx + readiness
apiVersion: apps/v1
kind: Deployment
metadata: { name: web, namespace: shop }
spec:
  replicas: 1
  selector: { matchLabels: { app: web } }
  template:
    metadata: { labels: { app: web } }
    spec:
      containers:
      - name: nginx
        image: nginx:alpine
        imagePullPolicy: IfNotPresent
        ports: [{ containerPort: 80 }]
        readinessProbe: { httpGet: { path: /, port: 80 }, periodSeconds: 5 }
        resources: { requests: { cpu: 50m, memory: 32Mi }, limits: { memory: 64Mi } }
---
# 시작하자마자 오류로 끝남 → CrashLoopBackOff
apiVersion: apps/v1
kind: Deployment
metadata: { name: worker, namespace: shop }
spec:
  replicas: 1
  selector: { matchLabels: { app: worker } }
  template:
    metadata: { labels: { app: worker } }
    spec:
      containers:
      - name: worker
        image: alpine:3.22
        imagePullPolicy: IfNotPresent
        command: ["sh", "-c", "echo 'starting worker'; echo 'ERROR: could not connect to redis at redis.shop.svc:6379: Connection refused' >&2; exit 1"]
---
# 메모리 한도 초과 → OOMKilled (137)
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
        image: python:3.13-alpine
        imagePullPolicy: IfNotPresent
        command: ["python", "-c", "import time; print('loading', flush=True); a = bytearray(300*1024*1024); time.sleep(3600)"]
        resources: { requests: { memory: 64Mi }, limits: { memory: 128Mi } }
---
# Spring Boot 가 컨테이너 메모리 한도보다 큰 힙으로 → OOMKilled
apiVersion: apps/v1
kind: Deployment
metadata: { name: api-oom, namespace: shop }
spec:
  replicas: 1
  selector: { matchLabels: { app: api-oom } }
  template:
    metadata: { labels: { app: api-oom } }
    spec:
      containers:
      - name: api
        image: registry.example.test/shop/api:1.4.2
        imagePullPolicy: IfNotPresent
        env: [{ name: JAVA_TOOL_OPTIONS, value: "-Xms512m -Xmx512m -XX:+AlwaysPreTouch" }]
        resources: { requests: { memory: 128Mi }, limits: { memory: 192Mi } }
---
# Spring Boot 가 빈 문제로 시작 실패 → CrashLoopBackOff, 로그에 APPLICATION FAILED TO START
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
      - name: api
        image: registry.example.test/shop/api:1.4.2
        imagePullPolicy: IfNotPresent
        args: ["--spring.profiles.active=missingbean"]
        ports: [{ containerPort: 8080 }]
        resources: { requests: { memory: 256Mi }, limits: { memory: 512Mi } }
---
# 없는 레지스트리 → ErrImagePull / ImagePullBackOff
apiVersion: v1
kind: Pod
metadata: { name: imgpull, namespace: shop, labels: { app: imgpull } }
spec:
  containers:
  - name: app
    image: registry.example.invalid/shop/api:9.9.9
---
# 태그 오타 (Docker Hub 에 없는 태그) → not found
apiVersion: v1
kind: Pod
metadata: { name: imgtag, namespace: shop, labels: { app: imgtag } }
spec:
  containers:
  - name: app
    image: nginx:1.99.99-nosuch
---
# CPU 요청이 노드보다 큼 → Pending (Insufficient cpu)
apiVersion: v1
kind: Pod
metadata: { name: bigcpu, namespace: shop, labels: { app: bigcpu } }
spec:
  containers:
  - name: app
    image: alpine:3.22
    imagePullPolicy: IfNotPresent
    command: ["sleep", "3600"]
    resources: { requests: { cpu: "64", memory: 64Mi } }
---
# 맞는 노드 없음 → Pending (node affinity/selector)
apiVersion: v1
kind: Pod
metadata: { name: selector, namespace: shop, labels: { app: selector } }
spec:
  nodeSelector: { disktype: ssd }
  containers:
  - name: app
    image: alpine:3.22
    imagePullPolicy: IfNotPresent
    command: ["sleep", "3600"]
---
# liveness 가 틀린 포트 → Unhealthy 후 재시작
apiVersion: v1
kind: Pod
metadata: { name: liveness, namespace: shop, labels: { app: liveness } }
spec:
  containers:
  - name: nginx
    image: nginx:alpine
    imagePullPolicy: IfNotPresent
    livenessProbe: { httpGet: { path: /actuator/health/liveness, port: 8080 }, initialDelaySeconds: 3, periodSeconds: 3, failureThreshold: 2 }
---
# readiness 가 404 → Running 인데 READY 0/1
apiVersion: v1
kind: Pod
metadata: { name: readiness, namespace: shop, labels: { app: readiness } }
spec:
  containers:
  - name: nginx
    image: nginx:alpine
    imagePullPolicy: IfNotPresent
    readinessProbe: { httpGet: { path: /actuator/health/readiness, port: 80 }, periodSeconds: 3 }
---
# 없는 ConfigMap 을 envFrom → CreateContainerConfigError
apiVersion: v1
kind: Pod
metadata: { name: nocm, namespace: shop, labels: { app: nocm } }
spec:
  containers:
  - name: app
    image: alpine:3.22
    imagePullPolicy: IfNotPresent
    command: ["sleep", "3600"]
    envFrom: [{ configMapRef: { name: api-config-prod } }]
---
# 없는 Secret 을 볼륨으로 → ContainerCreating (FailedMount)
apiVersion: v1
kind: Pod
metadata: { name: nosecret, namespace: shop, labels: { app: nosecret } }
spec:
  containers:
  - name: app
    image: alpine:3.22
    imagePullPolicy: IfNotPresent
    command: ["sleep", "3600"]
    volumeMounts: [{ name: tls, mountPath: /etc/tls, readOnly: true }]
  volumes: [{ name: tls, secret: { secretName: api-tls } }]
---
# 없는 StorageClass 의 PVC → Pending
apiVersion: v1
kind: PersistentVolumeClaim
metadata: { name: data, namespace: shop }
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: fast-ssd
  resources: { requests: { storage: 1Gi } }
---
apiVersion: v1
kind: Pod
metadata: { name: nopvc, namespace: shop, labels: { app: nopvc } }
spec:
  containers:
  - name: app
    image: alpine:3.22
    imagePullPolicy: IfNotPresent
    command: ["sleep", "3600"]
    volumeMounts: [{ name: data, mountPath: /data }]
  volumes: [{ name: data, persistentVolumeClaim: { claimName: data } }]
---
# 없는 실행 파일 → StartError / RunContainerError (exit 128)
apiVersion: v1
kind: Pod
metadata: { name: nocmd, namespace: shop, labels: { app: nocmd } }
spec:
  containers:
  - name: app
    image: alpine:3.22
    imagePullPolicy: IfNotPresent
    command: ["/app/start.sh"]
---
# 할 일을 마치고 정상 종료(0) 하는데 Deployment 라 계속 재시작 → CrashLoopBackOff (Completed)
apiVersion: apps/v1
kind: Deployment
metadata: { name: migrate, namespace: shop }
spec:
  replicas: 1
  selector: { matchLabels: { app: migrate } }
  template:
    metadata: { labels: { app: migrate } }
    spec:
      containers:
      - name: migrate
        image: alpine:3.22
        imagePullPolicy: IfNotPresent
        command: ["sh", "-c", "echo 'migration done'"]
---
# init 컨테이너가 DB 를 기다리다 실패 → Init:CrashLoopBackOff
apiVersion: v1
kind: Pod
metadata: { name: initfail, namespace: shop, labels: { app: initfail } }
spec:
  initContainers:
  - name: wait-db
    image: alpine:3.22
    imagePullPolicy: IfNotPresent
    command: ["sh", "-c", "nc -z -w 2 postgres.shop.svc 5432 || { echo 'postgres.shop.svc:5432 not reachable' >&2; exit 1; }"]
  containers:
  - name: app
    image: alpine:3.22
    imagePullPolicy: IfNotPresent
    command: ["sleep", "3600"]
YAML

echo "상황이 무르익기를 기다리는 중 (150초)"
sleep 150

pod() { k -n shop get pods -l app="$1" -o jsonpath='{.items[0].metadata.name}'; }
capture() { # 이름 app [logs]
  local name=$1 app=$2 logs=${3:-}
  local p; p=$(pod "$app")
  {
    echo "\$ kubectl get pods -n shop -o wide"
    k -n shop get pods -o wide -l app="$app"
    echo
    echo "\$ kubectl describe pod -n shop $p"
    k -n shop describe pod "$p"
    if [ -n "$logs" ]; then
      echo
      echo "\$ kubectl logs -n shop $p --previous --tail=80"
      k -n shop logs "$p" --previous --tail=80 2>&1 || true
    fi
  } > "$name.txt"
  echo "  $name.txt"
}
capture ok web
capture crashloop worker logs
capture oom-python batch logs
capture oom-java api-oom logs
capture spring-crash api logs
capture imagepull imgpull
capture imagetag imgtag
capture pending-cpu bigcpu
capture pending-selector selector
capture liveness liveness
capture readiness readiness
capture configmap nocm
capture secret nosecret
capture pvc nopvc
capture nocmd nocmd
capture completed migrate logs
capture initfail initfail
# 목록·이벤트만
{ echo "\$ kubectl get pods -n shop"; k -n shop get pods; } > get-pods.txt
{ echo "\$ kubectl get events -n shop --sort-by=.lastTimestamp"; k -n shop get events --sort-by=.lastTimestamp; } > events.txt
echo "  get-pods.txt events.txt"
docker rm -f $C >/dev/null
