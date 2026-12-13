import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse, analyze, template, filterEntries, looksLikeAppLog } from '../../src/lib/applog.ts';

const fx = (f) => readFileSync(new URL('../fixtures/applog/' + f, import.meta.url), 'utf8');

describe('실제 Spring Boot 앱이 남긴 로그 (fixtures/applog/make.sh)', () => {
	const files = ['boot3.txt', 'boot3-tracing.txt', 'boot3-ecs.json.txt', 'boot3-logstash.json.txt', 'logback-pattern.txt'];
	test.each(files)('%s: 같은 요청이면 형식이 달라도 같은 결과', (f) => {
		const p = parse(fx(f));
		const a = analyze(p);
		expect(p.hasDate).toBe(true);
		expect(a.counts).toMatchObject({ ERROR: 8, WARN: 7, INFO: 50 });
		expect(a.withStack).toBe(8);
		// 예외 4종이 2번씩: 결제 시간 초과(원인 사슬), NPE, DB 중복 키, IllegalStateException
		expect(a.exceptions.map((g) => [g.root.type.split('.').at(-1), g.count])).toEqual([
			['SocketTimeoutException', 2],
			['NullPointerException', 2],
			['JdbcSQLIntegrityConstraintViolationException', 2],
			['IllegalStateException', 2]
		]);
		const pay = a.exceptions[0];
		expect(pay.exc.type).toBe('test.app.Traffic$PaymentException');
		expect(pay.messages).toEqual(['Order # failed']);
		expect(pay.hints.map((h) => h.title)).toContain('응답 시간 초과');
		expect(a.exceptions[2].hints.map((h) => h.title)).toContain('DB 제약 조건 위반');
		// 숫자만 다른 WARN 은 하나로
		const retry = a.messages.find((m) => m.template.startsWith('Payment gateway slow'));
		expect(retry).toMatchObject({ count: 4, level: 'WARN', template: 'Payment gateway slow, retry #/# for order # (amount=#)' });
		expect(a.buckets.reduce((n, b) => n + b.total, 0)).toBe(65);
		expect(a.buckets.reduce((n, b) => n + b.error, 0)).toBe(8);
	});

	test('형식 이름', () => {
		expect(parse(fx('boot3.txt')).format).toBe('Spring Boot 3.x+ 기본 형식');
		expect(parse(fx('boot3-ecs.json.txt')).format).toBe('구조화 로그 JSON (ECS)');
		expect(parse(fx('boot3-logstash.json.txt')).format).toBe('구조화 로그 JSON (Logstash)');
		expect(parse(fx('logback-pattern.txt')).format).toBe('logback · log4j2 패턴');
	});

	test('스레드·로거·스택', () => {
		const p = parse(fx('boot3.txt'));
		const e = p.entries.find((e) => e.msg === 'Order 2001 failed');
		expect(e).toMatchObject({ level: 'ERROR', thread: 'nio-8080-exec-8', logger: 'test.app.Traffic$OrderController' });
		expect(e.body).toMatch(/^test\.app\.Traffic\$PaymentException: Payment failed for order 2001\n\tat /);
		expect(e.body).toContain('Caused by: java.net.SocketTimeoutException: Read timed out');
		expect(parse(fx('logback-pattern.txt')).entries.find((e) => e.level === 'WARN').thread).toBe('http-nio-8080-exec-8');
	});

	test.each(['boot3-tracing.txt', 'boot3-ecs.json.txt'])('%s: traceId 로 요청 하나 따라가기', (f) => {
		const p = parse(fx(f));
		const a = analyze(p);
		expect(a.traces.length).toBe(14);
		// 결제 실패 요청: 주문 시작 INFO → 재시도 WARN 2 → 실패 ERROR
		const t = a.traces[0];
		expect(t).toMatchObject({ count: 4, errors: 1, warns: 2 });
		expect(t.title).toBe('Placing order 2001 for user 7 (amount=250000)');
		expect(filterEntries(p.entries, { traceId: t.id }).map((e) => e.level)).toEqual(['INFO', 'WARN', 'WARN', 'ERROR']);
		expect(a.exceptions[0].traces).toBe(2);
		// 요청 밖(필터가 남긴 ERROR)은 상관 ID 칸이 비어 있다
		expect(p.entries.filter((e) => e.level === 'ERROR' && !e.traceId).length).toBe(6);
	});
});

