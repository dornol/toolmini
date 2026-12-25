import { it } from 'vitest';
// /gclog 의 jcmd GC.heap_info 읽기 (heapinfo.ts). 정답: tests/fixtures/heapinfo/make.sh 가 JDK 11·17·21·25 × Serial·Parallel·G1·Shenandoah·ZGC
// 로 찍은 GC.heap_info 와, 같은 JVM 의 VM.flags (MaxHeapSize·Use*GC). -leak 은 누수 부하로 Old 를 약 88% 채운 뒤
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isHeapInfo, parseHeapInfo, oldGen, heapHints } from '../../src/lib/heapinfo.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/heapinfo/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const files = fs.readdirSync(D).filter((f) => f.endsWith('.txt'));
const flag = (f, name) => new RegExp(`\\b${name}\\s+=\\s+(\\S+)`).exec(read(f.replace('.txt', '.flags')))?.[1];
const GC = { UseSerialGC: 'Serial', UseParallelGC: 'Parallel', UseG1GC: 'G1', UseShenandoahGC: 'Shenandoah', UseZGC: 'ZGC' };
const K = (s) => +s * 1024;

it('fixture: 정상 20개 (11 은 aarch64 빌드에 ZGC 가 없어 4개, 25 는 세대 없는 ZGC 가 없어 5개) + 누수 12개', () => {
	assert.equal(files.length, 32);
	assert.equal(files.filter((f) => f.includes('-leak')).length, 12);
	assert.ok(!files.includes('11-Z.txt') && !files.includes('25-Z.txt'));
});

it('GC·최대 힙: 실제 JVM 의 Use*GC 와 MaxHeapSize (Serial·Parallel 은 세대 예약 끝 − 시작 의 합, G1 은 [시작, 끝), JDK 25 G1 은 total reserved)', () => {
	for (const f of files) {
		const h = parseHeapInfo(read(f));
		const gc = Object.entries(GC).find(([k]) => flag(f, k) === 'true')[1];
		assert.equal(h.gc, gc, f);
		assert.equal(h.max, +flag(f, 'MaxHeapSize'), f);
	}
});

it('사용·확보: 머리 줄 숫자 그대로 (세대 합), 세대 이름은 JDK 25 Serial 의 DefNew·Tenured 까지', () => {
	const names = new Set();
	for (const f of files) {
		const t = read(f);
		const h = parseHeapInfo(t);
		const gens = [...t.matchAll(/^\s*(\S.*?)\s+total (?:reserved \d+K, committed )?(\d+)K, used (\d+)K/gm)];
		if (gens.length) {
			assert.deepEqual(h.gens.map((g) => [g.name, g.committed, g.used]), gens.map((m) => [m[1], K(m[2]), K(m[3])]), f);
			assert.equal(h.used, gens.reduce((a, m) => a + K(m[3]), 0), f);
			gens.forEach((m) => names.add(m[1]));
		} else {
			// Shenandoah 「… committed, …used」, ZGC 「used …, capacity …」 는 M·K 단위
			const u = /(\d+)([KM]) used|used (\d+)([KM])/.exec(t);
			const [n, unit] = u[1] ? [u[1], u[2]] : [u[3], u[4]];
			assert.equal(h.used, +n * (unit === 'M' ? 1024 ** 2 : 1024), f);
			// 확보는 Shenandoah 「N committed」, ZGC 「capacity N」 (max capacity 가 아니다)
			const c = /(\d+)([KM]) committed|capacity (\d+)([KM]),/.exec(t);
			const [cn, cu] = c[1] ? [c[1], c[2]] : [c[3], c[4]];
			assert.equal(h.committed, +cn * (cu === 'M' ? 1024 ** 2 : 1024), f);
		}
		assert.ok(h.used <= h.committed && h.committed <= h.max, f);
	}
	assert.deepEqual([...names].sort(), ['DefNew', 'PSYoungGen', 'ParOldGen', 'Tenured', 'def new generation', 'garbage-first heap', 'tenured generation']);
});

