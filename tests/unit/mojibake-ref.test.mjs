import { it } from 'vitest';
// mojibake.ts 를 Python 3.13 코덱·Java 21 String(bytes, charset) 으로 실제로 깨뜨린 문장 120개(tests/fixtures/mojibake, make.sh·Docker 시험 mojibake 가 만듦)와 맞춘다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import '../fixtures/mojibake/browser-euckr.mjs';
import { LINES } from '../fixtures/mojibake/gen.mjs';
const M = await import('../../src/lib/mojibake.ts');
const read = (f) => JSON.parse(fs.readFileSync(new URL(`../fixtures/mojibake/${f}`, import.meta.url), 'utf8'));
const P = read('ref-python.json');
const J = read('ref-java.json');
const LOSSLESS = ['utf-8>cp1252', 'utf-8>latin1', 'cp949>cp1252', 'cp949>latin1'];
// 드문 한글(뷁·햏·똠)만으로 된 짧은 글은 깨진 글과 구별할 수 없다: 흔한 한글이 드문 한글의 3배 이상인 문장만
const plain = (s) => M.score(s).rare * 3 <= M.score(s).hangul;

it('깨뜨리기(미리보기): 6가지 잘못 × 120문장이 Python 코덱과 같다 (CP949 로 못 쓰는 글자가 있으면 null)', () => {
	const diff = [];
	LINES.forEach((s, i) => {
		for (const [k, want] of Object.entries(P.corrupt[i])) {
			const [wrote, readAs] = k.split('>');
			if (M.corrupt(s, { wrote, read: readAs }) !== want) diff.push(`${i} ${k}`);
		}
	});
	assert.deepEqual(diff, []);
	// Java 와도: ISO-8859-1 로 읽기는 같고, UTF-8·CP949 의 잘못된 바이트 처리(� 개수)는 Java 가 다르다
	LINES.forEach((s, i) => assert.equal(M.corrupt(s, { wrote: 'utf-8', read: 'latin1' }), J.corrupt[i]['utf-8>latin1']));
	for (const [h, want] of Object.entries(P.badCp949)) assert.equal(M.decode(Buffer.from(h, 'hex'), 'cp949'), want, h);
});

it('되돌리기: 손실 없는 깨짐(UTF-8·CP949 → ISO-8859-1·Windows-1252, MySQL 식 두 번 깨짐)과 Java 로 깨진 글의 1순위 후보가 원문', () => {
	const fail = [];
	let n = 0;
	LINES.forEach((s, i) => {
		if (!plain(s)) return;
		const check = (label, g, want) => {
			if (g == null) return;
			n++;
			const top = M.repair(g)[0]?.text;
			if (top !== want) fail.push(`${label} ${JSON.stringify(s)} → ${JSON.stringify(top)}`);
		};
		for (const k of LOSSLESS) check(k, P.corrupt[i][k], s);
		check('double', P.double[i], s);
		check('java utf-8>latin1', J.corrupt[i]['utf-8>latin1'], s);
		// Java 는 CP949 로 못 쓰는 글자(—)를 ? 로 바꿔 쓴다
		check('java cp949>latin1', J.corrupt[i]['cp949>latin1'], s.replace(/—/g, '?'));
	});
	assert.deepEqual(fail, []);
	assert.ok(n > 700, String(n));
});

it('손실 깨짐(UTF-8 ↔ CP949)은 진단으로, 정상 문장(드문 한글이 조금 섞인 것 포함)은 건드리지 않음', () => {
	const fail = [];
	LINES.forEach((s, i) => {
		for (const k of ['utf-8>cp949', 'cp949>utf-8']) {
			const g = P.corrupt[i][k];
			if (g == null) continue;
			const d = M.diagnose(g).kind;
			const ok = d === 'replacement' || (!g.includes('�') && M.repair(g)[0]?.text === s);
			if (!ok) fail.push(`${k} ${JSON.stringify(s)}: ${d}`);
		}
		if (plain(s) && (M.diagnose(s).kind !== 'ok' || M.repair(s).length)) fail.push(`정상 ${JSON.stringify(s)}: ${M.diagnose(s).kind}`);
	});
	assert.deepEqual(fail, []);
	assert.equal(LINES.filter(plain).length, 118);
});
