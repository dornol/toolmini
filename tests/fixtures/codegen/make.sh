#!/bin/sh
# JSON → 코드(codegen.ts) 정답표: samples/*.json 마다 Kotlin(Jackson·kotlinx)·Java·TypeScript·Go 코드를 만들어
# kotlinc 2.5·javac 21·tsc·go 로 컴파일하고, 만든 타입으로 같은 JSON 을 읽고 다시 쓴 결과 → out/
#   out/<읽은 방법>/<예제>.json (kj·jj: Kotlin·Java + Jackson 2.23·3.3, kx: kotlinx.serialization 1.13, go: encoding/json)
#   out/tsc.txt (tsc --strict 오류, 예제 값을 타입에 대입해 모르는 키·타입 틀림을 잡음), out/compile-*.txt, notes.json
# 사용: sh make.sh [출력 폴더(기본: 이 폴더/out)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
OUT=${1:-$HERE/out}
mkdir -p "$OUT" && OUT=$(cd "$OUT" && pwd)
W=$(mktemp -d)
trap 'rm -rf "$W" 2>/dev/null || :' EXIT
"$ROOT/node_modules/.bin/jiti" "$HERE/gen.mjs" "$W"
cp -R "$HERE/jvm/." "$W/jvm/"
cp "$HERE"/samples/*.json "$W/jvm/" 2>/dev/null; mkdir -p "$W/samples" && cp "$HERE"/samples/*.json "$W/samples/"
cp "$W/notes.json" "$OUT/"
U="$(id -u):$(id -g)"
# JVM
docker run --rm -v "$W":/w -v "$OUT":/out -v toolmini-m2:/root/.m2 -w /w/jvm maven:3.9-eclipse-temurin-21 sh -c '
  mvn -B -q compile dependency:build-classpath -Dmdep.outputFile=cp.txt > /out/compile-jvm.txt 2>&1 || { sed -i "s#/w/jvm/##g" /out/compile-jvm.txt; chown '"$U"' /out/compile-jvm.txt; exit 0; }
  : > /out/compile-jvm.txt
  java -cp "target/classes:$(cat cp.txt)" h.RunKt /w/samples /out
  chown -R '"$U"' /out'
# Go
docker run --rm -v "$W":/w -v "$OUT":/out golang:1.27 sh -c '
  : > /out/compile-go.txt; mkdir -p /out/go
  for d in /w/go/*/; do n=$(basename $d); cd $d; go mod init x >/dev/null 2>&1
    if go build -o /tmp/$n . >> /out/compile-go.txt 2>&1; then /tmp/$n < /w/samples/$(ls /w/samples | grep -x "$(echo $n | tr _ -).json\|$n.json" | head -1) > /out/go/$n.json; fi
  done
  sed -i "s#/w/go/##g" /out/compile-go.txt; go version > /out/go-version.txt; chown -R '"$U"' /out'
# TypeScript
docker run --rm -v "$W":/w -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w/ts node:22-slim sh -c '
  npm i -s --no-audit --no-fund typescript@7.1.2 >/dev/null 2>&1
  npx tsc --strict --noEmit --target es2022 --module esnext --resolveJsonModule *.ts > /out/tsc.txt 2>&1 || true
  npx tsc -v > /out/versions-ts.txt; chown -R '"$U"' /out'
# Zod 4 (Node 24 가 .ts 를 그대로 실행, tsc --strict 로 z.infer 타입에 예제 대입)
docker run --rm -v "$W":/w -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w/zod node:24-slim sh -c '
  npm init -y >/dev/null 2>&1; npm pkg set type=module; npm i -s --no-audit --no-fund zod@4.1.12 typescript@7.1.2 @types/node@24 >/dev/null 2>&1
  npx tsc --strict --noEmit --target es2022 --module nodenext --allowImportingTsExtensions --types node *.ts > /out/tsc-zod.txt 2>&1 || true
  node run.ts /w/samples /out/zod > /out/run-zod.txt 2>&1 || true
  echo "zod $(node -p "require(\"zod/package.json\").version")" > /out/versions-zod.txt; chown -R '"$U"' /out'
# Rust serde
mkdir -p "$W/rust" && cp "$HERE/rust/Cargo.toml" "$W/rust/"
docker run --rm -v "$W":/w -v "$OUT":/out -v toolmini-cargo:/usr/local/cargo/registry -w /w/rust rust:1.92-slim sh -c '
  cargo build -q --release > /out/compile-rust.txt 2>&1 && ./target/release/roundtrip /w/samples /out/rust
  sed -i "s#/w/rust/##g" /out/compile-rust.txt; rustc --version | cut -d" " -f1-2 > /out/rust-version.txt; chown -R '"$U"' /out'
# C# System.Text.Json
mkdir -p "$W/cs" && cp "$HERE/cs/cs.csproj" "$W/cs/"
docker run --rm -v "$W":/w -v "$OUT":/out -v toolmini-nuget:/root/.nuget -w /w/cs -e DOTNET_CLI_TELEMETRY_OPTOUT=1 -e DOTNET_NOLOGO=1 mcr.microsoft.com/dotnet/sdk:10.0 sh -c '
  dotnet build -c Release -v q -clp:NoSummary 2>&1 | grep -E "warning|error" | sed "s#/w/cs/##g; s# \[[^]]*\]\$##" | sort -u > /out/compile-cs.txt
  dotnet bin/Release/net10.0/cs.dll /w/samples /out/cs
  dotnet --version | cut -d. -f1 | sed "s/^/.NET SDK /" > /out/dotnet-version.txt; chown -R '"$U"' /out'