describe('다른 형식 (합성)', () => {
	test('Spring Boot 2 + Sleuth', () => {
		const p = parse(
			[
				'2026-03-10 09:15:30.123  INFO [shop,5f1e2d3c4b5a6978,5f1e2d3c4b5a6978,true] 4123 --- [nio-8080-exec-1] c.e.shop.OrderService                    : Placing order 7',
				'2026-03-10 09:15:30.456 ERROR [shop,5f1e2d3c4b5a6978,0a1b2c3d4e5f6071] 4123 --- [nio-8080-exec-1] c.e.shop.OrderService                    : Failed',
				'java.lang.IllegalStateException: nope',
				'\tat com.example.shop.OrderService.place(OrderService.java:10)',
				'2026-03-10 09:15:31.000  INFO [shop,,] 4123 --- [           main] c.e.shop.App                             : idle'
			].join('\n')
		);
		expect(p.format).toBe('Spring Boot 2.x + Sleuth');
		expect(p.entries.map((e) => [e.level, e.traceId, e.spanId, e.thread])).toEqual([
			['INFO', '5f1e2d3c4b5a6978', '5f1e2d3c4b5a6978', 'nio-8080-exec-1'],
			['ERROR', '5f1e2d3c4b5a6978', '0a1b2c3d4e5f6071', 'nio-8080-exec-1'],
			['INFO', undefined, undefined, 'main']
		]);
		expect(analyze(p).exceptions[0]).toMatchObject({ count: 1, traces: 1 });
	});

	test('logback 기본 (날짜 없음) · MDC key=value · kubectl 접두어', () => {
		const p = parse(
			[
				'2026-03-10T00:00:01.000000000Z 09:15:30.123 [main] INFO  com.example.App -- Started',
				'2026-03-10T00:00:02.000000000Z 09:15:31.500 [exec-2] WARN  com.example.Pay [traceId=4bf92f3577b34da6a3ce929d0e0e4736 spanId=00f067aa0ba902b7] -- slow',
				'2026-03-10T00:00:03.000000000Z 09:15:32.000 [exec-2] ERROR com.example.Pay -- failed for user@example.com id 3f2504e0-4f89-11d3-9a0c-0305e82c3301'
			].join('\n')
		);
		expect(p.hasDate).toBe(false);
		expect(p.entries.map((e) => [e.t, e.level, e.thread, e.logger])).toEqual([
			[33330123, 'INFO', 'main', 'com.example.App'],
			[33331500, 'WARN', 'exec-2', 'com.example.Pay'],
			[33332000, 'ERROR', 'exec-2', 'com.example.Pay']
		]);
		expect(p.entries[1]).toMatchObject({ traceId: '4bf92f3577b34da6a3ce929d0e0e4736', spanId: '00f067aa0ba902b7', msg: 'slow' });
		expect(template(p.entries[2].msg)).toBe('failed for <email> id <uuid>');
	});

	test('log4j2 JsonLayout (thrown 객체, instant)', () => {
		const line = JSON.stringify({
			instant: { epochSecond: 1773134130, nanoOfSecond: 123000000 },
			thread: 'main',
			level: 'ERROR',
			loggerName: 'com.example.Job',
			message: 'batch failed',
			thrown: {
				name: 'java.io.UncheckedIOException',
				message: 'disk',
				extendedStackTrace: [{ class: 'com.example.Job', method: 'run', file: 'Job.java', line: 12 }],
				cause: { name: 'java.io.IOException', message: 'No space left on device', extendedStackTrace: [{ class: 'java.io.FileOutputStream', method: 'write', file: 'FileOutputStream.java', line: 1 }] }
			},
			contextMap: { traceId: 'abcdef0123456789abcdef0123456789' }
		});
		const p = parse(line + '\n' + line);
		expect(p.format).toBe('구조화 로그 JSON (log4j2)');
		expect(p.entries[0]).toMatchObject({ t: 1773134130123, level: 'ERROR', thread: 'main', logger: 'com.example.Job', traceId: 'abcdef0123456789abcdef0123456789' });
		const g = analyze(p).exceptions[0];
		expect(g).toMatchObject({ count: 2 });
		expect(g.root.type).toBe('java.io.IOException');
	});

	test('JSON 숫자 시각(ms·s)과 WARNING·SEVERE', () => {
		const p = parse(['{"ts":1773134130,"severity":"WARNING","msg":"a"}', '{"timestamp":1773134131500,"level":"severe","message":"b"}'].join('\n'));
		expect(p.entries.map((e) => [e.t, e.level])).toEqual([
			[1773134130000, 'WARN'],
			[1773134131500, 'ERROR']
		]);
	});
});

test('template: 숫자·16진수·IP·따옴표 값', () => {
	expect(template('Took 1234 ms for order 42 from 10.0.0.12:8080')).toBe('Took # ms for order # from <ip>');
	expect(template("User 'kim' not found, token 9f86d081884c7d659a2feaa0c55ad015")).toBe("User '…' not found, token <hex>");
});

test('filterEntries: 레벨·검색어', () => {
	const p = parse(fx('boot3.txt'));
	expect(filterEntries(p.entries, { levels: ['ERROR', 'FATAL'] }).length).toBe(8);
	expect(filterEntries(p.entries, { q: 'read timed out' }).length).toBe(2);
	expect(filterEntries(p.entries, { levels: ['WARN'], q: 'retry' }).length).toBe(4);
});

test('looksLikeAppLog', () => {
	expect(looksLikeAppLog(fx('boot3-tracing.txt').split('\n').slice(40, 80).join('\n'))).toBe(true);
	expect(looksLikeAppLog(fx('boot3-ecs.json.txt'))).toBe(true);
	expect(looksLikeAppLog('hello\nworld\nfoo')).toBe(false);
	expect(looksLikeAppLog('127.0.0.1 - - [10/Mar/2026:09:15:30 +0900] "GET / HTTP/1.1" 200 12\n'.repeat(5))).toBe(false);
});
