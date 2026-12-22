#!/bin/sh
# 사이트를 소스맵과 함께 빌드해 모든 페이지를 Chromium·Firefox·WebKit 에서 열어 본다 → <출력 폴더>/{chromium,firefox,webkit}.json
# (run.mjs 참고: 오류·바깥 요청·axe·360px 폭·Tab 이동·첫 로딩 크기, 같은 입력의 결과(예시 버튼·scenarios.mjs)를 세 브라우저가 같게 내는지)
# 사용: sh make.sh [출력 폴더(기본: 이 폴더의 out)]      ONLY=/json,/diff 로 일부만, KEEP_LOG=1 로 브라우저별 로그, DEBUG_HYD=1 로 결과 비교의 하이드레이션 대기·클릭 실패도 로그에
# 실패하면 어느 단계에서 왜 멈췄는지(빌드 출력·브라우저 로그 끝부분)를 표준 오류로 보여 주고 1로 끝난다 (CI 로그에서 보이게)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "${1:-$HERE/out}"
OUT=$(cd "${1:-$HERE/out}" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
fail() {
  echo "make.sh: $1" >&2
  [ -f "$2" ] && tail -n 50 "$2" >&2
  exit 1
}
# 소스맵은 첫 로딩 크기를 패키지별로 나누는 데만 쓴다 (빌드 결과의 JS 는 끝의 주석 한 줄만 다르다)
(cd "$ROOT" && npx vite build --sourcemap >"$T/build.log" 2>&1) || fail "소스맵 빌드 실패" "$T/build.log"
cp "$HERE/run.mjs" "$HERE/scenarios.mjs" "$HERE/check.mjs" "$T/"
# 브라우저마다 결과 JSON 이 없으면 그 로그 끝을 보여 주고 실패. 파일 주인은 바깥 사용자로 (바꾸지 못해도 계속)
docker run --rm --ipc=host -e ONLY="$ONLY" -e KEEP_LOG="$KEEP_LOG" -e DEBUG_HYD="$DEBUG_HYD" -e FIXTURES=/fixtures/ -v "$ROOT/tests/fixtures":/fixtures:ro -v "$T":/w -v "$ROOT/build":/site:ro -v "$OUT":/out -v toolmini-npm:/root/.npm -w /w mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  printf "{\"type\":\"module\"}" > package.json
  npm i -s --no-audit --no-fund playwright@1.66.1 axe-core@4.14.1 > npm.log 2>&1 || { echo "npm i 실패" >&2; tail -n 50 npm.log >&2; exit 1; }
  rm -f /out/chromium.json /out/firefox.json /out/webkit.json
  node run.mjs /site /out chromium > /out/chromium.log 2>&1 &
  node run.mjs /site /out firefox > /out/firefox.log 2>&1 &
  node run.mjs /site /out webkit > /out/webkit.log 2>&1 &
  wait
  bad=0
  for b in chromium firefox webkit; do
    if [ ! -s /out/$b.json ]; then echo "$b: 결과 없음, 로그 끝:" >&2; tail -n 50 /out/$b.log >&2; bad=1; fi
  done
  [ -n "$KEEP_LOG" ] || rm -f /out/*.log
  chown -R '"$(id -u):$(id -g)"' /out || echo "chown 실패 (무시)" >&2
  exit $bad' > "$T/docker.log" 2>&1 || fail "브라우저 점검 실패 (docker 종료 코드 $?)" "$T/docker.log"
# 소스맵 없이 다시 빌드해 둔다 (배포물과 같게)
(cd "$ROOT" && npx vite build >"$T/build2.log" 2>&1) || fail "다시 빌드 실패" "$T/build2.log"
