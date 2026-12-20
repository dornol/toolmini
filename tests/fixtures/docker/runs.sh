# docker.ts 변환 시험용 docker run 명령 (이미지는 모두 busybox: 옵션 변환만 본다. 만들기만 하고 실행하지 않음)
docker network create tmx-back
docker volume create tmx-data

docker run -d --name tmx-db --network tmx-back --network-alias database \
  -e POSTGRES_USER=app -e 'POSTGRES_PASSWORD=pa$$word' -e EMPTY= \
  -v tmx-data:/var/lib/data -v /tmp:/host-tmp:ro \
  --health-cmd 'pg_isready -U app' --health-interval 5s --health-timeout 3s --health-retries 4 --health-start-period 10s \
  --restart unless-stopped busybox:1.37 sleep 1d

docker run -d --name tmx-api --network tmx-back -p 8080:8080 -p 127.0.0.1:9090:9090/tcp -p 5353:53/udp \
  -e SPRING_PROFILES_ACTIVE=prod \
  -m 512m --memory-reservation 256m --cpus 1.5 --pids-limit 100 --shm-size 64m \
  --mount type=bind,source=/tmp,target=/app/logs \
  --mount type=tmpfs,target=/cache,tmpfs-size=10m \
  --tmpfs /run:rw,size=1m \
  --user 1000:1000 --workdir /app --hostname api-host \
  --label com.example.team=backend --label tier=api \
  --cap-add NET_ADMIN --cap-drop ALL --security-opt no-new-privileges:true \
  --add-host host.docker.internal:host-gateway --dns 1.1.1.1 --dns-search example.test \
  --ulimit nofile=1024:2048 --sysctl net.core.somaxconn=1024 \
  --log-driver json-file --log-opt max-size=10m --log-opt max-file=3 \
  --stop-signal SIGINT --stop-timeout 20 --init --read-only \
  --restart on-failure:3 --entrypoint /bin/sh busybox:1.37 -c 'echo "hi $HOME" && sleep 1d'

docker run -d --name tmx-worker --network tmx-back --env-file worker.env --expose 7000 \
  --oom-score-adj 100 --group-add 10 --privileged=false --ipc shareable \
  busybox:1.37 sleep 1d
