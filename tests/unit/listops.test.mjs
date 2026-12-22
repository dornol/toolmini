import { it } from 'vitest';
// listops.ts (/text 목록 탭): GNU coreutils 9.7(LC_ALL=C)과 맞춘 것 (tests/fixtures/listops: gen.mjs·make.sh·Docker 시험 listops) 과 단위 동작
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as L from '../../src/lib/listops.ts';
import { cases, LISTS } from '../fixtures/listops/gen.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../fixtures/listops/${f}`, import.meta.url), 'utf8'));
const C = read('cases.json');
const R = read('ref.json');
const bytes = (a, b) => L.cmpCodePoint(a, b);

it('저장한 cases.json 이 지금 코드의 출력과 같다', () => {
	assert.deepEqual(C, cases());
});

it('정렬 6가지 (sort·-f·-r·-V·-n·-rn) 가 목록 5개 모두 GNU sort 와 같은 순서', () => {
	for (const k of Object.keys(LISTS)) for (const m of ['text', 'textF', 'textR', 'natural', 'number', 'numberR']) assert.deepEqual(C[k][m], R[k][m], `${k} ${m}`);
});

it('빈도가 uniq -c 와 같고, 두 목록 비교가 comm 과 같다 (순서는 우리가 처음 나온 순)', () => {
	for (const k of Object.keys(LISTS)) {
		const norm = (xs) => xs.map(([n, v]) => `${n}\t${v}`).sort(bytes);
		assert.deepEqual(norm(C[k].counts), norm(R[k].counts), k);
	}
	for (const op of Object.keys(R.sets)) assert.deepEqual([...C.sets[op]].sort(bytes), R.sets[op], op);
	assert.deepEqual(C.sets.onlyA, ['U-1001', 'U-1003']);
});

it('코드 포인트 순: 보충 문자(😀)가 U+FF01 뒤 (JS 기본 sort 는 앞)', () => {
	assert.deepEqual(L.sortLines(['！', '😀'], 'text'), ['！', '😀']);
	assert.deepEqual(['！', '😀'].sort(), ['😀', '！']);
});

it('줄 나누기·다듬기: CRLF, 끝 줄바꿈, 앞뒤 공백, 빈 줄', () => {
	assert.deepEqual(L.splitLines('a\r\nb\rc\n', { trim: false, dropEmpty: false }), ['a', 'b', 'c']);
	assert.deepEqual(L.splitLines(' a \n\n b\n\n', { trim: true, dropEmpty: true }), ['a', 'b']);
	assert.deepEqual(L.splitLines('\n', { trim: false, dropEmpty: false }), ['']);
	assert.deepEqual(L.splitLines('', { trim: false, dropEmpty: false }), []);
});

it('중복 제거·빈도·집합은 대소문자 무시도', () => {
	assert.deepEqual(L.unique(['b', 'a', 'B', 'a']), ['b', 'a', 'B']);
	assert.deepEqual(L.unique(['b', 'a', 'B', 'a'], true), ['b', 'a']);
	assert.deepEqual(L.counts(['x', 'y', 'X', 'y'], true), [
		{ value: 'x', count: 2, first: 0 },
		{ value: 'y', count: 2, first: 1 }
	]);
	assert.deepEqual(L.setOp(['A', 'b'], ['a', 'C'], 'both', true), ['A']);
	assert.deepEqual(L.setOp(['A', 'b'], ['a', 'C'], 'xor', true), ['b', 'C']);
	assert.deepEqual(L.setOp(['A', 'b', 'A'], ['a', 'C'], 'union'), ['A', 'b', 'a', 'C']);
});

it('한국어 정렬(Intl.Collator, 숫자 인식)과 길이 순', () => {
	assert.deepEqual(L.sortLines(['하나', '가나', '나무', '항목10', '항목9'], 'ko'), ['가나', '나무', '하나', '항목9', '항목10']);
	assert.deepEqual(L.sortLines(['ccc', 'a', '한글', 'bb'], 'length'), ['a', 'bb', '한글', 'ccc']);
	assert.deepEqual(L.sortLines(['b', 'a', 'c'], 'none', { reverse: true }), ['c', 'a', 'b']);
});

it('합치기: SQL IN 은 숫자만이면 따옴표 없이, 1000개 넘으면 OR 로 나눔 (Oracle ORA-01795), 작은따옴표 두 번', () => {
	assert.equal(L.joinLines(['1', '2', '-3.5'], 'sql'), 'IN (1, 2, -3.5)');
	assert.equal(L.joinLines(["O'Brien", '7'], 'sql'), "IN ('O''Brien', '7')");
	const many = L.joinLines(Array.from({ length: 2001 }, (_, i) => String(i)), 'sql');
	assert.equal(many.match(/col IN \(/g).length, 3);
	assert.match(many, /^\(col IN \(0, /);
	assert.equal(L.joinLines(['a"b', 'c'], 'json'), '["a\\"b","c"]');
	assert.equal(L.joinLines(['a', 'b'], 'quoted'), '"a", "b"');
	assert.equal(L.joinLines(['a', 'b'], 'comma'), 'a, b');
	assert.equal(L.joinLines(['a', 'b'], 'tab'), 'a\tb');
});

it('sort -n 의 숫자 읽기: 앞 공백·음수·소수, +·지수는 숫자가 아님', () => {
	assert.deepEqual(['  4', '-3', '2.5', 'abc', '+5', '1e3', '-0'].map(L.numPrefix), [4, -3, 2.5, 0, 0, 1, 0]);
});
