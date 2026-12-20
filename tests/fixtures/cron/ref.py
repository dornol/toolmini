# cases.txt 의 unix 줄마다 croniter 결과: 방언|식|시간대|기준|개수|결과…
import sys, datetime
from zoneinfo import ZoneInfo
from croniter import croniter
for line in open(sys.argv[1], encoding='utf-8'):
    line = line.rstrip('\n')
    if not line or line.startswith('#'): continue
    p = line.split('|')
    if p[0] != 'unix': continue
    after = datetime.datetime.fromisoformat(p[3].replace('Z', '+00:00')).astimezone(ZoneInfo(p[2]))
    try:
        it = croniter(p[1], after)
        out = [it.get_next(datetime.datetime).astimezone(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ') for _ in range(int(p[4]))]
    except Exception as e:
        out = ['ERR ' + str(e)]
    print(line + '|' + ','.join(out))
