import { it } from 'vitest';
// /gclog 의 jstat -gcutil·-gc 읽기 (jstat.ts). 정답: tests/fixtures/jstat/make.sh 가 JDK 8·17·21·25 × Serial·Parallel·G1 × 부하 2가지로
// 실제 JVM 을 띄워 같은 때 찍은 -gcutil -t 와 -gc (leak: 128KB 씩 붙잡아 -Xmx64m 의 Old 를 채움, steady: 버리는 객체만)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isJstat, parseJstat, summarize, oldPct } from '../../src/lib/jstat.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/jstat/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const files = fs.readdirSync(D).filter((f) => /\.(gc|gcutil)\.txt$/.test(f));
const meta = (f) => {
	const [, jdk, gc, load, kind] = /^(\d+)-(\w+)-(leak|steady)\.(gc|gcutil)\.txt$/.exec(f);
	return { jdk: +jdk, gc, load, kind };
};
/** 정규식 없이 공백으로만 나눈 표: 머리 줄 + 숫자 줄 (jstat.ts 와 따로 읽기) */
function table(text) {
	const lines = text.trim().split('\n').map((l) => l.trim().split(/ +/));
	const [h, ...rows] = lines;
	return rows.map((r) => Object.fromEntries(h.map((c, i) => [c, r[i] === '-' ? null : Number(r[i])])));
}

it('fixture: 4 JDK × 3 GC × 2 부하 × 2 옵션 = 48개, 모두 24줄', () => {
	assert.equal(files.length, 48);
	for (const f of files) assert.equal(table(read(f)).length, 24, f);
	for (const v of [8, 17, 21, 25]) assert.match(read(`jdk-${v}-version.txt`), new RegExp(`version "${v === 8 ? '1\\.8' : v}`));
});

it('읽기: 옵션 종류·-t·열(JDK 8 은 CGC 없음)·모든 값이 공백으로 나눈 표와 같고, G1 의 S0·S1 「-」 은 null', () => {
	let g1Null = 0;
	for (const f of files) {
		const m = meta(f);
		const t = read(f);
		assert.ok(isJstat(t), f);
		const j = parseJstat(t);
		assert.equal(j.kind, m.kind, f);
		assert.equal(j.hasTime, m.kind === 'gcutil', f);
		assert.equal(j.cols.includes('CGC'), m.jdk !== 8, f);
		assert.deepEqual(j.rows, table(t), f);
		if (m.gc === 'G1' && m.kind === 'gcutil' && j.rows.some((r) => r.S0 === null)) g1Null++;
	}
	assert.ok(g1Null >= 4, `G1 -gcutil 중 S0 가 - 인 것 ${g1Null}`);
});

it('요약: 횟수·GC 시간은 끝 줄 − 첫 줄, Old 는 -gcutil 의 O 또는 -gc 의 OU/OC, 같은 때 찍은 -gc 와 -gcutil 의 끝 Old 는 3%p 안', () => {
	for (const f of files) {
		const rows = table(read(f));
		const [a, b] = [rows[0], rows.at(-1)];
		const s = summarize(parseJstat(read(f)));
		assert.deepEqual([s.samples, s.young, s.full], [24, b.YGC - a.YGC, b.FGC - a.FGC], f);
		assert.ok(Math.abs(s.gcTimeS - (b.GCT - a.GCT)) < 1e-9, f);
		const old = (r) => (r.O !== undefined ? r.O : (r.OU / r.OC) * 100);
		assert.equal(s.oldLast, old(b), f);
		if (meta(f).kind === 'gcutil') {
			assert.ok(Math.abs(s.durationS - (b.Timestamp - a.Timestamp)) < 1e-9, f);
			assert.ok(Math.abs(s.gcTimePct - ((b.GCT - a.GCT) / (b.Timestamp - a.Timestamp)) * 100) < 1e-9, f);
			const gc = summarize(parseJstat(read(f.replace('.gcutil.', '.gc.'))));
			assert.ok(Math.abs(gc.oldLast - s.oldLast) < 3, `${f}: ${gc.oldLast} vs ${s.oldLast}`);
		} else assert.equal(s.gcTimePct, null, f);
	}
	assert.equal(oldPct({ OU: 50, OC: 200 }), 25);
	assert.equal(oldPct({ OU: 50, OC: 0 }), null);
});

