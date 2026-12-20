# cases.json 을 Python 으로: 나노초 (Decimal·datetime.fromisoformat·zoneinfo) → /out/ref-python.json. 연도 1~9999 만 (datetime 범위)
import json, re, sys
from datetime import datetime, timezone
from decimal import Decimal, ROUND_DOWN
from zoneinfo import ZoneInfo
SCALE = {'s': 10**9, 'ms': 10**6, 'us': 10**3, 'ns': 1}
out = []
for c in json.load(open('/fx/cases.json'))['cases']:
    if 'iso' not in c:
        ns = int((Decimal(c['input']) * SCALE[c['unit']]).to_integral_value(ROUND_DOWN))
    else:
        iso = c['iso']
        if iso.startswith(('+', '-', '0000')): out.append({'input': c['input'], 'ns': None}); continue
        frac = ''
        if '.' in iso:
            head, rest = iso.split('.', 1)
            digits = re.match(r'\d*', rest).group()
            frac, tail = digits, rest[len(digits):]
            iso = head + tail
        d = datetime.fromisoformat(iso)
        if d.tzinfo is None: d = d.replace(tzinfo=ZoneInfo(c['zone']))
        whole = d - datetime(1970, 1, 1, tzinfo=timezone.utc)
        ns = (whole.days * 86400 + whole.seconds) * 10**9 + int(frac.ljust(9, '0')[:9] or 0)
    out.append({'input': c['input'], 'ns': str(ns)})
json.dump(out, open('/out/ref-python.json', 'w'), indent=1)
print('Python ' + sys.version.split()[0])
