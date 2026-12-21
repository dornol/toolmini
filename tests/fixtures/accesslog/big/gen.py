# 큰 합성 nginx 로그 (combined + $request_time $upstream_response_time): python3 -I gen.py <파일> [줄 수]
# 사흘 동안, 한 모니터링 IP 는 이틀 넘게 매초 한 번씩 (IP 별 초당 최대·많은 초), 경로는 숫자·UUID·긴 ID 가 섞임
import random, sys, datetime
random.seed(7)
out = open(sys.argv[1], 'w')
n = int(sys.argv[2]) if len(sys.argv) > 2 else 500000
t0 = datetime.datetime(2026, 3, 9, 23, 59, 30, tzinfo=datetime.timezone(datetime.timedelta(hours=9)))
paths = ['/api/orders/{n}', '/api/users/{n}/profile', '/api/items/{uuid}', '/static/app.{h}.js', '/login', '/api/search?q=k{n}', '/health', '/api/files/{tok}']
ua = ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36', 'curl/8.5.0', 'kube-probe/1.33', 'python-requests/2.32.3']
def path():
    p = random.choice(paths)
    return (p.replace('{n}', str(random.randint(1, 99999))).replace('{uuid}', '%08x-%04x-4%03x-a%03x-%012x' % tuple(random.getrandbits(b) for b in (32, 16, 12, 12, 48)))
            .replace('{h}', '%016x' % random.getrandbits(64)).replace('{tok}', ''.join(random.choice('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123456789_-') for _ in range(28))))
lines = []
# 모니터링: 이틀 + 1시간 동안 매초
mon = 2 * 86400 + 3600
for s in range(mon):
    lines.append((s, '10.0.0.9', 'GET', '/health', 200, 2, 0.001, 'kube-probe/1.33'))
for i in range(n - mon):
    s = random.randint(0, 3 * 86400)
    m = random.choices(['GET', 'POST', 'PUT', 'DELETE'], [70, 20, 7, 3])[0]
    st = random.choices([200, 201, 204, 301, 304, 400, 401, 403, 404, 499, 500, 502, 503, 504], [60, 5, 3, 2, 5, 3, 2, 1, 6, 1, 2, 3, 1, 1])[0]
    rt = round(random.lognormvariate(-3, 1.2), 3)
    if st == 504: rt = 60.0
    ip = '203.0.113.%d' % random.randint(1, 60) if random.random() < 0.9 else '198.51.100.%d' % random.randint(1, 5)
    lines.append((s, ip, m, path(), st, random.randint(0, 50000), rt, random.choice(ua)))
lines.sort(key=lambda x: x[0])
for s, ip, m, p, st, b, rt, u in lines:
    ts = (t0 + datetime.timedelta(seconds=s)).strftime('%d/%b/%Y:%H:%M:%S %z')
    urt = '-' if st in (499, 502) else '%.3f' % rt
    out.write(f'{ip} - - [{ts}] "{m} {p} HTTP/1.1" {st} {b} "-" "{u}" {rt:.3f} {urt}\n')
