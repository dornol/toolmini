import { it } from 'vitest';
// accesslog.ts 단위 테스트. 고정 자료: ../fixtures/accesslog/make.sh 가 nginx(리버스 프록시 → echo·응답 없는 백엔드·없는 백엔드)로
// 만든 combined·timed·JSON 로그, spring/make.sh 의 Tomcat(Spring Boot 3.5, %D) 로그, make-alb.py 가 만든 ALB 합성 로그
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as A from '../../src/lib/accesslog.ts';
const D = new URL('../fixtures/accesslog/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(D + f, 'utf8');
const run = (f, o) => {
	const p = A.parseLog(read(f), o);
	return { p, a: A.analyze(p) };
};
const titles = (a) => a.findings.map((f) => f.title).join('\n');
const t = (name, fn) => it(name, fn);

t('CLF 시각 → epoch', () => {
	assert.equal(A.parseClf('12/Dec/2026:09:20:11 +0900'), Date.UTC(2026, 11, 12, 0, 20, 11));
	assert.equal(A.parseClf('nope'), undefined);
});

t('경로 묶기', () => {
	assert.equal(A.normalizePath('/api/orders/1001'), '/api/orders/{n}');
	assert.equal(A.normalizePath('/u/3fa85f64-5717-4562-b3fc-2c963f66afa6/x'), '/u/{uuid}/x');
	assert.equal(A.normalizePath('/static/app.1.js'), '/static/app.1.js');
});

t('nginx combined: 시간 없이도 상태 코드·경로·IP·스캐너', () => {
	const { p, a } = run('nginx-combined.log');
	assert.equal(p.format, 'combined');
	assert.equal(p.recs.length, 220);
	assert.equal(p.skipped.length, 0);
	assert.equal(a.hasRt, false);
	assert.deepEqual(a.statuses.map((s) => [s.code, s.count]), [[200, 202], [404, 6], [499, 3], [502, 5], [504, 4]]);
	assert.equal(a.endpoints[0].key, 'GET /api/products/{n}');
	const tt = titles(a);
	assert.match(tt, /502 Bad Gateway 5건/);
	assert.match(tt, /504 Gateway Timeout 4건/);
	assert.match(tt, /499 3건/);
	assert.match(tt, /스캐너·봇/);
	assert.ok(a.ips.find((x) => x.ip === '192.0.2.66').scan >= 5);
});

t('nginx 시간 붙은 형식과 JSON: 504 는 프록시 제한 시간(2초), 502 는 연결도 못 함, 499 는 0.5초에 끊음', () => {
	for (const f of ['nginx-timed.log', 'nginx-json.log']) {
		const { p, a } = run(f);
		assert.equal(p.rtUnit, 's', f);
		assert.ok(a.hasUpstream, f);
		const f504 = a.findings.find((x) => x.title.startsWith('504'));
		assert.match(f504.facts.join(), /거의 같음: 2\.01초/, f);
		assert.match(f504.causes.join(), /proxy_read_timeout/);
		const f502 = a.findings.find((x) => x.title.startsWith('502'));
		assert.match(f502.facts.join(), /5건은 업스트림 응답 시간이 없음/, f);
		assert.match(a.findings.find((x) => x.title.startsWith('499')).facts.join(), /중앙값 502ms/);
		assert.ok(a.endpoints.find((e) => e.key === 'GET /report/monthly').p95 > 2);
		assert.equal(a.bucketSec, 1);
	}
	assert.equal(A.parseLog(read('nginx-json.log')).format, 'json');
});

t('nginx log_format 을 넣으면 그대로 읽음', () => {
	const fmt = `log_format timed '$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent "$http_referer" "$http_user_agent" '\n  'rt=$request_time uct="$upstream_connect_time" uht="$upstream_header_time" urt="$upstream_response_time"';`;
	const { p, a } = run('nginx-timed.log', { format: fmt });
	assert.equal(p.format, 'custom');
	assert.equal(p.skipped.length, 0);
	assert.equal(p.recs[0].ip, '203.0.113.11');
	assert.equal(p.recs[0].path, '/api/orders/1001');
	assert.ok(a.rt.max > 2);
	assert.ok(p.recs.some((r) => r.urt !== undefined));
});

t('Tomcat %D: Spring Boot 3(Tomcat 10.1) 은 µs 로 보고, pattern 을 넣어도 같음, 단위를 바꿀 수 있음', () => {
	const { p, a } = run('tomcat-D.log');
	assert.equal(p.format, 'common');
	assert.equal(p.rtUnit, 'us');
	assert.ok(a.rt.max > 2 && a.rt.max < 3, String(a.rt.max)); // /api/items/slow?ms=2500
	assert.match(titles(a), /5xx 오류 3건/);
	const c = run('tomcat-D.log', { format: '%h %l %u %t "%r" %s %b %D' });
	assert.equal(c.p.skipped.length, 0);
	assert.equal(c.p.rtSource, 'Tomcat %D');
	assert.equal(c.a.rt.max, a.rt.max);
	const ms = run('tomcat-D.log', { unit: 'ms' });
	assert.equal(ms.a.rt.max, a.rt.max * 1000);
});

t('AWS ALB: 처리 시간 합, error_reason, 460', () => {
	const { p, a } = run('alb.log');
	assert.equal(p.format, 'alb');
	assert.equal(p.recs.length, 120);
	assert.equal(p.recs[0].ip.includes(':'), false);
	assert.match(p.recs[0].path, /^\/(api|health)/, 'https://호스트:443 은 떼어 냄');
	assert.equal(p.recs[0].host, 'shop.example.test');
	const f502 = a.findings.find((x) => x.title.startsWith('502'));
	assert.match(f502.facts.join(), /TargetConnectionError/);
	assert.match(f502.causes.join(), /ALB/);
	assert.match(titles(a), /460 1건/);
	assert.ok(a.endpoints.find((e) => e.key === 'GET /api/users/me').p95 > 1);
});

t('IP 가리기', () => {
	const m = A.makeMasker(read('nginx-combined.log'));
	const out = m(read('nginx-combined.log'));
	assert.doesNotMatch(out, /203\.0\.113\.\d/);
	assert.match(out, /ip-1 - - \[/);
});
