#!/bin/sh
# 공식 toml-test(MIT) 의 TOML 1.0 시험(tests/files-toml-1.0.0 에 적힌 것: valid/*.toml+.json, invalid/*.toml)을 커밋 고정으로 받아 suite/ 에 둔다 (인터넷 필요)
# 사용: sh fetch.sh [커밋(기본: commit.txt, 없으면 main)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
COMMIT=${1:-$(cat "$HERE/commit.txt" 2>/dev/null || echo main)}
rm -rf "$HERE/suite" && mkdir -p "$HERE/suite"
docker run --rm -v "$HERE/suite":/out --entrypoint sh alpine/git:2.47.2 -c "
  set -e
  git clone -q https://github.com/toml-lang/toml-test /s
  cd /s
  if [ '$COMMIT' != main ]; then git checkout -q $COMMIT; fi
  cd tests
  cp files-toml-1.0.0 /out/files.txt
  while IFS= read -r f; do mkdir -p /out/\$(dirname \"\$f\"); cp \"\$f\" \"/out/\$f\"; done < files-toml-1.0.0
  cp ../LICENSE /out/LICENSE
  git rev-parse HEAD > /out/commit.txt"
mv "$HERE/suite/commit.txt" "$HERE/commit.txt"
