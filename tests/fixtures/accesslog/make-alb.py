#!/usr/bin/env python3
# AWS ALB access log 합성 자료 (alb.log). 실제 ALB 를 띄울 수 없어 AWS 문서의 필드 순서대로 만든다.
# 계정 번호·ARN·IP 는 모두 가짜(문서용 대역 203.0.113.0/24·198.51.100.0/24, 계정 123456789012).
# 내용: 정상 요청, 대상이 느린 요청, 대상 연결 실패 502(-1 시간·target 상태 없음), 대상 시간 초과 504, 460(클라이언트가 끊음).
import random, datetime
random.seed(7)
TG = 'arn:aws:elasticloadbalancing:ap-northeast-2:123456789012:targetgroup/demo-tg/0123456789abcdef'
ELB = 'app/demo-alb/0123456789abcdef'
base = datetime.datetime(2026, 12, 12, 9, 30, 0, tzinfo=datetime.timezone.utc)
ips = ['203.0.113.%d' % i for i in (5, 6, 7, 8)] + ['198.51.100.%d' % i for i in (30, 31)]
paths = ['/api/orders/%d' % n for n in (1001, 1002, 1003)] + ['/api/products?page=1', '/api/users/me', '/health']
out = []
for i in range(120):
    t = base + datetime.timedelta(milliseconds=i * 500 + random.randint(0, 400))
    ip = random.choice(ips)
    path = random.choice(paths)
    method = 'POST' if path.startswith('/api/orders') and i % 5 == 0 else 'GET'
    rq, tp, rs, es, ts, err = 0.000, round(random.uniform(0.005, 0.08), 3), 0.000, 200, '200', '-'
    target = '10.0.1.%d:8080' % (10 + i % 2)
    if path == '/api/users/me' and i % 3 == 0:
        tp = round(random.uniform(1.2, 3.5), 3)
    if 40 <= i < 46:  # 배포 중 대상이 내려감
        rq, tp, rs, es, ts, target, err = -1, -1, -1, 502, '-', '10.0.1.10:8080', 'TargetConnectionError'
    if i in (70, 71, 90):
        rq, tp, rs, es, ts = -1, -1, -1, 504, '-'
    if i == 100:
        es, ts = 460, '-'
        rq, tp, rs = -1, -1, -1
    ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15'
    out.append(' '.join([
        'https', t.strftime('%Y-%m-%dT%H:%M:%S.') + '%06dZ' % (t.microsecond), ELB, '%s:%d' % (ip, 50000 + i), target,
        '%.3f' % rq if rq != -1 else '-1', '%.3f' % tp if tp != -1 else '-1', '%.3f' % rs if rs != -1 else '-1',
        str(es), ts, str(random.randint(200, 900)), str(random.randint(150, 4000) if es == 200 else 0),
        '"%s https://shop.example.test:443%s HTTP/1.1"' % (method, path), '"%s"' % ua,
        'ECDHE-RSA-AES128-GCM-SHA256', 'TLSv1.2', TG, '"Root=1-6757a1b2-%024x"' % i, '"shop.example.test"',
        '"arn:aws:acm:ap-northeast-2:123456789012:certificate/00000000-0000-0000-0000-000000000000"', '0',
        (t - datetime.timedelta(milliseconds=1)).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + '000Z', '"forward"', '"-"', '"%s"' % err,
        '"%s"' % (target if ts != '-' or es == 502 else '-'), '"%s"' % ts, '"-"', '"-"'
    ]))
open('alb.log', 'w').write('\n'.join(out) + '\n')
print('alb.log', len(out))
