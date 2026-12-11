import { it } from 'vitest';
// gclog.ts 단위 테스트. 실제 JDK 8·17·21·25 가 남긴 로그(../gc/logs, ../gc/samples)를 grep 으로 센 값과 맞춘다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as G from '../../src/lib/gclog.ts';
import * as S from '../../src/lib/gclog-samples.ts';
const D = new URL('../fixtures/gc/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(D + f, 'utf8');
const files = fs.readdirSync(D).filter((f) => f.endsWith('.log')).sort();
const grep = (text, re) => text.split('\n').filter((l) => re.test(l)).length;
const t = (name, fn) => it(name, fn);

t('27개 로그 모두 읽힘: 모르는 줄 0, 컬렉터·버전·최대 힙', () => {
	assert.ok(files.length >= 27, String(files.length));
	for (const f of files) {
		const log = G.parseGcLog(read(f));
		assert.equal(log.unparsed, 0, f);
		const want = /-g1/.test(f) ? 'G1' : /-parallel/.test(f) ? 'Parallel' : /-serial/.test(f) ? 'Serial' : /-cms/.test(f) ? 'CMS' : /-shen/.test(f) ? 'Shenandoah' : 'Z Garbage Collector';
		assert.equal(log.collector, want, f);
		assert.equal(log.heapMaxMB, /leak/.test(f) ? 64 : 128, f);
		if (!/gconly|^j8/.test(f)) assert.match(log.version, new RegExp('^' + f.slice(1, 3)), f);
		if (/^j8/.test(f)) assert.match(log.version, /^1\.8\.0/);
	}
});

t('통합 로깅: 멈춤 수 = "GC(n) ... Pause ... ms" 요약 줄 수 (G1·Parallel·Serial·Shenandoah)', () => {
	for (const f of files.filter((f) => !/^j8|-z/.test(f))) {
		const text = read(f);
		const want = grep(text, /\]\[gc\s*\] GC\(\d+\) Pause .* [\d.]+ms\s*$/);
		assert.equal(G.parseGcLog(text).pauses.length, want, f);
	}
});

