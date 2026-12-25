import { it } from 'vitest';
// JVM 과 컨테이너 메모리 (src/lib/jvmmem.ts). 정답은 Temurin JDK 8~25 를 실제로 띄워 잰 값:
// mem.json (docker run --memory --cpus 로 고른 힙·GC), native.json (PrintFlagsFinal · Native Memory Tracking)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as J from '../../src/lib/jvmflags.ts';
import * as M from '../../src/lib/jvmmem.ts';

const line = (l) => J.parseFlags(l);
const MEM = JSON.parse(fs.readFileSync(new URL('../fixtures/jvmflags/mem.json', import.meta.url), 'utf8'));
const GCNAME = { UseSerialGC: 'Serial', UseParallelGC: 'Parallel', UseG1GC: 'G1', '': 'Serial' };

it('컨테이너 메모리 → 최대·처음 힙·고른 GC: docker run --memory --cpus 로 띄운 실제 JVM 800줄과 바이트까지 같다 (JDK 8~25 · 128MB~4GB 10가지 · CPU 1·2 · 옵션 8묶음)', () => {
	assert.equal(MEM.length, 800);
	const bad = [];
	for (const r of MEM) {
		const h = M.heapFor(line(r.opts), J.sizeBytes(r.mem), r.cpu, r.jdk);
		// JDK 8 은 서버급이 아니어서 Serial 을 고를 때 UseSerialGC 를 true 로 적지 않는다 ('')
		const got = [h.max, h.init, h.gc];
		const want = [r.max, r.init, GCNAME[r.gc]];
		if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`JDK ${r.jdk} ${r.mem} cpu ${r.cpu} ${r.opts || '(없음)'}: 앱 ${got} 실제 ${want}`);
	}
	assert.deepEqual(bad, []);
	// 표에 있는 경계: 1791MB 는 서버급이 아니고 1792MB 는 서버급, 256MB 아래는 MaxRAMPercentage 가 듣지 않음
	assert.ok(MEM.some((r) => r.mem === '1791m' && r.cpu === 2 && r.jdk === 21 && r.gc === 'UseSerialGC'));
	assert.ok(MEM.some((r) => r.mem === '1792m' && r.cpu === 2 && r.jdk === 21 && r.gc === 'UseG1GC'));
	assert.equal(MEM.find((r) => r.mem === '128m' && r.jdk === 21 && r.opts === '-XX:MaxRAMPercentage=75.0').max, 64 * 1048576);
});

it('컨테이너 메모리 알림: 힙이 한도 이상(OOMKilled)·80% 넘음·MaxRAMPercentage 가 안 듣는 작은 컨테이너·25% 기본값·Serial 이 골라짐', () => {
	const msgs = (o, mem, cpu = 2) => M.heapFor(line(o), J.sizeBytes(mem), cpu, 21).notes.map((n) => `${n.level}:${n.msg}`).join('\n');
	assert.match(msgs('-Xmx300m', '256m'), /^error:.*OOMKilled/m);
	assert.match(msgs('-XX:MaxRAMPercentage=90', '2g'), /^warn:.*90%.*204MB 만 남는다/m);
	assert.match(msgs('-XX:MaxRAMPercentage=75.0', '128m'), /^warn:.*MaxRAMPercentage 가 듣지 않는다.*64MB/m);
	assert.match(msgs('', '2g'), /^info:.*25%\(512MB\).*MaxRAMPercentage=75.0/m);
	assert.match(msgs('', '2g', 1), /Serial GC 가 골라진다/);
	assert.doesNotMatch(msgs('', '2g', 2), /Serial/);
	assert.doesNotMatch(msgs('-XX:+UseSerialGC', '512m', 1), /골라진다/);
	// 알맞은 설정은 조용하다
	assert.equal(msgs('-XX:MaxRAMPercentage=75.0 -XX:+UseG1GC', '2g'), '');
	// --cpus=1.5 는 CPU 2개로 보여 서버급
	assert.equal(M.heapFor([], J.sizeBytes('2g'), 1.5, 21).gc, 'G1');
	// -XX:MaxRAM 은 메모리를 줄여 본다
	assert.equal(M.heapFor(line('-XX:MaxRAM=1g'), J.sizeBytes('4g'), 2, 21).max, 256 * 1048576);
	// -Xms 는 처음 힙, 최대 힙을 넘지 않는다
	assert.equal(M.heapFor(line('-Xms1g -Xmx512m'), J.sizeBytes('2g'), 2, 21).init, 512 * 1048576);
});

