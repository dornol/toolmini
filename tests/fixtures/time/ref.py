# time.ts 기준 (Python zoneinfo). cases.json 이 없으면 시간대마다 1970~2030 의 실제 전환 시각을 찾아 사례를 만든다.
# epoch→벽시계(날짜·시각·요일·오프셋)와 벽시계→epoch(겹치면 앞쪽 fold=0, 없는 시각은 전환 전 오프셋 = Java 와 같은 규칙)를 /out/ref-python.json 에
import json, os, sys, datetime as D
from zoneinfo import ZoneInfo
import importlib.metadata
ZONES = ['Asia/Seoul', 'UTC', 'America/New_York', 'Europe/London', 'Europe/Berlin', 'Australia/Lord_Howe', 'Asia/Kolkata', 'Asia/Kathmandu',
         'Pacific/Chatham', 'America/St_Johns', 'Pacific/Kiritimati', 'Pacific/Apia', 'America/Sao_Paulo', 'Asia/Tehran', 'Australia/Sydney']
UTC = D.timezone.utc
def off(z, ms):
    return D.datetime.fromtimestamp(ms / 1000, UTC).astimezone(ZoneInfo(z)).utcoffset()
CF = '/fx/cases.json'
if not os.path.exists(CF):
    instants, walls = [], []
    fixed = [-2208988800000, -1830384000000, -1325462400000, -631152000000, 0, 1, -1, 951782400000, 1735689599999, 2147483647000, 4102444800000, 253402214399999, -62135510400000]
    for z in ZONES:
        for ms in fixed:
            instants.append([z, ms])
        t = int(D.datetime(1970, 1, 1, tzinfo=UTC).timestamp())
        end = int(D.datetime(2030, 1, 1, tzinfo=UTC).timestamp())
        trans = []
        while t < end:
            n = t + 86400
            if off(z, t * 1000) != off(z, n * 1000):
                lo, hi = t, n
                while hi - lo > 1:
                    mid = (lo + hi) // 2
                    if off(z, lo * 1000) == off(z, mid * 1000): lo = mid
                    else: hi = mid
                trans.append(hi)
            t = n
        pick = trans if len(trans) <= 8 else trans[:2] + trans[len(trans) // 2: len(trans) // 2 + 2] + trans[-4:]
        for T in pick:
            for d in (-1, 0, 1800):
                instants.append([z, (T + d) * 1000])
            before, after = off(z, (T - 1) * 1000), off(z, T * 1000)
            for local in [D.datetime.fromtimestamp(T - 3600, UTC) + before, D.datetime.fromtimestamp(T + 3600, UTC) + after,
                          D.datetime.fromtimestamp(T, UTC) + before + D.timedelta(minutes=15) if after > before else D.datetime.fromtimestamp(T, UTC) + after + D.timedelta(minutes=15)]:
                walls.append([z, local.year, local.month, local.day, local.hour, local.minute, local.second])
    json.dump({'_': 'time.ts 시험 사례 — ref.py 가 시간대 전환을 찾아 만든 것', 'instants': instants, 'walls': walls}, open('/out/cases.json', 'w'))
    CF = '/out/cases.json'
C = json.load(open(CF))
out = {'instants': [], 'walls': []}
for z, ms in C['instants']:
    dt = D.datetime(1970, 1, 1, tzinfo=UTC) + D.timedelta(milliseconds=ms)
    l = dt.astimezone(ZoneInfo(z))
    o = l.utcoffset().total_seconds()
    out['instants'].append({'date': f'{l.year:04d}-{l.month:02d}-{l.day:02d}', 'time': l.strftime('%H:%M:%S') + f'.{ms % 1000:03d}', 'weekday': l.isoweekday() % 7, 'offsetSec': int(o)})
for z, y, mo, d, h, mi, s in C['walls']:
    l = D.datetime(y, mo, d, h, mi, s, tzinfo=ZoneInfo(z), fold=0)
    # 없는 시각: fold=0 은 전환 전 오프셋으로 읽는다 (Java ofLocal 과 같은 시점)
    out['walls'].append(int((l - D.datetime(1970, 1, 1, tzinfo=UTC)).total_seconds() * 1000))
json.dump(out, open('/out/ref-python.json', 'w'))
print('python', sys.version.split()[0], '/ tzdata', importlib.metadata.version('tzdata'))
