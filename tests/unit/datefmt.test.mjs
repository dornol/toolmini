import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { format, parseDT, lint, convert, tokenize, SAMPLE_TIMES } from '../../src/lib/datefmt.ts';

// tests/fixtures/datefmt/make.sh: 같은 패턴을 JDK 17·MySQL 8.4·PostgreSQL 16·Python·dayjs·date-fns 로 포맷한 정답표
const F = (f) => readFileSync(new URL(`../fixtures/datefmt/${f}`, import.meta.url), 'utf8');
const samples = F('samples.txt').split('\n').filter(Boolean).map(parseDT);
const rows = F('expected.tsv').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));

describe('실제 구현과 같은 결과', () => {
	it('샘플 시각', () => {
		expect(samples).toHaveLength(5);
		expect(samples[0]).toMatchObject({ y: 2024, mo: 12, d: 29, h: 23, nanos: 123456789, offset: 540 });
		expect(samples[4]).toMatchObject({ offset: 0, zone: 'UTC' });
		expect(SAMPLE_TIMES.map(parseDT).every(Boolean)).toBe(true);
	});
	for (const d of ['java-ko', 'java-en', 'sdf-ko', 'sdf-en', 'mysql', 'pg', 'python', 'dayjs', 'datefns']) {
		it(d, () => {
			const [dialect, loc] = d.split('-');
			const mine = rows.filter((r) => r[0] === d);
			expect(mine.length).toBeGreaterThan(8);
			const want = mine.map((r) => `${r[1]} → ${r.slice(2).map((x) => (x.startsWith('!') ? '!' : x)).join(' | ')}`);
			const got = mine.map((r) => `${r[1]} → ${samples.map((s) => { const o = format(dialect, r[1], s, loc ?? 'en'); return o.error ? '!' : o.text; }).join(' | ')}`);
			expect(got).toEqual(want);
		});
	}
});

describe('함정', () => {
	const W = (d, p) => lint(d, p).filter((w) => w.level !== 'info').map((w) => w.src);
	it('YYYY·DD·mm·hh', () => {
		expect(W('java', 'YYYY-MM-dd')).toContain('YYYY');
		expect(W('java', 'yyyy-MM-DD')).toContain('DD');
		expect(W('java', 'yyyy-mm-dd')).toContain('mm');
		expect(W('java', 'HH:MM')).toContain('MM');
		expect(W('java', 'hh:mm')).toContain('hh');
		expect(W('java', 'hh:mm a')).toEqual([]);
		expect(W('java', 'yyyy-MM-dd HH:mm:ss')).toEqual([]);
		expect(W('sdf', 'yyyy-MM-dd HH:mm:ss.SSSSSS')).toContain('SSSSSS');
		expect(W('sdf', 'u')).toContain('u');
	});
	it('DB·Python·JS', () => {
		expect(W('mysql', '%Y-%m-%d %H:%M')).toContain('%M');
		expect(W('mysql', '%Y-%m-%d %H:%i:%s')).toEqual([]);
		expect(W('pg', 'YYYY-MM-DD HH:MI:SS')).toContain('HH');
		expect(W('pg', 'YYYY-MM-DD HH24:MM:SS')).toContain('MM');
		expect(W('pg', 'Month')).toContain('Month');
		expect(W('pg', 'YYYY-MM-DD HH24:MI:SS')).toEqual([]);
		expect(W('python', '%Y-%M-%d')).toContain('%M');
		expect(W('python', '%G-%m-%d')).toContain('%G');
		expect(W('dayjs', 'YYYY-MM-dd')).toContain('dd');
		expect(W('dayjs', 'Y')).toContain('Y');
		expect(W('datefns', 'YYYY-MM-DD')).toEqual(['YYYY', 'DD']);
		expect(lint('datefns', 'YYYY')[0].level).toBe('error');
	});
	it('오류 패턴', () => {
		expect(format('java', 'yyyy-MM-dd #', samples[0]).error).toMatch(/예약/);
		expect(format('java', "yyyy 'abc", samples[0]).error).toMatch(/따옴표/);
		expect(format('java', 'ddd', samples[0]).error).toMatch(/2개까지/);
		expect(format('sdf', 'b', samples[0]).error).toMatch(/알 수 없는/);
		expect(format('java', 'z', samples[0]).text).toBe('‹z›');
	});
});

describe('다른 언어로', () => {
	it('흔한 패턴', () => {
		const p = 'yyyy-MM-dd HH:mm:ss';
		expect(convert('java', p, 'mysql').pattern).toBe('%Y-%m-%d %H:%i:%s');
		expect(convert('java', p, 'pg').pattern).toBe('YYYY-MM-DD HH24:MI:SS');
		expect(convert('java', p, 'python').pattern).toBe('%Y-%m-%d %H:%M:%S');
		expect(convert('java', p, 'dayjs').pattern).toBe('YYYY-MM-DD HH:mm:ss');
		expect(convert('mysql', '%Y-%m-%d %H:%i:%s', 'java').pattern).toBe(p);
		expect(convert('pg', 'YYYY-MM-DD"T"HH24:MI:SS.USTZH:TZM', 'java').pattern).toBe("yyyy-MM-dd'T'HH:mm:ss.SSSSSSXXX");
		expect(convert('java', "yyyy-MM-dd'T'HH:mm:ss.SSSXXX", 'datefns').pattern).toBe("yyyy-MM-dd'T'HH:mm:ss.SSSXXX");
		expect(convert('java', "yyyy-MM-dd'T'HH:mm", 'dayjs').pattern).toBe('YYYY-MM-DD[T]HH:mm');
		expect(convert('java', 'yyyy년 M월 d일 a h시', 'pg').pattern).toBe('YYYY년 FMMM월 FMDD일 AM FMHH12시');
		expect(convert('python', '100%% %Y', 'mysql').pattern).toBe('100%% %Y');
	});
	it('옮길 수 없는 것', () => {
		const r = convert('java', 'yyyy-MM-dd SSSSSSSSS', 'mysql');
		expect(r.missing).toEqual(['SSSSSSSSS']);
		expect(r.pattern).toBe('%Y-%m-%d ‹SSSSSSSSS›');
		// 같은 언어로 바꾸면 결과가 같아야
		for (const p of ['yyyy-MM-dd HH:mm:ss.SSS', "EEE, d MMM yyyy HH:mm:ss xx"]) {
			const q = convert('java', p, 'java').pattern;
			expect(samples.map((s) => format('java', q, s, 'en').text)).toEqual(samples.map((s) => format('java', p, s, 'en').text));
		}
	});
	it('토큰 설명', () => {
		const t = tokenize('pg', 'FMDDth "of" Month');
		expect(t.map((x) => x.kind)).toEqual(['field', 'literal', 'literal', 'literal', 'field']);
		expect(t[0].label).toMatch(/서수/);
	});
});