it('붙여 넣은 글에서 컨테이너 한도: docker run --memory·-m·--cpus, compose mem_limit·cpus, K8s limits (Mi·Gi·G·500m)', () => {
	const L = M.containerLimits;
	assert.deepEqual(L('docker run --memory=1g --cpus=2 -e JAVA_OPTS=-Xmx512m app'), { mem: 1073741824, cpus: 2 });
	assert.deepEqual(L('docker run -m 512m --cpus 1.5 app'), { mem: 536870912, cpus: 1.5 });
	assert.deepEqual(L('services:\n  app:\n    mem_limit: 768m\n    cpus: "2"'), { mem: 805306368, cpus: 2 });
	assert.deepEqual(L('resources:\n  requests:\n    memory: 256Mi\n  limits:\n    memory: 1Gi\n    cpu: 500m'), { mem: 1073741824, cpus: 0.5 });
	assert.deepEqual(L('limits:\n  memory: 2G\n  cpu: "2"'), { mem: 2e9, cpus: 2 });
	assert.deepEqual(L('java -Xmx1g -jar app.jar'), {});
	// -m 은 java 의 모듈 옵션과 헷갈리지 않게 크기일 때만
	assert.deepEqual(L('java -m com.acme/com.acme.Main'), {});
});

it('메모리 크기 낱말: docker·JVM 식은 1024 진법, K8s 의 Mi·Gi 는 1024, M·G 는 1000 진법', () => {
	assert.deepEqual(['512m', '1g', '1Gi', '768Mi', '1G', '500M', '1048576', ' 2g ', '"1Gi"', '1.5Gi', 'x', '', '1gb'].map(M.memSize), [536870912, 1073741824, 1073741824, 805306368, 1e9, 5e8, 1048576, 2147483648, 1073741824, 1610612736, undefined, undefined, undefined]);
});

const NAT = JSON.parse(fs.readFileSync(new URL('../fixtures/jvmflags/native.json', import.meta.url), 'utf8'));

it('힙 밖 기본값: 스레드 스택 1MB·코드 캐시 240MB(-TieredCompilation 이면 48MB)·다이렉트 버퍼 = 최대 힙 — 실제 JVM 의 PrintFlagsFinal 과 같다 (JDK 5개 × 옵션 7묶음 × 힙 4가지)', () => {
	let n = 0;
	for (const r of NAT.filter((x) => !x.error)) {
		const f = line(r.opts);
		assert.equal(M.threadStack(f), r.threadStackKB * 1024, `${r.jdk} ${r.opts}`);
		assert.equal(M.codeCache(f, r.jdk), r.codeCache, `${r.jdk} ${r.opts}`);
		// MaxDirectMemorySize 0 = 정하지 않음 (최대 힙만큼)
		assert.equal(J.effective(f).get('XX:MaxDirectMemorySize') ? J.sizeBytes(J.effective(f).get('XX:MaxDirectMemorySize').value) : 0, r.maxDirect);
		n++;
	}
	assert.ok(n >= 120, `${n}`);
	assert.equal(M.threadStack(line('-XX:ThreadStackSize=256')), 256 * 1024);
	assert.equal(M.threadStack(line('-Xss2m')), 2 * 1048576);
});

it('GC 자료 크기: 잰 점에서는 NMT 값 그대로, 사이는 직선 (Serial·Parallel·G1·Shenandoah, JDK 마다), ZGC 와 JDK 8 Shenandoah 는 없음', () => {
	let n = 0;
	for (const r of NAT.filter((x) => !x.error && /Use(Serial|Parallel|G1|Shenandoah)GC$/.test(x.opts))) {
		const gc = r.opts.match(/Use(\w+?)GC$/)[1];
		assert.equal(M.gcNative(r.jdk, gc, J.sizeBytes(r.heap)), r.gcNmt[0], `${r.jdk} ${gc} ${r.heap}`);
		n++;
	}
	assert.equal(n, 76);
	// 1g 과 2g 사이 1.5g 은 두 값의 가운데
	const a = M.gcNative(21, 'G1', J.sizeBytes('1g'));
	const b = M.gcNative(21, 'G1', J.sizeBytes('2g'));
	assert.equal(M.gcNative(21, 'G1', J.sizeBytes('1536m')), Math.round((a + b) / 2));
	// 4GB 밖은 늘어나고, 512MB 아래는 줄어든다 (0 밑으로는 아님)
	assert.ok(M.gcNative(21, 'G1', J.sizeBytes('8g')) > M.gcNative(21, 'G1', J.sizeBytes('4g')));
	assert.ok(M.gcNative(21, 'Serial', J.sizeBytes('128m')) < M.gcNative(21, 'Serial', J.sizeBytes('512m')));
	assert.ok(M.gcNative(21, 'Serial', 1) >= 0);
	assert.equal(M.gcNative(21, 'ZGC', J.sizeBytes('1g')), null);
	assert.equal(M.gcNative(8, 'Shenandoah', J.sizeBytes('1g')), null);
	// 잰 값에서 보이는 것: 8GB 아래에서도 Parallel·G1(JDK 8~17)은 힙의 4% 안팎, JDK 21 의 G1 은 더 작고, Serial 은 0.3%
	assert.ok(M.gcNative(17, 'G1', J.sizeBytes('4g')) > M.gcNative(21, 'G1', J.sizeBytes('4g')) * 1.5);
	assert.ok(M.gcNative(21, 'Serial', J.sizeBytes('4g')) < J.sizeBytes('4g') * 0.004);
});

