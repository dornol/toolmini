#!/bin/sh
# 사이트를 소스맵과 함께 빌드해 모든 페이지를 Chromium·Firefox·WebKit 에서 열어 본다 → <출력 폴더>/{chromium,firefox,webkit}.json
# (run.mjs 참고: 오류·바깥 요청·axe·360px 폭·Tab 이동·첫 로딩 크기, 같은 입력의 결과(예시 버튼·scenarios.mjs)를 세 브라우저가 같게 내는지)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더의 out)]      ONLY=/json,/diff 로 일부만, KEEP_LOG=1 로 브라우저별 로그, DEBUG_HYD=1 로 결과 비교의 하이드레이션 대기·클릭 실패도 로그에
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "${1:-$HERE/out}"
OUT=$(cd "${1:-$HERE/out}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
# 소스맵은 첫 로딩 크기를 패키지별로 나누는 데만 쓴다 (빌드 결과의 JS 는 끝의 주석 한 줄만 다르다)
(cd "$ROOT" && npx vite build --sourcemap >/dev/null 2>&1)
cp "$HERE/run.mjs" "$HERE/scenarios.mjs" "$T/"
docker run --rm --ipc=host -e ONLY="$ONLY" -e KEEP_LOG="$KEEP_LOG" -e DEBUG_HYD="$DEBUG_HYD" -e FIXTURES=/fixtures/ -v "$ROOT/tests/fixtures":/fixtures:ro -v "$T":/w -v "$ROOT/build":/site:ro -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 axe-core@4.14.1 >/dev/null 2>&1
  node run.mjs /site /out chromium > /out/chromium.log 2>&1 &
  node run.mjs /site /out firefox > /out/firefox.log 2>&1 &
  node run.mjs /site /out webkit > /out/webkit.log 2>&1 &
  wait
  [ -n "$KEEP_LOG" ] || rm -f /out/*.log
  chown -R '"$(id -u):$(id -g)"' /out'
# 소스맵 없이 다시 빌드해 둔다 (배포물과 같게)
(cd "$ROOT" && npx vite build >/dev/null 2>&1)
