import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse, analyze, quantile, catalog, looksLikeMetrics } from '../../src/lib/metrics.ts';

// tests/fixtures/metrics/make.sh: 실제 Spring Boot 3.5·4.0 앱의 /actuator/prometheus·/actuator/metrics
const F = (f) => readFileSync(new URL(`../fixtures/metrics/${f}`, import.meta.url), 'utf8');
const levels = (r, area) => r.findings.filter((f) => f.area === area).map((f) => f.level);

describe('파싱', () => {
	it('Prometheus 텍스트와 OpenMetrics', () => {
		const p = parse(F('boot3-busy.prom'));
		expect(p.format).toBe('prometheus');
		expect(p.errors).toEqual([]);
		expect(p.families.get('hikaricp_connections_pending').type).toBe('gauge');
		expect(p.families.get('http_server_requests_seconds').type).toBe('histogram');
		const o = parse(F('boot3-openmetrics.txt'));
		expect(o.format).toBe('openmetrics');
		expect(o.errors).toEqual([]);
		// OpenMetrics 카운터: TYPE 은 접미사 없이, 샘플은 _total
		expect(o.families.get('logback_events').samples.every((s) => s.name === 'logback_events_total')).toBe(true);
	});
	it('라벨 이스케이프·특수 값', () => {
		const p = parse('# TYPE x gauge\nx{a="q\\"uote",b="back\\\\slash",c="nl\\n"} +Inf\nx{a="b"} NaN 1700000000000\n');
		expect(p.samples[0].labels).toEqual({ a: 'q"uote', b: 'back\\slash', c: 'nl\n' });
		expect(p.samples[0].value).toBe(Infinity);
		expect(Number.isNaN(p.samples[1].value)).toBe(true);
	});
	it('/actuator/metrics JSON 을 Prometheus 이름으로', () => {
		const p = parse(F('metrics-http-report.json') + '\n' + F('metrics-hikari-pending.json') + F('metrics-jvm-memory.json'));
		const names = p.samples.map((s) => s.name);
		expect(names).toEqual(expect.arrayContaining(['http_server_requests_seconds_count', 'http_server_requests_seconds_sum', 'http_server_requests_seconds_max', 'hikaricp_connections_pending', 'jvm_memory_used_bytes']));
		expect(parse(F('metrics-list.json')).names).toContain('hikaricp.connections.pending');
	});
	it('목록 표와 판별', () => {
		const c = catalog(parse(F('boot4.prom')));
		expect(c.find((x) => x.name === 'process_uptime_seconds')).toMatchObject({ type: 'gauge', samples: 1 });
		expect(looksLikeMetrics(F('boot4.prom'))).toBe(true);
		expect(looksLikeMetrics('# 제목\n본문 1')).toBe(false);
	});
});

describe('quantile (Prometheus histogram_quantile 와 같은 보간)', () => {
	it('버킷 안 선형 보간', () => {
		// 0~0.1 에 50, 0.1~0.5 에 40, 0.5~1 에 10
		const b = [[0.1, 50], [0.5, 90], [1, 100], [Infinity, 100]];
		expect(quantile(0.5, b).value).toBeCloseTo(0.1);
		expect(quantile(0.7, b).value).toBeCloseTo(0.3);
		expect(quantile(0.95, b).value).toBeCloseTo(0.75);
		expect(quantile(0.99, b).over).toBe(false);
	});
	it('+Inf 버킷에 걸리면 마지막 유한 경계와 over', () => {
		expect(quantile(0.99, [[0.1, 10], [1, 50], [Infinity, 100]])).toEqual({ value: 1, over: true });
		expect(quantile(0.5, [[1, 0], [Infinity, 0]])).toBeUndefined();
	});
});

