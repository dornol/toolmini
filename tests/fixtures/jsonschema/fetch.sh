#!/bin/sh
# 공식 JSON-Schema-Test-Suite(MIT) 의 validation/tests 에서 우리가 지원하는 키워드의 시험 파일만 커밋 고정으로 받아 suite/ 에 둔다 (인터넷 필요).
# 파일마다 여러 판(draft)을 담고 시험마다 compatibility(예: "=2020", "7", "<=2019")가 있다: 우리는 2020-12 와 7 로 돌린다
# 사용: sh fetch.sh [커밋(기본: commit.txt, 없으면 main)]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
COMMIT=${1:-$(cat "$HERE/commit.txt" 2>/dev/null || echo main)}
FILES="type enum const required properties additionalProperties patternProperties items minItems maxItems uniqueItems minimum maximum multipleOf minLength maxLength pattern allOf anyOf oneOf not if-then-else minProperties maxProperties dependentRequired dependentSchemas propertyNames contains boolean_schema ref default infinite-loop-detection anchor format-date-time format-date format-time format-email format-uuid format-ipv4 format-ipv6 format-hostname"
rm -rf "$HERE/suite" && mkdir -p "$HERE/suite"
docker run --rm -v "$HERE/suite":/out --entrypoint sh alpine/git:2.47.2 -c "
  set -e
  git clone -q --filter=blob:none --no-checkout https://github.com/json-schema-org/JSON-Schema-Test-Suite /s
  cd /s
  if [ '$COMMIT' = main ]; then C=\$(git rev-parse origin/main); else C=$COMMIT; fi
  git checkout -q \$C
  for f in $FILES; do cp validation/tests/\$f.json /out/; done
  cp LICENSE /out/LICENSE
  echo \$C > /out/commit.txt"
mv "$HERE/suite/commit.txt" "$HERE/commit.txt"
