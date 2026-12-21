# accesslog.ts 와 따로 같은 통계를 계산한다 (요청 수·상태 코드·경로별 수·4xx·5xx·p50/p95/p99/최대·바이트, IP 별 수·초당 최대, 시간 구간)
# python3 -I ref.py <로그> <출력 json>
import json, math, re, sys, datetime
LINE = re.compile(r'^(\S+) \S+ \S+ \[([^\]]+)\] "(\S+) (\S+) [^"]*" (\d{3}) (\d+|-) "[^"]*" "([^"]*)" ([\d.]+) (\S+)$')
def norm(p):
    p = p.split('?')[0]
    out = []
    for s in p.split('/'):
        if re.fullmatch(r'\d+', s): s = '{n}'
        elif re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', s, re.I): s = '{uuid}'
        elif re.fullmatch(r'[0-9a-f]{16,}', s, re.I) or re.fullmatch(r'[A-Za-z0-9_-]{24,}', s): s = '{id}'
        elif re.fullmatch(r'[^@/]+@[^@/]+\.\w+', s): s = '{email}'
        out.append(s)
    return '/'.join(out) or '/'
def pct(v, q): return v[min(len(v) - 1, max(0, math.ceil(q * len(v)) - 1))]
recs = []
for l in open(sys.argv[1]):
    m = LINE.match(l.rstrip('\n'))
    t = datetime.datetime.strptime(m[2], '%d/%b/%Y:%H:%M:%S %z').timestamp()
    recs.append((m[1], t, m[3], m[4], int(m[5]), 0 if m[6] == '-' else int(m[6]), float(m[8])))
eps, ips, sc, st = {}, {}, {}, {}
for ip, t, me, p, s, b, rt in recs:
    k = f'{me} {norm(p)}'
    e = eps.setdefault(k, {'count': 0, 's4': 0, 's5': 0, 'bytes': 0, 'rts': []})
    e['count'] += 1; e['bytes'] += b; e['rts'].append(rt)
    if s // 100 == 4: e['s4'] += 1
    if s // 100 == 5: e['s5'] += 1
    i = ips.setdefault(ip, {'count': 0, 'secs': {}})
    i['count'] += 1; i['secs'][int(t)] = i['secs'].get(int(t), 0) + 1
    sc[str(s // 100)] = sc.get(str(s // 100), 0) + 1
    st[s] = st.get(s, 0) + 1
for e in eps.values():
    r = sorted(e.pop('rts')); e.update(p50=pct(r, .5), p95=pct(r, .95), p99=pct(r, .99), max=r[-1])
allrt = sorted(x[6] for x in recs)
t0 = min(x[1] for x in recs); t1 = max(x[1] for x in recs)
span = t1 - t0
bsec = 1 if span <= 120 else 60 if span <= 7200 else 600 if span <= 2 * 86400 else 3600
buckets = {}
for x in recs:
    k = int((x[1] - t0) // bsec * bsec); buckets[k] = buckets.get(k, 0) + 1
json.dump({'count': len(recs), 'statusClass': sc, 'statuses': {str(k): v for k, v in sorted(st.items())}, 'endpoints': dict(sorted(eps.items())),
           'ips': {k: {'count': v['count'], 'peakPerSec': max(v['secs'].values()), 'seconds': len(v['secs'])} for k, v in sorted(ips.items())},
           'rt': {'p50': pct(allrt, .5), 'p95': pct(allrt, .95), 'p99': pct(allrt, .99), 'max': allrt[-1]}, 'bytes': sum(x[5] for x in recs),
           'bucketSec': bsec, 'buckets': {str(k): v for k, v in sorted(buckets.items())}}, open(sys.argv[2], 'w'), indent=0)
