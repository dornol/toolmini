import { it } from 'vitest';
// jvmtrace.ts 단위 테스트. Temurin JDK 8·11·17·21·25 의 실제 출력(../fixtures/jvm, make.sh 로 다시 만듦)으로 맞춘다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as J from '../../src/lib/jvmtrace.ts';

const D = new URL('../fixtures/jvm/', import.meta.url).pathname;
const JDKS = [8, 11, 17, 21, 25];
const read = (f) => fs.readFileSync(D + f, 'utf8');
const chain = (e) => J.causeChain(e).map((c) => `${c.type.split('.').pop()}: ${c.message}`);

it('스택트레이스: Caused by·... n more·Suppressed·순환·여러 줄 메시지·잡히지 않은 예외 (JDK 5개)', () => {
	for (const v of JDKS) {
		const [c] = J.parseTraces(read(`${v}-trace-causes.txt`));
		assert.deepEqual(chain(c), ['RuntimeException: 요청 실패 /orders/A-1', 'IllegalStateException: 주문 처리 실패', 'IllegalArgumentException: 주문 없음: A-1'], `JDK ${v}`);
		// "... 3 more" 를 감싼 예외의 프레임으로 채운다
		const root = J.rootCause(c);
		assert.equal(root.more, 3);
		assert.deepEqual(J.fullFrames(root).map((f) => f.method), ['dao', 'service', 'controller', 'main']);

		const [s] = J.parseTraces(read(`${v}-trace-suppressed.txt`));
		assert.equal(s.cause.type, 'java.io.IOException');
		assert.deepEqual(s.cause.suppressed.map((x) => [x.message, x.relation, J.fullFrames(x).map((f) => f.method)]), [['연결 닫기 실패', 'suppressed', ['close', 'main']]]);

		// Caused by: [CIRCULAR REFERENCE: …] 는 예외가 아니다
		const circ = J.parseTraces(read(`${v}-trace-circular.txt`));
		assert.equal(circ.length, 1);
		assert.deepEqual(chain(circ[0]), ['Exception: 바깥', 'Exception: 안쪽']);

		const [m] = J.parseTraces(read(`${v}-trace-multiline.txt`));
		assert.equal(m.message, '검증 실패:\n - name: 비어 있음\n - age: 음수');
		assert.equal(m.frames.length, 1);

		const u = J.parseTraces(read(`${v}-trace-uncaught.txt`));
		assert.deepEqual(u.map((e) => [e.thread, e.type.split('.').pop(), J.causeChain(e).length]), [['worker-1', 'RuntimeException', 3], ['main', 'NullPointerException', 1]]);
		// JDK 14+ 의 자세한 NPE 메시지
		if (v >= 17) assert.match(u[1].message, /Cannot invoke "Object\.toString\(\)" because "o" is null/);
	}
});

it('스택트레이스: StackOverflowError 반복 접기, 리플렉션·프록시 프레임, 힌트', () => {
	for (const v of JDKS) {
		const [soe] = J.parseTraces(read(`${v}-trace-soe.txt`));
		assert.equal(soe.frames.length, 1024, `JDK ${v}`);
		const rows = J.rows(soe.frames, ['com.acme'], true);
		assert.deepEqual(rows.map((r) => [r.t, r.frames?.length, r.times]), [['repeat', 2, 512]]);
		assert.ok(J.traceHints(soe).some((h) => h.title === '끝없는 재귀'));

		const [p] = J.parseTraces(read(`${v}-trace-proxy.txt`));
		assert.deepEqual(chain(p).map((x) => x.split(':')[0]), ['UndeclaredThrowableException', 'InvocationTargetException', 'UnsupportedOperationException']);
		const kinds = J.rows(J.fullFrames(J.rootCause(p)), J.guessAppPackages(p.frames), false).map((r) => `${r.kind} ${r.f.cls.split('.').pop()}`);
		assert.ok(kinds.includes('proxy $Proxy0'), `JDK ${v}: ${kinds}`);
		assert.ok(kinds.includes('app Trace$2'));
		assert.ok(J.traceHints(p).length > 0);
	}
});

