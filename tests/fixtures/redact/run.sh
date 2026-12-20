#!/bin/sh
# gen.mjs 가 만든 원본·가린 파일을 gitleaks 8.30·detect-secrets 1.5 로 검사하고(카드번호·IPv6 는 python-stdnum·ipaddress 로 판정) 찾은 위치만(비밀 값은 빼고) <출력>/findings.json 에 쓴다
# 사용: sh run.sh <생성 폴더> <출력 폴더>
set -e
GEN=$(cd "$1" && pwd)
OUT=$(cd "$2" && pwd)
cd "$(dirname "$0")"
for d in orig masked; do
  docker run --rm -v "$GEN/$d":/scan:ro -v "$OUT":/out ghcr.io/gitleaks/gitleaks:v8.30.0 dir /scan --no-banner --exit-code 0 -f json -r /out/gitleaks-$d.json >/dev/null 2>&1
done
docker run --rm -v "$GEN":/g:ro -v "$OUT":/out -v "$(pwd)":/fx:ro -v toolmini-detectsecrets:/pip python:3.13-slim sh -c '
[ -d /pip/stdnum ] || pip install -q --target /pip detect-secrets==1.5.0 python-stdnum==2.2 >/dev/null 2>&1
PYTHONPATH=/pip python /fx/checks.py
cd /g && for d in orig masked; do (cd $d && PYTHONPATH=/pip python -m detect_secrets scan --all-files . > /out/ds-$d.json); done
PYTHONPATH=/pip python -m detect_secrets --version | sed "s/^/detect-secrets /" > /out/ds-version.txt'
python3 - "$OUT" <<'PY'
import json, sys, os
out = sys.argv[1]
res = {'python': json.load(open(f'{out}/py-checks.json'))}
os.remove(f'{out}/py-checks.json')
for d in ['orig', 'masked']:
    g = json.load(open(f'{out}/gitleaks-{d}.json'))
    ds = json.load(open(f'{out}/ds-{d}.json'))['results']
    res[d] = {
        'gitleaks': sorted({(os.path.basename(f['File']), f['StartLine'], f['StartColumn'], f['EndColumn'], f['RuleID']) for f in g}),
        'detect-secrets': sorted({(fn.removeprefix('./'), x['line_number'], x['type']) for fn, xs in ds.items() for x in xs}),
    }
json.dump(res, open(f'{out}/findings.json', 'w'), ensure_ascii=False, indent=1)
open(f'{out}/versions.txt', 'w').write('gitleaks 8.30.0\n' + open(f'{out}/ds-version.txt').read())
for f in os.listdir(out):
    if f.startswith(('gitleaks-', 'ds-')): os.remove(f'{out}/{f}')
PY
