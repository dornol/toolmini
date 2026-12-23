import { it } from 'vitest';
// nanoid.ts: 같은 바이트 열이면 npm nanoid 5.1.6 의 customRandom 과 같은 ID (tests/fixtures/nanoid/make.sh), 알파벳 검사, 충돌 계산
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as N from '../../src/lib/nanoid.ts';
import { CASES, SEEDS, PER, stream } from '../fixtures/nanoid/cases.mjs';

const ref = JSON.parse(fs.readFileSync('tests/fixtures/nanoid/ref.json', 'utf8'));

it('npm nanoid 와 같은 ID (알파벳 9가지 × 시드 4개 × 20개, 2자·33자·256자·한글 알파벳 포함)', () => {
	assert.match(fs.readFileSync('tests/fixtures/nanoid/versions.txt', 'utf8'), /^nanoid 5\.\d+\.\d+/);
	assert.equal(Object.keys(ref).length, CASES.length * SEEDS.length);
	for (const c of CASES)
		for (const s of SEEDS) {
			const g = N.customRandom(c.alphabet, c.size, stream(s));
			const got = Array.from({ length: PER }, () => g());
			assert.deepEqual(got, ref[`${c.id}/${s}`], `${c.id}/${s}`);
			for (const id of got) assert.ok([...id].length === c.size && [...id].every((ch) => c.alphabet.includes(ch)));
		}
	assert.equal(N.URL_ALPHABET, CASES[0].alphabet);
});

it('고르게 뽑힌다: 33자 알파벳에서 글자마다 비슷한 수 (마스크 밖은 버림)', () => {
	const a = CASES.find((c) => c.id === 'odd33').alphabet;
	const g = N.customRandom(a, 1000, stream(7));
	const cnt = new Map();
	for (let i = 0; i < 33; i++) for (const ch of g()) cnt.set(ch, (cnt.get(ch) ?? 0) + 1);
	const v = [...cnt.values()];
	assert.equal(cnt.size, 33);
	assert.ok(Math.max(...v) / Math.min(...v) < 1.25, v.join(','));
	assert.equal(N.nanoid().length, 21);
	assert.match(N.nanoid(10, 'abc'), /^[abc]{10}$/);
});

it('알파벳 검사·충돌 계산 (nanoid 문서: 기본 21자, 시간당 1000개면 1% 충돌까지 약 1490억 년)', () => {
	assert.equal(N.alphabetError('a'), '알파벳은 2자 이상');
	assert.match(N.alphabetError('abca'), /겹친 글자: a/);
	assert.match(N.alphabetError('ab😀'), /BMP 밖/);
	assert.equal(N.alphabetError(N.URL_ALPHABET), null);
	for (const a of N.ALPHABETS) assert.equal(N.alphabetError(a.chars), null, a.id);
	const c = N.collision(64, 21);
	assert.equal(c.bits, 126);
	const years = c.ids / 1000 / (365.25 * 24);
	assert.ok(years > 1.45e11 && years < 1.52e11, `${years}`);
	assert.equal(N.koDuration((c.ids / 1000) * 3600), '1,492억년');
	assert.equal(N.koCount(123456789), '1.2억');
	assert.equal(N.koCount(999), '999');
	// UUID v4(122비트)와 견줌: 1% 까지 약 3.3×10^17 개
	const u = N.collision(2, 122);
	assert.ok(u.ids > 3.2e17 && u.ids < 3.35e17, `${u.ids}`);
});