describe('분석 (실제 앱)', () => {
	it('부하 중: Hikari 풀 고갈·Tomcat 스레드 바닥', () => {
		const r = analyze(F('boot3-busy.prom'));
		expect(r.pools[0]).toMatchObject({ name: 'HikariPool-1', active: 3, max: 3, pending: 7 });
		expect(r.tomcat).toMatchObject({ busy: 20, max: 20 });
		expect(levels(r, 'DB 풀')).toContain('error');
		const t = r.findings.find((f) => f.area === 'Tomcat');
		expect(t.level).toBe('error');
		expect(t.hint).toMatch(/DB 쪽/);
		expect(r.app.jvm).toMatch(/21\./);
	});
	it('이전 스냅숏과 비교: 그 사이 증가량', () => {
		const r = analyze(F('boot3-after.prom'), F('boot3-busy.prom'));
		expect(r.interval).toBeGreaterThan(1);
		const report = r.http.find((h) => h.uri === '/api/orders/report');
		expect(report).toMatchObject({ count: 10, errors5xx: 7, exceptions: { CannotCreateTransactionException: 7 } });
		expect(report.p99).toBeGreaterThan(1);
		// 그 사이 요청이 없던 URI 는 빠짐
		expect(r.http.some((h) => h.uri === '/api/items/boom')).toBe(false);
		expect(r.pools[0].timeouts).toBe(7);
		const msgs = r.findings.map((f) => f.msg).join('\n');
		expect(msgs).toMatch(/시간 초과 7건/);
		expect(r.findings.find((f) => /orders\/report: 5xx/.test(f.msg)).hint).toMatch(/DB 커넥션/);
	});
	it('누적 그대로: OpenMetrics 도 같은 결과', () => {
		const a = analyze(F('boot3-after.prom'));
		const o = analyze(F('boot3-openmetrics.txt'));
		const pick = (r) => r.http.filter((h) => !h.uri.startsWith('/actuator')).map((h) => [h.method, h.uri, h.errors5xx]);
		expect(pick(o)).toEqual(pick(a));
		expect(o.pools[0].timeouts).toBe(7);
	});
	it('Boot 4, 히스토그램 없음', () => {
		const r = analyze(F('boot4.prom'));
		expect(r.http.every((h) => h.p99 === undefined && h.avg !== undefined)).toBe(true);
		expect(r.findings.some((f) => /percentiles-histogram/.test(f.msg))).toBe(true);
		expect(levels(r, 'DB 풀')).toEqual([]);
		expect(r.logs.error).toBe(3);
	});
	it('JVM 메모리·GC·스레드 합계', () => {
		const r = analyze(F('boot4.prom'));
		expect(r.heap.used).toBeGreaterThan(0);
		expect(r.heap.max).toBeGreaterThan(r.heap.used);
		expect(r.memPools.some((m) => m.id === 'Metaspace')).toBe(true);
		expect(r.gc[0].name).toMatch(/G1/);
		expect(r.threads.live).toBeGreaterThan(10);
	});
	it('합성: 카디널리티 폭발·GC 생존 데이터·실행기 대기열', () => {
		const lines = ['# TYPE http_server_requests_seconds summary'];
		for (const id of [101, 102, 103]) lines.push(`http_server_requests_seconds_count{method="GET",uri="/api/users/${id}",status="200",outcome="SUCCESS",exception="none"} 1`, `http_server_requests_seconds_sum{method="GET",uri="/api/users/${id}",status="200",outcome="SUCCESS",exception="none"} 0.01`);
		lines.push('jvm_gc_live_data_size_bytes 900000000', 'jvm_gc_max_data_size_bytes 1000000000');
		lines.push('executor_active_threads{name="mailExecutor"} 4', 'executor_queued_tasks{name="mailExecutor"} 50', 'executor_queue_remaining_tasks{name="mailExecutor"} 0');
		const r = analyze(lines.join('\n'));
		const msgs = r.findings.map((f) => `${f.level} ${f.msg}`).join('\n');
		expect(msgs).toMatch(/warning uri 태그에 실제 ID/);
		expect(msgs).toMatch(/error GC 뒤에도 Old/);
		expect(msgs).toMatch(/error mailExecutor: 대기열이 가득/);
	});
});

describe('큰 스냅숏', () => {
	it('인스턴스 200개를 이어 붙인 14만 줄도 1초 안 (풀·실행기·메모리 영역마다 전체를 다시 훑지 않는다), 결과는 하나일 때와 같은 꼴', () => {
		const one = F('boot3-busy.prom');
		const lines = one.split('\n');
		const big = Array.from({ length: 200 }, (_, i) => lines.map((l) => (l.startsWith('#') || !l ? l : l.replace(/^(\w+)\{/, `$1{inst="i${i}",`).replace(/^(\w+) /, `$1{inst="i${i}"} `))).join('\n')).join('\n');
		const p = parse(big);
		expect(p.samples.length).toBeGreaterThan(100000);
		const t = performance.now();
		const r = analyze(p);
		expect(performance.now() - t).toBeLessThan(1000);
		const small = analyze(one);
		expect(r.memPools.length).toBe(small.memPools.length * 200);
		expect(r.http.map((h) => h.uri)).toEqual(small.http.map((h) => h.uri));
		expect(r.http[0].count).toBe(small.http[0].count * 200);
	});

	it('같은 Parsed 로 두 번 분석해도 같은 결과 (이름 색인을 다시 써도), 이전 스냅숏과 비교도 그대로', () => {
		const p = parse(F('boot3-busy.prom'));
		expect(analyze(p)).toEqual(analyze(p));
		expect(analyze(p, F('boot3-after.prom'))).toEqual(analyze(F('boot3-busy.prom'), F('boot3-after.prom')));
	});
});
