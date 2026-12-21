# 큰 합성 Spring Boot 3 로그 (기본 패턴 + traceId-spanId)와 정답(truth.json): python3 -I gen.py <로그> <정답 json> [건수]
# 이틀 동안, 메시지 종류 8가지(숫자·UUID·IP·이메일·따옴표 값이 섞임), 스택이 다른 예외 3가지(하나는 Caused by), 트레이스 5만 개
import json, random, sys, datetime
random.seed(11)
n = int(sys.argv[3]) if len(sys.argv) > 3 else 300000
t0 = datetime.datetime(2026, 3, 9, 23, 0, 0, 123000, tzinfo=datetime.timezone.utc)
span = 2 * 86400
KINDS = [  # (level, logger, 만드는 함수, 정답 템플릿)
    ('INFO', 'd.shop.OrderController', lambda: f'Order {random.randint(1, 10**6)} placed by user {random.randint(1, 9999)} in {random.randint(1, 900)}ms', 'Order # placed by user # in #ms'),
    ('INFO', 'd.shop.AuthFilter', lambda: f'Login ok for u{random.randint(1, 999)}@example.com from 10.0.{random.randint(0, 255)}.{random.randint(1, 254)}', 'Login ok for <email> from <ip>'),
    ('DEBUG', 'd.shop.CartService', lambda: f"Cart %08x-0000-4000-8000-%012x updated, items={random.randint(0, 40)}" % (random.getrandbits(32), random.getrandbits(48)), 'Cart <uuid> updated, items=#'),
    ('WARN', 'd.shop.PaymentClient', lambda: f'Retry {random.randint(1, 3)}/3 calling "pg-{random.randint(1, 9)}" after {random.randint(100, 5000)}ms', 'Retry #/# calling "…" after #ms'),
    ('WARN', 'o.h.engine.jdbc.spi.SqlExceptionHelper', lambda: f"SQL Error: 0, SQLState: 40001", 'SQL Error: #, SQLState: #'),
    ('INFO', 'd.shop.Scheduler', lambda: f"Job 'cleanup-{random.randint(1, 50)}' done, removed {random.randint(0, 10**5)} rows", "Job '…' done, removed # rows"),
]
EXC = [  # (logger, 메시지, 스택, 예외 정답 이름)
    ('d.shop.OrderController', lambda: f'Order {random.randint(1, 10**6)} failed', ['d.shop.PaymentException: Payment failed', '\tat d.shop.PaymentClient.pay(PaymentClient.java:41)', '\tat d.shop.OrderService.place(OrderService.java:60)', '\tat d.shop.OrderController.place(OrderController.java:89)',
        'Caused by: java.net.SocketTimeoutException: Read timed out', '\tat java.base/sun.nio.ch.NioSocketImpl.timedRead(NioSocketImpl.java:278)', '\tat d.shop.PaymentClient.pay(PaymentClient.java:39)', '\t... 2 common frames omitted'], 'pay-timeout'),
    ('d.shop.StockService', lambda: f'Reserve failed for sku {random.randint(1, 5000)}', ['java.lang.IllegalStateException: out of stock', '\tat d.shop.StockService.reserve(StockService.java:22)', '\tat d.shop.OrderService.place(OrderService.java:55)'], 'stock'),
    ('d.shop.StockService', lambda: f'Reserve failed for sku {random.randint(1, 5000)}', ['java.lang.IllegalStateException: out of stock', '\tat d.shop.StockService.reserveBulk(StockService.java:48)', '\tat d.shop.BatchJob.run(BatchJob.java:12)'], 'stock-bulk'),
]
traces = ['%032x' % random.getrandbits(128) for _ in range(50000)]
recs = []
for i in range(n):
    s = random.random() * span
    tr = random.choice(traces) if random.random() < 0.8 else None
    th = f'nio-8080-exec-{random.randint(1, 200)}'
    if random.random() < 0.02:
        x = random.choices(range(3), [5, 3, 2])[0]
        lg, mf, stack, name = EXC[x]
        recs.append((s, 'ERROR', th, tr, lg, mf(), stack, 'exc:' + name, None))
    else:
        k = random.choices(range(len(KINDS)), [40, 20, 20, 8, 2, 10])[0]
        lv, lg, mf, tpl = KINDS[k]
        recs.append((s, lv, th, tr, lg, mf(), None, None, tpl))
recs.sort(key=lambda r: r[0])
truth = {'entries': n, 'levels': {}, 'loggers': {}, 'messages': {}, 'exceptions': {}, 'traces': {}, 'withStack': 0}
with open(sys.argv[1], 'w') as out:
    for s, lv, th, tr, lg, msg, stack, exc, tpl in recs:
        ts = (t0 + datetime.timedelta(seconds=s)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
        ids = f'{tr}-{tr[:16]}' if tr else ' ' * 49
        lgf = lg if len(lg) <= 40 else lg
        out.write(f'{ts} {lv:>5} 7 --- [shop] [{th[-15:]:>15}] [{ids}] {lgf:<40} : {msg}\n')
        if stack: out.write('\n'.join(stack) + '\n'), truth.__setitem__('withStack', truth['withStack'] + 1)
        truth['levels'][lv] = truth['levels'].get(lv, 0) + 1
        L = truth['loggers'].setdefault(lg, {'count': 0, 'error': 0, 'warn': 0}); L['count'] += 1
        if lv == 'ERROR': L['error'] += 1
        if lv == 'WARN': L['warn'] += 1
        if tpl: truth['messages'][f'{lv}|{lg}|{tpl}'] = truth['messages'].get(f'{lv}|{lg}|{tpl}', 0) + 1
        if exc: truth['exceptions'][exc[4:]] = truth['exceptions'].get(exc[4:], 0) + 1
        if tr:
            T = truth['traces'].setdefault(tr, [0, 0]); T[0] += 1
            if lv == 'ERROR': T[1] += 1
first = (t0 + datetime.timedelta(seconds=recs[0][0])); last = (t0 + datetime.timedelta(seconds=recs[-1][0]))
truth['from'] = first.isoformat(timespec='milliseconds').replace('+00:00', 'Z'); truth['to'] = last.isoformat(timespec='milliseconds').replace('+00:00', 'Z')
truth['traceCount'] = len(truth['traces'])
truth['tracesWithErrors'] = sum(1 for v in truth['traces'].values() if v[1])
truth['traces'] = {k: v for k, v in sorted(truth['traces'].items())}
json.dump(truth, open(sys.argv[2], 'w'))
