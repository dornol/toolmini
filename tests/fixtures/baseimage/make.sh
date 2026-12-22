#!/bin/sh
# Dockerfile FROM 읽기(baseimage.ts) 시험 자료: 태그 모양이 여러 가지인 공식 이미지를 받아 안의 /etc/os-release 와 런타임 버전을 남긴다 → 이 폴더(또는 첫 인자)의 images.json
# 판정은 check.mjs 의 checkImages: 태그로 읽은 배포판·판과 제품 버전이 이미지 안의 실제 값과 맞아야 한다. 인터넷 필요, 이미지 합계 약 3 GB
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HERE}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
# 이미지|버전 명령
cat > "$T/list" <<'X'
eclipse-temurin:21-jre-alpine|java -version 2>&1
eclipse-temurin:21.0.5_11-jre-jammy|java -version 2>&1
eclipse-temurin:8u432-b06-jre-noble|java -version 2>&1
amazoncorretto:21-al2023-headless|java -version 2>&1
python:3.12-slim-bookworm|python --version 2>&1
python:3.11.10-alpine3.20|python --version 2>&1
node:20-bookworm-slim|node --version
node:18.20.4-alpine3.20|node --version
golang:1.23.2-alpine3.20|go version
nginx:1.27.2-alpine3.20|nginx -v 2>&1
httpd:2.4.62-bookworm|httpd -v
redis:7.2.5-bookworm|redis-server --version
postgres:16.4-alpine3.20|postgres --version
php:8.2.24-cli-bullseye|php --version
tomcat:9.0.96-jre17-temurin-jammy|/usr/local/tomcat/bin/version.sh 2>/dev/null | grep 'Server number'
debian:bookworm-slim|true
debian:11.11|true
ubuntu:focal|true
ubuntu:24.04|true
alpine:3.20|true
rockylinux:9.3-minimal|true
amazonlinux:2|true
X
echo '[' > "$T/out"
first=1
while IFS='|' read -r img cmd; do
	docker pull -q "$img" >/dev/null
	os=$(docker run --rm --entrypoint sh "$img" -c '. /etc/os-release; echo "$ID|$VERSION_ID"')
	ver=$(docker run --rm --entrypoint sh "$img" -c "$cmd" | head -1 | tr -d '"\\\r')
	[ $first = 1 ] || echo ',' >> "$T/out"
	first=0
	printf '  {"image":"%s","os":"%s","version":"%s"}' "$img" "$os" "$ver" >> "$T/out"
done < "$T/list"
printf '\n]\n' >> "$T/out"
cp "$T/out" "$OUT/images.json"
# openjdk 공식 이미지: 정식 판 태그는 Docker Hub 에서 지워졌다 (early access 만 남음) → FROM openjdk:17 은 빌드가 실패한다
: > "$OUT/openjdk.txt"
for t in 8 8-jre 11 11-jre-slim 17 17-jdk-slim 21; do
	if docker manifest inspect "openjdk:$t" >/dev/null 2>&1; then echo "openjdk:$t ok" >> "$OUT/openjdk.txt"; else echo "openjdk:$t missing" >> "$OUT/openjdk.txt"; fi
done