it('스택트레이스: logback 로그에 섞인 것 (common frames omitted, 로그 줄)', () => {
	for (const v of JDKS) {
		const list = J.parseTraces(read(`${v}-trace-logback.txt`));
		assert.equal(list.length, 2, `JDK ${v}`);
		assert.match(list[0].logLine, /ERROR 4711 --- \[ +main\] com\.acme\.order\.OrderController +: 주문 처리 중 오류/);
		assert.deepEqual(J.fullFrames(J.rootCause(list[0])).map((f) => f.method), ['dao', 'service', 'controller', 'main']);
		assert.match(list[1].logLine, /WARN .*DB 오류/);
		assert.equal(list[1].suppressed.length, 1);
		assert.equal(J.groupTraces(list).length, 2);
	}
});

const names = (ts) => ts.map((t) => t.name).sort();
const nonVm = (d) => d.threads.filter((t) => t.activity !== 'vm');

it('스레드 덤프: jstack -l·jcmd Thread.print·kill -3 (덤프 둘), 시각, 락 경합, 활동 분류', () => {
	for (const v of JDKS) {
		for (const how of ['jstack', 'jcmd', 'kill3']) {
			const text = read(`${v}-dump-busy-${how}.txt`);
			assert.ok(J.looksLikeThreadDump(text));
			const ds = J.parseDumps(text);
			assert.equal(ds.length, how === 'kill3' ? 2 : 1, `JDK ${v} ${how}`);
			for (const d of ds) {
				assert.equal(d.format, 'jstack');
				assert.match(d.time, /^2\d{3}-\d\d-\d\d \d\d:\d\d:\d\d$/, `JDK ${v} ${how}: 시각`);
				assert.match(d.jvm, /^OpenJDK 64-Bit Server VM/);
				assert.equal(d.hasOwnable, how !== 'kill3');
				const t = Object.fromEntries(d.threads.map((x) => [x.name, x]));
				const act = (n) => `${t[n].state} ${t[n].activity}`;
				for (let i = 1; i <= 4; i++) assert.equal(act(`http-nio-8080-exec-${i}`), 'BLOCKED lock');
				assert.equal(act('cache-refresher'), 'TIMED_WAITING sleep');
				assert.equal(act('report-sleeper'), 'TIMED_WAITING sleep');
				assert.equal(act('event-waiter'), 'WAITING wait');
				assert.equal(act('db-reader'), 'RUNNABLE io');
				assert.equal(act('busy-cpu'), 'RUNNABLE running');
				for (let i = 1; i <= 3; i++) assert.equal(act(`pool-1-thread-${i}`), 'WAITING idle');
				// 락을 쥔 채 sleep 하는 스레드는 바쁜 스레드다
				assert.ok(J.isBusy(t['cache-refresher']) && !J.isBusy(t['report-sleeper']));
				// 경합하는 락은 cache-refresher 가 쥔 것 하나뿐 (JDK 11 의 "waiting to re-lock in wait()" 는 경합이 아님)
				const ls = J.locks(d);
				assert.deepEqual(ls.map((l) => [l.cls, l.owner?.name, names(l.waiters)]), [['java.lang.Object', 'cache-refresher', ['http-nio-8080-exec-1', 'http-nio-8080-exec-2', 'http-nio-8080-exec-3', 'http-nio-8080-exec-4']]]);
				assert.deepEqual(J.dumpHints(d).map((h) => h.title), ['락 하나에 4개 스레드가 줄 섬']);
				assert.deepEqual(J.deadlocks(d), []);
				const pool = J.pools(d).find((p) => p.name === 'http-nio-*-exec-*');
				assert.equal(pool?.threads.length, 4);
				if (v >= 11) assert.ok(t['busy-cpu'].cpuMs > 0 && t['busy-cpu'].nid);
			}
			if (how === 'kill3') {
				const cmp = Object.fromEntries(J.compareDumps(ds).map((c) => [c.name, c]));
				assert.equal(cmp['http-nio-8080-exec-1'].stuck, true);
				assert.equal(cmp['report-sleeper'].stuck, false);
				if (v >= 11) assert.ok(cmp['busy-cpu'].cpuDeltaMs > 300, `JDK ${v}: busy-cpu CPU ${cmp['busy-cpu'].cpuDeltaMs}`);
			}
		}
	}
});

