import { it } from 'vitest';
// /gclog 의 jcmd VM.native_memory summary 읽기 (nmt.ts). 정답: tests/fixtures/nmt/make.sh 가 JDK 11·17·21·25 × G1·Serial (+25 ZGC) 를
// -Xmx256m 으로 띄우고 스레드 50개·direct ByteBuffer 64MiB 를 잡은 뒤 찍은 summary·summary scale=MB 와, 같은 JVM 의 VM.flags
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isNmt, parseNmt, nmtHints, nonHeap, cat } from '../../src/lib/nmt.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/nmt/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const files = fs.readdirSync(D).filter((f) => f.endsWith('.txt'));
const MiB = 1024 ** 2;

it('fixture: JDK 9개 조합 × summary·scale=MB = 18개', () => {
	assert.equal(files.length, 18);
	assert.equal(fs.readdirSync(D).filter((f) => f.endsWith('.flags')).length, 9);
});

it('부하 그대로: Other = direct buffer 64MiB, 스레드 50개 넘게, Java Heap reserved = MaxHeapSize (ZGC 만 더 큼)', () => {
	for (const f of files) {
		const n = parseNmt(read(f));
		const flags = read(`${f.split('.')[0]}.flags`);
		const max = +/MaxHeapSize\s+=\s+(\d+)/.exec(flags)[1];
		assert.equal(cat(n, 'Other').committed, 64 * MiB, f);
		assert.ok(n.threads >= 50 && n.threads < 120, `${f}: ${n.threads}`);
		const heapRes = cat(n, 'Java Heap').reserved;
		if (/UseZGC\s+=\s+true/.test(flags)) assert.ok(heapRes > 4 * max, `${f}: ZGC 는 주소 공간을 여러 배로`);
		else assert.equal(heapRes, max, f);
		assert.ok(n.classes > 500, f);
	}
});

it('합: 범주 committed 의 합이 Total committed 와 반올림만큼 같다 (범주를 빠뜨리지 않음), scale=MB 는 KB 출력과 1MiB 안', () => {
	for (const f of files) {
		const n = parseNmt(read(f));
		const unit = f.includes('-mb') ? MiB : 1024;
		const sum = n.categories.reduce((a, c) => a + c.committed, 0);
		assert.ok(Math.abs(sum - n.total.committed) <= n.categories.length * unit, `${f}: ${sum} vs ${n.total.committed}`);
		assert.equal(n.scale, f.includes('-mb') ? 'MB' : 'KB', f);
		if (!f.includes('-mb')) {
			const mb = parseNmt(read(f.replace('.summary.', '.summary-mb.')));
			for (const c of mb.categories) assert.ok(Math.abs(c.committed - cat(n, c.name).committed) <= MiB, `${f} ${c.name}`);
			// MB 출력은 1MB 아래 범주를 뺀다
			assert.ok(mb.categories.length < n.categories.length, f);
		}
	}
	// JDK 25 의 「Shared class space (…, readonly=0KB)」 도 범주로
	assert.ok(cat(parseNmt(read('25-G1.summary.txt')), 'Shared class space'));
});

it('알림: 모든 파일에 「힙 밖 N MiB」 와 「Other … direct ByteBuffer」, G1 만 GC 자료구조 비율 (작은 힙이라 30% 넘음)', () => {
	for (const f of files) {
		const n = parseNmt(read(f));
		const h = nmtHints(n).map((x) => x.title);
		assert.match(h[0], /^힙 밖에서 [\d,.]+ MiB 를 쓰고 있습니다/, f);
		assert.equal(nonHeap(n), n.total.committed - cat(n, 'Java Heap').committed, f);
		assert.ok(h.some((x) => /^Other 64 MiB: 대개 direct ByteBuffer/.test(x)), f);
		assert.equal(h.some((x) => /^GC 자료구조가/.test(x)), f.includes('-G1.'), f);
		assert.ok(!nmtHints(n).some((x) => x.level !== 'info'), f);
	}
	// GC 자료구조 비율은 30% 부터 (힙 100MiB 에 GC 20MiB 는 안내 없음, 30MiB 는 안내)
	const gcAt = (gcKB) => nmtHints(parseNmt(read('21-G1.summary.txt').replace(/^-(\s+)Java Heap \(reserved=(\d+)KB, committed=\d+KB\)/m, '-$1Java Heap (reserved=$2KB, committed=102400KB)').replace(/^-(\s+)GC \(reserved=(\d+)KB, committed=\d+KB\)/m, `-$1GC (reserved=$2KB, committed=${gcKB}KB)`))).some((x) => /^GC 자료구조가/.test(x.title));
	assert.deepEqual([gcAt(20480), gcAt(30720)], [false, true]);
	// 스레드 200개 넘으면 경고, Code cache 200MiB 넘으면 안내
	const many = parseNmt(read('21-G1.summary.txt').replace(/\(threads #\d+\)/, '(threads #800)').replace(/^-(\s+)Code \(reserved=\d+KB, committed=\d+KB\)/m, '-$1Code (reserved=250000KB, committed=230000KB)'));
	const t = nmtHints(many).map((x) => `${x.level}:${x.title}`);
	assert.ok(t.some((x) => x.startsWith('warning:스레드 800개')) && t.some((x) => x.startsWith('info:Code cache')), t.join(' / '));
});

it('알아보기·홈 감지: 18개 모두 /gclog, NMT 가 꺼진 JVM 의 오류·다른 글은 아니다', () => {
	for (const f of files) {
		assert.ok(isNmt(read(f)), f);
		assert.deepEqual([detect(read(f))[0].slug, detect(read(f))[0].score], ['gclog', 94], f);
	}
	assert.equal(isNmt('7:\nNative memory tracking is not enabled'), false);
	assert.equal(parseNmt('Total: reserved=1KB, committed=1KB'), null);
	const t = performance.now();
	parseNmt('Native Memory Tracking:\nTotal: reserved=1KB, committed=1KB\n-' + ' '.repeat(1e5) + 'x (reserved=1KB, committed=1KB');
	assert.ok(performance.now() - t < 300);
});