it('Metaspace: JDK 11·17·21 은 줄이 있고(11 은 capacity 칸까지), 25 는 없어 VM.metaspace 안내', () => {
	for (const f of files) {
		const h = parseHeapInfo(read(f));
		const jdk = +f.split('-')[0];
		const titles = heapHints(h).map((x) => x.title);
		if (jdk === 25) {
			assert.equal(h.metaspace, null, f);
			assert.ok(titles.includes('Metaspace 줄이 없습니다'), f);
		} else {
			const m = /Metaspace\s+used (\d+)K, (?:capacity \d+K, )?committed (\d+)K, reserved (\d+)K/.exec(read(f));
			assert.deepEqual(h.metaspace, { used: K(m[1]), committed: K(m[2]), reserved: K(m[3]) }, f);
			assert.ok(h.classSpace.reserved === 1024 ** 3, f);
		}
	}
});

it('Old: Serial·Parallel 은 두 번째 세대, G1 은 전체 − 젊은 영역. 85% 넘으면 경고, 누수 12개 중 넘은 것만 (정상 20개는 하나도 없음)', () => {
	let warned = 0;
	for (const f of files) {
		const h = parseHeapInfo(read(f));
		const old = oldGen(h);
		const t = read(f);
		if (h.gc === 'G1') {
			const young = K(/\((\d+)K\), \d+ survivors/.exec(t)[1]);
			assert.deepEqual(old, { used: Math.max(0, h.used - young), reserved: h.max }, f);
		} else if (h.gens.length) assert.deepEqual(old, { used: h.gens[1].used, reserved: h.gens[1].reserved }, f);
		else assert.equal(old, null, f);
		const w = heapHints(h).some((x) => x.level === 'warning' && /^Old 가 /.test(x.title));
		assert.equal(w, !!old && old.used / old.reserved >= 0.85, f);
		if (!f.includes('-leak')) assert.ok(!w, f);
		if (w) warned++;
	}
	assert.ok(warned >= 10, `누수 중 경고 ${warned}개`);
});

it('합성: 세대 없는 GC 가 90% 넘게 차면 경고, class space 80% 면 오류, 아무것도 아닌 글은 null', () => {
	const z = parseHeapInfo(' ZHeap           used 240M, capacity 256M, max capacity 256M\n');
	assert.deepEqual([z.gc, z.used, z.max], ['ZGC', 240 * 1024 ** 2, 256 * 1024 ** 2]);
	assert.ok(heapHints(z).some((x) => x.level === 'warning' && /^힙이 93\.8% 찼습니다/.test(x.title)));
	const cls = parseHeapInfo(read('21-G1.txt').replace(/class space\s+used \d+K/, 'class space    used 900000K'));
	assert.ok(heapHints(cls).some((x) => x.level === 'error' && /Compressed class space/.test(x.title)));
	// 확보한 만큼 다 써도(128K/128K) 예약 1GB 에 비하면 작다: 오류 아님
	const fullCommitted = parseHeapInfo(read('21-G1.txt').replace(/class space\s+used \d+K/, 'class space    used 128K'));
	assert.ok(!heapHints(fullCommitted).some((x) => x.level === 'error'));
	assert.equal(parseHeapInfo('hello\nworld'), null);
	// 모르는 세대 이름은 건너뛴다
	assert.equal(parseHeapInfo(' foo heap   total 100K, used 10K [0x0, 0x10)'), null);
});

it('알아보기·홈 감지: 32개 모두 /gclog, jstat·GC 로그·다른 글은 아니다', () => {
	for (const f of files) {
		assert.ok(isHeapInfo(read(f)), f);
		assert.deepEqual([detect(read(f))[0].slug, detect(read(f))[0].score], ['gclog', 94], f);
	}
	assert.equal(isHeapInfo(fs.readFileSync(new URL('../fixtures/jstat/21-G1-leak.gcutil.txt', import.meta.url), 'utf8')), false);
	assert.equal(isHeapInfo('[0.010s][info][gc] Using G1\n[1.234s][info][gc] GC(0) Pause Young (Normal) (G1 Evacuation Pause) 24M->3M(256M) 2.345ms'), false);
	assert.equal(isHeapInfo('256M max, 256M soft max, 218M committed, 24853K used'), false);
	const t = performance.now();
	isHeapInfo(' def new generation' + ' '.repeat(1e5) + 'x');
	parseHeapInfo(' def new generation   total ' + '1'.repeat(1e5));
	assert.ok(performance.now() - t < 300);
});