it('판정: 누수 부하 24개는 모두 「Full GC 를 해도 Old 가 찬 채」 오류, 정상 부하 24개는 오류도 Old 경고도 없다', () => {
	for (const f of files) {
		const s = summarize(parseJstat(read(f)));
		const errs = s.hints.filter((h) => h.level === 'error');
		if (meta(f).load === 'leak') {
			assert.match(s.hints[0].title, /^Full GC 를 \d+번 해도 Old 가 \d+(\.\d)?% 로 찬 채입니다$/, f);
			assert.equal(s.hints[0].level, 'error', f);
			assert.ok(s.oldAfterFull.length > 0 && s.oldAfterFull.at(-1) >= 80, f);
		} else {
			assert.equal(s.full, 0, f);
			assert.ok(!errs.length, f);
			assert.ok(!s.hints.some((h) => /Old|Full GC/.test(h.title)), f);
		}
		// -gc 에는 Timestamp 가 없어 GC 시간 비율 대신 -t 안내
		if (meta(f).kind === 'gc') assert.ok(s.hints.some((h) => h.title === 'GC 시간 비율은 -t 로'), f);
	}
});

it('합성: -h 로 되풀이되는 머리 줄, CRLF, 한 줄짜리, Full GC 없이 계속 오르는 Old, 다른 열이 섞이면 멈춤', () => {
	const H = '  S0     S1     E      O      M     CCS    YGC     YGCT    FGC    FGCT     GCT   ';
	const row = (o, ygc, fgc = 0) => `  0.00  50.00  10.00  ${o.toFixed(2)}  90.00  80.00  ${ygc}  0.100  ${fgc}  0.000  0.100`;
	const rising = [H, row(10, 1), row(20, 2), H, row(30, 3), row(45, 4)].join('\r\n');
	const j = parseJstat(rising);
	assert.equal(j.rows.length, 4);
	assert.equal(j.hasTime, false);
	const s = summarize(j);
	assert.equal(s.hints[0].level, 'warning');
	assert.match(s.hints[0].title, /^Old 가 10% → 45% 로 계속 늘었습니다$/);
	// 한 번 줄면 「계속 늘었다」가 아니다
	assert.ok(!summarize(parseJstat([H, row(10, 1), row(40, 2), row(20, 3), row(45, 4)].join('\n'))).hints.some((h) => h.level === 'warning'));
	// Full GC 는 했지만 Old 가 내려왔으면 경고만
	const fullOk = summarize(parseJstat([H, row(80, 1), row(15, 2, 1)].join('\n')));
	assert.deepEqual(fullOk.hints.map((h) => h.level), ['warning', 'info']);
	assert.deepEqual(summarize(parseJstat([H, row(10, 1)].join('\n'))).hints.map((h) => h.title), ['한 번만 잰 값']);
	// Old 가 높아도 Full GC 가 없었으면 「Full GC 를 해도」 가 아니다 (아직 한 번도 치우지 않았을 뿐)
	assert.ok(!summarize(parseJstat([H, row(88, 1), row(90, 2)].join('\n'))).hints.some((h) => h.level === 'error'));
	// 다른 열 머리가 나오면 거기서 그친다 (다른 옵션 출력을 이어 붙인 경우)
	assert.equal(parseJstat([H, row(10, 1), '  NGCMN    NGCMX     NGC     S0C   S1C       EC      OGCMN      OGCMX       OGC         OC       MCMN     MCMX      MC     CCSMN    CCSMX     CCSC    YGC    FGC', '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0', row(90, 2)].join('\n')).rows.length, 1);
});

it('알아보기·홈 감지: 48개 모두 /gclog 로, 비슷한 글은 아니다', () => {
	for (const f of files) {
		const top = detect(read(f))[0];
		assert.deepEqual([top.slug, top.score], ['gclog', 94], f);
	}
	// -gccause 는 원인 글(공백 있음) 열이 있어 숫자 표가 아니다
	assert.equal(isJstat('  S0     S1     E      O      M     CCS    YGC     YGCT    FGC    FGCT     GCT    LGCC                 GCC\n  0.00   0.00  10.00  20.00  90.00  80.00      1    0.010     0    0.000    0.010 Allocation Failure   No GC'), false);
	assert.equal(isJstat('YGC FGC GCT\n1 2'), false);
	assert.equal(isJstat('CONTAINER ID   NAME   CPU %   MEM USAGE / LIMIT\nabc   web   0.5%   10MiB / 1GiB'), false);
	assert.equal(isJstat('S0 S1 E O YGC FGC\nfoo bar baz qux 1 2'), false);
	assert.equal(parseJstat('S0 S1 E O YGC FGC'), null);
});

it('긴 줄: 숫자 10만 개 한 줄도 금방', () => {
	const t = performance.now();
	isJstat('S0 S1 E O YGC FGC GCT\n' + '1 '.repeat(1e5));
	parseJstat('S0 S1 E O YGC FGC GCT\n' + '1 '.repeat(1e5));
	detect('S0 S1 E O YGC FGC GCT\n' + '1 '.repeat(1e5));
	assert.ok(performance.now() - t < 500);
});
