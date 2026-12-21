"""GC 로그 멈춤 통계를 gclog.ts 와 따로 계산한다 (정답표 stats.json).
멈춤: 통합 로깅은 [gc] 태그의 "GC(n) Pause … Xms" 요약 줄, ZGC 는 [gc,phases] 의 Pause 줄,
JDK 8 은 시각으로 시작하는 [GC …]/[Full GC …] 기록의 마지막 ", X secs]" (동시 단계 제외).
백분위는 nearest-rank (정렬해서 ceil(p/100·n) 번째), 처리량은 100 - 멈춤 합 / (마지막 시각 - 첫 시각).
사용: python3 ref.py <로그 폴더> > stats.json"""
import json, math, os, re, sys

UNI_TS = re.compile(r'^(?:\[[^\]]*\])*?\[(\d+\.\d+)s\]')
UNI_PAUSE = re.compile(r'\]\[gc\s*\] GC\(\d+\) (?:[YyO]: )?Pause .* (\d+\.\d+)ms\s*$')
Z_PAUSE = re.compile(r'\]\[gc,phases\s*\] GC\(\d+\) (?:[YyO]: )?Pause [A-Za-z ]+?(?: \([^)]*\))? (\d+\.\d+)ms\s*$')
J8_TS = re.compile(r'^(?:\d{4}-\d\d-\d\dT[\d:.]+[+-]\d{4}: )?(\d+\.\d+): \[')
J8_CONC = re.compile(r'(?:\d{4}-\d\d-\d\dT[\d:.]+[+-]\d{4}: )?(?:\d+\.\d+: )?\[(?:GC concurrent|CMS-concurrent)[^\]]*\](?: \[Times:[^\]]*\])?')

def nearest(s, p):
    return s[min(len(s) - 1, math.ceil(p / 100 * len(s)) - 1)]

def unified(lines):
    z = any('Using The Z Garbage Collector' in l or 'Using Z' in l for l in lines[:200])
    ms, ts = [], []
    for l in lines:
        m = UNI_TS.match(l)
        if m: ts.append(float(m.group(1)))
        m = (Z_PAUSE if z else UNI_PAUSE).search(l)
        if m: ms.append(float(m.group(1)))
    return ms, ts

def jdk8(lines):
    ms, ts = [], []
    i = 0
    while i < len(lines):
        l = lines[i]
        m = J8_TS.match(l)
        if not m:
            i += 1
            continue
        ts.append(float(m.group(1)))
        body = J8_CONC.sub('', l[m.end() - 1:])
        if not re.match(r'\[(?:GC|Full GC)', body):
            i += 1
            continue
        # 한 기록이 다음 줄로 이어지면 (동시 단계가 끼어듦, G1 상세) 시각 없는 줄을 붙여 ", X secs]" 를 찾는다
        rec = body
        j = i + 1
        while not re.search(r', (\d+\.\d+) secs\]', re.sub(r'\[Times:[^\]]*\]', '', rec)) and j < len(lines) and not J8_TS.match(lines[j]):
            rec += lines[j]
            j += 1
        secs = re.findall(r'(?<![=\d.])(\d+\.\d+) secs\]', re.sub(r'\[Times:[^\]]*\]', '', rec))
        if secs: ms.append(float(secs[-1]) * 1000)
        i += 1
    return ms, ts

out = {}
d = sys.argv[1]
for f in sorted(os.listdir(d)):
    if not f.endswith('.log'): continue
    lines = open(os.path.join(d, f), encoding='utf-8').read().replace('\r', '').split('\n')
    ms, ts = (jdk8 if any(J8_TS.match(l) for l in lines[:50]) else unified)(lines)
    s = sorted(ms)
    total = sum(s)
    dur = max(0.001, max(ts) - min(ts))
    out[f] = {'count': len(s), 'total': round(total, 3), 'max': round(s[-1], 3), 'p50': round(nearest(s, 50), 3), 'p95': round(nearest(s, 95), 3), 'p99': round(nearest(s, 99), 3), 'durationS': round(dur, 3), 'throughput': round(max(0, 100 - total / (dur * 1000) * 100), 3)}
json.dump(out, sys.stdout, indent=1, sort_keys=True)
print()