it('스레드 덤프: synchronized·ReentrantLock 데드락 (kill -3 은 -l 이 없어도 JVM 보고로 소유자를 앎)', () => {
	for (const v of JDKS) {
		for (const how of ['jstack', 'kill3']) {
			const [d] = J.parseDumps(read(`${v}-dump-deadlock-${how}.txt`));
			assert.equal(d.jvmDeadlocks.length, 2, `JDK ${v} ${how}`);
			// 보고 순서는 JDK 마다 다르다
			assert.deepEqual(d.jvmDeadlocks.map((x) => x.threads.sort().join(' ⇄ ')).sort(), ['order-tx ⇄ stock-tx', 'pay-lock ⇄ refund-lock']);
			const cycles = J.deadlocks(d).map((c) => names(c).join(' ⇄ ')).sort();
			assert.deepEqual(cycles, ['order-tx ⇄ stock-tx', 'pay-lock ⇄ refund-lock'], `JDK ${v} ${how}`);
			const hints = J.dumpHints(d);
			assert.equal(hints[0].title, '데드락 2개');
			assert.ok(!hints.some((h) => h.title === 'ReentrantLock 소유자를 알 수 없음'), `JDK ${v} ${how}`);
			// 데드락 보고 뒤의 스택은 스레드로 두 번 세지 않는다
			assert.equal(d.threads.filter((t) => t.name === 'order-tx').length, 1);
		}
	}
});

it('스레드 덤프: kill -3 에서 JVM 보고가 없는 ReentrantLock 대기는 -l 안내', () => {
	const text = read('21-dump-deadlock-kill3.txt').replace(/Found one Java-level deadlock:[\s\S]*Found 2 deadlocks\.\n/, '');
	const [d] = J.parseDumps(text);
	assert.equal(d.jvmDeadlocks.length, 0);
	assert.deepEqual(J.deadlocks(d).map((c) => names(c).join(' ⇄ ')), ['order-tx ⇄ stock-tx']);
	assert.ok(J.dumpHints(d).some((h) => h.title === 'ReentrantLock 소유자를 알 수 없음'));
});

it('스레드 덤프: jcmd Thread.dump_to_file 텍스트·JSON, 가상 스레드 (JDK 21·25)', () => {
	for (const v of [21, 25]) {
		for (const fmt of ['text', 'json']) {
			const text = read(`${v}-dump-virtual-${fmt}.txt`);
			assert.ok(J.looksLikeThreadDump(text), `JDK ${v} ${fmt}`);
			const [d] = J.parseDumps(text);
			assert.equal(d.format, `jcmd-${fmt}`);
			assert.match(d.time, /^2\d{3}-\d\d-\d\dT/);
			assert.match(d.jvm, new RegExp(`^${v}\\.`));
			const vt = d.threads.filter((t) => t.virtual);
			assert.equal(vt.length, 5, `JDK ${v} ${fmt}`);
			assert.ok(vt.every((t) => /^가상 스레드 #\d+$/.test(t.name)));
			assert.deepEqual(vt.map((t) => t.activity).sort(), ['lock', 'lock', 'lock', 'sleep', 'sleep']);
			const main = d.threads.find((t) => t.name === 'main');
			assert.equal(main.frames.at(-1).method, 'main');
			assert.equal(main.activity, 'sleep');
			if (v >= 25) {
				// JDK 25 는 상태와 parkBlocker(소유자 번호)를 준다
				assert.deepEqual(vt.map((t) => t.state).sort(), ['TIMED_WAITING', 'TIMED_WAITING', 'WAITING', 'WAITING', 'WAITING']);
				const ls = J.locks(d);
				assert.deepEqual(ls.map((l) => [l.cls, l.owner?.name, l.waiters.length]), [['java.util.concurrent.locks.ReentrantLock$NonfairSync', 'main', 3]]);
				assert.deepEqual(J.dumpHints(d).map((h) => h.title), ['락 하나에 3개 스레드가 줄 섬']);
			} else {
				assert.ok(vt.every((t) => t.state === null));
				assert.deepEqual(J.locks(d), []);
			}
		}
	}
});

it('스레드 덤프: 시각 줄 없는 덤프·여러 덤프 이어 붙이기', () => {
	const a = read('17-dump-busy-jstack.txt');
	const noTime = a.replace(/^\d{4}-.*\n/, '');
	const [d] = J.parseDumps(noTime);
	assert.equal(d.time, undefined);
	assert.equal(d.threads.length, J.parseDumps(a)[0].threads.length);
	const both = J.parseDumps(a + '\n' + read('17-dump-deadlock-jstack.txt'));
	assert.equal(both.length, 2);
	assert.equal(both[1].jvmDeadlocks.length, 2);
});