it('컨테이너 예산: 힙 + GC + 메타스페이스 + 코드 캐시 + 스레드 스택, 넘으면 알림, 다이렉트 버퍼는 따로', () => {
	const f = line('-XX:MaxRAMPercentage=75.0 -XX:+UseG1GC');
	const mem = J.sizeBytes('2g');
	const heap = M.heapFor(f, mem, 2, 21);
	const n = M.nativeFor(f, 21, heap, mem, { threads: 200, metaspace: 128 * 1048576 });
	const by = Object.fromEntries(n.items.map((x) => [x.key, x.bytes]));
	assert.equal(by.heap, 1536 * 1048576);
	assert.equal(by.gc, M.gcNative(21, 'G1', 1536 * 1048576));
	assert.equal(by.code, 240 * 1048576);
	assert.equal(M.codeCache([], 25), 240 * 1048576 + 4096);
	assert.equal(by.threads, 200 * 1048576);
	assert.equal(by.direct, by.heap);
	assert.equal(n.total, by.heap + by.gc + by.meta + by.code + by.threads);
	assert.match(n.notes.map((x) => x.msg).join('\n'), /넘는다.*OOMKilled/);
	// 줄이면 조용해진다: 힙 60% · 스택 512k · 코드 캐시 128m · 스레드 100
	const g = line('-XX:MaxRAMPercentage=60 -XX:+UseG1GC -Xss512k -XX:ReservedCodeCacheSize=128m -XX:MaxDirectMemorySize=128m');
	const n2 = M.nativeFor(g, 21, M.heapFor(g, mem, 2, 21), mem, { threads: 100, metaspace: 128 * 1048576 });
	assert.deepEqual(n2.notes, []);
	assert.ok(n2.total < mem);
	// MaxMetaspaceSize 가 어림보다 작으면 그 값
	const m = M.nativeFor(line('-XX:MaxMetaspaceSize=64m'), 21, heap, mem, { threads: 1, metaspace: 128 * 1048576 });
	assert.equal(m.items.find((x) => x.key === 'meta').bytes, 64 * 1048576);
	// ZGC 는 GC 자료 값 없이 안내만, 합에도 넣지 않는다
	const z = M.nativeFor(line('-XX:+UseZGC'), 21, M.heapFor(line('-XX:+UseZGC'), mem, 2, 21), mem, { threads: 1, metaspace: 0 });
	const zi = z.items.find((x) => x.key === 'gc');
	assert.equal(zi.bytes, null);
	assert.match(zi.note, /jcmd VM.native_memory/);
});

it('/docker 의 힙 계산(jvm.ts ergonomics)과 한 계산: 큰 메모리에서 compressed oops 한계·G1 영역 정렬도 같다', async () => {
	const E = await import('../../src/lib/jvm.ts');
	const G = 1073741824;
	for (const [mem, cpus, opts, gc] of [
		[128 * G, 8, '', 'auto'],
		[64 * G, 4, '-XX:MaxRAMPercentage=75.0', 'auto'],
		[40 * G, 4, '-XX:+UseG1GC -XX:MaxRAMPercentage=60', 'G1'],
		[3 * G, 1, '-XX:InitialRAMPercentage=10', 'auto']
	]) {
		const h = M.heapFor(line(opts), mem, cpus, 21);
		const pct = (k) => (opts.match(new RegExp(k + '=([\\d.]+)')) ?? [])[1];
		const e = E.ergonomics({ jdk: 21, mem, host: mem, cpus, hostCpus: cpus, maxRamPct: pct('MaxRAMPercentage') ? +pct('MaxRAMPercentage') : null, initialRamPct: pct('InitialRAMPercentage') ? +pct('InitialRAMPercentage') : null, gc });
		assert.deepEqual([h.max, h.init, h.gc, h.maxFrom], [e.maxHeap, e.initialHeap, e.gc, e.maxFrom], `${mem / G}G ${opts}`);
	}
	// 128GB 기본: 25% = 32GB 가 compressed oops 한계를 넘어 줄인다 (알림도)
	const big = M.heapFor([], 128 * G, 8, 21);
	assert.equal(big.maxFrom, 'compressed oops');
	assert.ok(big.max < 31 * G);
	assert.match(big.notes.map((n) => n.msg).join('\n'), /compressed oops/);
	// JDK 8 서버급은 Parallel (ergonomics 도 같은 답)
	assert.equal(E.ergonomics({ jdk: 8, mem: 4 * G, host: 4 * G, cpus: 2, hostCpus: 2 }).gc, 'Parallel');
});