t('ZGC: 멈춤은 gc,phases 의 Pause 줄, Allocation Stall·Out Of Memory·사이클', () => {
	for (const f of files.filter((f) => /-z/.test(f))) {
		const text = read(f);
		const log = G.parseGcLog(text);
		assert.equal(log.pauses.length, grep(text, /GC\(\d+\) (?:\w: )?Pause .* [\d.]+ms\s*$/), f);
		assert.equal(log.stalls.length, grep(text, /(Allocation|Relocation) Stall \(/), f);
		assert.equal(log.oom, grep(text, /Out Of Memory/), f);
		assert.equal(log.heap.length, grep(text, /(Garbage|Minor|Major) Collection \(.*\)->/), f);
		assert.ok(log.pauses.every((p) => p.ms < 5), f);
		const h = G.hints(log, G.summarize(log));
		assert.ok(h.some((x) => x.title.startsWith('할당 대기')) && h.some((x) => x.title.startsWith('메모리 부족')), f);
	}
	// 세대 ZGC 는 Y/y/O 접두가 붙은 멈춤
	assert.ok(G.parseGcLog(read('j21-zgen.log')).pauses.some((p) => /^O: Pause Mark End/.test(p.name)));
});

t('JDK 8: Full GC·young 수를 grep 과 맞춤 (Parallel·Serial·CMS·G1 상세·G1 간단)', () => {
	for (const f of files.filter((f) => /^j8/.test(f))) {
		const text = read(f);
		const log = G.parseGcLog(text);
		assert.equal(log.pauses.filter((p) => p.kind === 'full').length, grep(text, /\[Full GC/), f + ' full');
		if (/parallel|serial/.test(f)) assert.equal(log.pauses.filter((p) => p.kind === 'young').length, grep(text, /: \[GC \(/), f + ' young');
		if (/g1/.test(f)) {
			assert.equal(log.pauses.filter((p) => /Young|Mixed/.test(p.name)).length, grep(text, /\[GC pause/), f + ' g1 pause');
			assert.equal(log.pauses.filter((p) => p.name === 'Pause Remark').length, grep(text, /\[GC remark/), f + ' remark');
		}
		if (/cms/.test(f)) {
			assert.equal(log.pauses.filter((p) => /Initial Mark/.test(p.name)).length, grep(text, /CMS Initial Mark/));
			assert.equal(log.pauses.filter((p) => p.flags.includes('concurrent mode failure')).length, (text.match(/concurrent mode failure/g) ?? []).length);
		}
	}
	// 출력이 끼어들어 두 줄로 나뉜 G1 기록도 heap·시간이 채워짐
	const simple = G.parseGcLog(read('j8-g1-simple.log'));
	assert.ok(simple.pauses.every((p) => Number.isFinite(p.ms) && p.ms > 0));
	assert.ok(simple.pauses.filter((p) => p.flags.includes('to-space exhausted')).length >= grep(read('j8-g1-simple.log'), /--/));
});

t('원인·표시: System.gc(), Humongous, Evacuation Failure, Degenerated, 승격 실패', () => {
	const g1 = read('j21-g1.log');
	const log = G.parseGcLog(g1);
	assert.equal(log.pauses.filter((p) => p.cause === 'System.gc()').length, grep(g1, /\]\[gc\s*\] .*Pause Full \(System\.gc\(\)\)/));
	assert.equal(log.pauses.filter((p) => p.cause === 'G1 Humongous Allocation').length, grep(g1, /\]\[gc\s*\] .*\(G1 Humongous Allocation\) .*ms$/));
	assert.equal(log.pauses.filter((p) => p.flags.includes('Evacuation Failure')).length, grep(g1, /\]\[gc\s*\] .*\(Evacuation Failure\)/));
	const p8 = G.parseGcLog(read('j8-parallel.log'));
	assert.equal(p8.pauses.filter((p) => p.cause === 'System.gc()').length, grep(read('j8-parallel.log'), /\(System\.gc\(\)\)/));
	const sh = G.parseGcLog(read('j25-shen.log'));
	assert.equal(sh.pauses.filter((p) => /Degenerated/.test(p.name)).length, grep(read('j25-shen.log'), /\]\[gc\s*\] GC\(\d+\) Pause Degenerated GC .*ms/));
	// 멈춤이 아닌 동시 단계 줄(Concurrent cleanup 50M->40M(128M) ...)의 힙 변화도 점으로
	assert.equal(sh.heap.length, grep(read('j25-shen.log'), /\]\[gc\s*\] GC\(\d+\) .*\d[KMG]->\d+[KMG]\(\d+[KMG]\) [\d.]+ms/), 'Shenandoah 힙 점');
	assert.ok(sh.heap.length > 0);
	const pl = G.parseGcLog(read('j8-parallel-leak.log'));
	assert.equal(pl.pauses.filter((p) => p.flags.includes('promotion failed')).length, grep(read('j8-parallel-leak.log'), /\) --\[/));
	assert.ok(!G.hints(pl, G.summarize(pl)).some((h) => /G1/.test(h.title)), 'Parallel 에 G1 힌트 없음');
});

t('세이프포인트·멈춘 시간·CPU', () => {
	const sp = G.parseGcLog(read('j21-g1-safepoint.log'));
	assert.ok(sp.stoppedMs > 0 && sp.stoppedMs >= G.summarize(sp).pause.total * 0.9, String(sp.stoppedMs));
	const j8 = G.parseGcLog(read('j8-parallel.log'));
	assert.ok(j8.stoppedMs > 0 && j8.cpu.real > 0);
	assert.ok(G.parseGcLog(read('j21-parallel.log')).cpu.real >= 0);
});

t('통계: 백분위·처리량, 시간 단위 변환', () => {
	const s = G.stats([1, 2, 3, 4, 5, 6, 7, 8, 9, 100]);
	assert.deepEqual([s.count, s.total, s.max, s.p50, s.p95, s.p99], [10, 145, 100, 5, 100, 100]);
	assert.equal(G.toMB('31744K'), 31);
	assert.equal(G.toMB('1.5G'), 1536);
	assert.equal(G.toMB('24576.0K'), 24);
	assert.equal(G.toMB('0.0B'), 0);
	const log = G.parseGcLog('[0.100s][info][gc] GC(0) Pause Young (Normal) (G1 Evacuation Pause) 10M->2M(100M) 5.000ms\n[1.100s][info][gc] GC(1) Pause Young (Normal) (G1 Evacuation Pause) 12M->3M(100M) 15.000ms');
	const sum = G.summarize(log);
	assert.equal(sum.pause.total, 20);
	assert.equal(Math.round(sum.throughput * 100) / 100, 98);
	assert.equal(sum.allocRate, 10);
	// 장식 순서·종류가 달라도 (uptimemillis, tid)
	const l2 = G.parseGcLog('[1500ms][123][info][gc] GC(3) Pause Full (System.gc()) 50M->20M(256M) 30.5ms');
	assert.deepEqual([l2.pauses[0].t, l2.pauses[0].cause, l2.pauses[0].kind, l2.pauses[0].after], [1.5, 'System.gc()', 'full', 20]);
});

t('예시 3개: 정상은 경고 없음, 누수는 남는 메모리 증가, JDK 8', () => {
	const ok = G.parseGcLog(S.HEALTHY);
	const okH = G.hints(ok, G.summarize(ok));
	assert.ok(!okH.some((h) => h.level !== 'info'), okH.map((h) => h.title).join());
	assert.ok(G.summarize(ok).throughput > 95);
	const leak = G.parseGcLog(S.LEAK);
	assert.ok(G.hints(leak, G.summarize(leak)).some((h) => h.title.startsWith('GC 뒤에도 남는 메모리가 계속 늘어남')));
	assert.equal(G.parseGcLog(S.JDK8).format, 'jdk8');
});

t('잘못된 입력·짧은 로그', () => {
	assert.throws(() => G.parseGcLog('hello world'), /형식을 알아보지 못했습니다/);
	assert.throws(() => G.parseGcLog('[0.001s][info][gc] Using G1'), /GC 기록이 없습니다/);
});

t('그래프용 줄이기: 구간마다 고른 점만, 끝점 보존', () => {
	const pts = Array.from({ length: 10000 }, (_, i) => ({ t: i / 100, ms: i % 97 }));
	const d = G.downsample(pts, 200, (g) => [g.reduce((a, b) => (b.ms > a.ms ? b : a))]);
	assert.ok(d.length <= 200 && d.length > 150, String(d.length));
	assert.equal(Math.max(...d.map((p) => p.ms)), 96);
	assert.equal(G.downsample(pts.slice(0, 50), 200, (g) => g).length, 50);
});

t('속도: 7만 줄 로그도 2초 안 (고정 자료를 이어 붙여 만듦, 로컬 약 0.2초 · CI 는 더 느림)', () => {
	const body = read('j21-g1.log').split('\n');
	const big = Array.from({ length: Math.ceil(70000 / body.length) }, () => body.join('\n')).join('\n');
	const t0 = performance.now();
	const log = G.parseGcLog(big);
	G.hints(log, G.summarize(log));
	G.groups(log);
	assert.ok(log.lines >= 70000);
	assert.ok(performance.now() - t0 < 2000, `${Math.round(performance.now() - t0)}ms`);
});
