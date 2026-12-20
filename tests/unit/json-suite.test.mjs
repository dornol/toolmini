import { it } from 'vitest';
// json.ts 파서·포매터를 JSONTestSuite(nst, MIT, tests/fixtures/json/JSONTestSuite) 와 Python json(ref-python.json, make.sh 로 다시 만듦) 으로 본다.
// 파일은 화면이 파일을 여는 방식(File.text() = UTF-8, 깨진 바이트는 U+FFFD, BOM 제거)과 같이 읽는다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as J from '../../src/lib/json.ts';

const FX = new URL('../fixtures/json/', import.meta.url);
const DIR = new URL('JSONTestSuite/test_parsing/', FX).pathname; // 파일 이름에 # 이 있어 URL 로 잇지 않는다
const FILES = fs.readdirSync(DIR).sort();
const text = (f) => new TextDecoder().decode(fs.readFileSync(path.join(DIR, f)));
const REF = JSON.parse(fs.readFileSync(new URL('ref-python.json', FX), 'utf8'));
const canon = (n) => (n.t === 'obj' ? { o: n.entries.map(([k, v]) => [k, canon(v)]) } : n.t === 'arr' ? { a: n.items.map(canon) } : n.t === 'str' ? { s: n.v } : n.t === 'num' ? { n: n.raw } : n.t === 'null' ? null : n.v);
const tryParse = (s) => {
	try {
		return J.parseJson(s);
	} catch (e) {
		if (!(e instanceof J.JsonError)) throw e;
		return null;
	}
};

it('y_ 는 모두 받고 n_ 는 모두 거부한다 (깨지지 않고 JsonError 로)', () => {
	assert.equal(FILES.length, 318);
	const wrong = FILES.filter((f) => (f.startsWith('y_') && !tryParse(text(f))) || (f.startsWith('n_') && tryParse(text(f))));
	assert.deepEqual(wrong, []);
});

it('i_(구현 재량): UTF-16 파일만 거부, 큰 수·외로운 surrogate·깨진 UTF-8 은 받는다', () => {
	const rejected = FILES.filter((f) => f.startsWith('i_') && !tryParse(text(f)));
	assert.deepEqual(rejected, ['i_string_UTF-16LE_with_BOM.json', 'i_string_utf16BE_no_BOM.json', 'i_string_utf16LE_no_BOM.json']);
	// 큰 수는 원문 그대로 두고 "JS 숫자로 바꾸면 달라지는 수" 로 센다
	const r = J.parseJson(text('i_number_very_big_negative_int.json'));
	assert.equal(r.unsafeNumbers, 1);
	assert.match(J.formatJson(r.node, { indent: '', sortKeys: false, asciiOnly: false }), /^\[-237462374673276894279832749832423479823246327846\]$/);
});

it('y_ 를 읽은 값이 Python json 과 같다 (문자열 이스케이프·surrogate·숫자 원문·중복 키)', () => {
	const ys = FILES.filter((f) => f.startsWith('y_'));
	assert.equal(Object.keys(REF).length, ys.length);
	for (const f of ys) assert.deepEqual(canon(J.parseJson(text(f)).node), REF[f], f);
});

it('포맷한 결과를 다시 읽으면 같은 값 (들여쓰기·압축·키 정렬·ASCII 만), JSON.parse 로도 같은 값', () => {
	const opts = [
		{ indent: '  ', sortKeys: false, asciiOnly: false },
		{ indent: '', sortKeys: false, asciiOnly: true },
		{ indent: '\t', sortKeys: true, asciiOnly: true }
	];
	for (const f of FILES.filter((x) => x.startsWith('y_') || (x.startsWith('i_') && tryParse(text(x))))) {
		const node = J.parseJson(text(f)).node;
		for (const o of opts) {
			const out = J.formatJson(node, o);
			if (o.asciiOnly) assert.ok(/^[\x00-\x7e]*$/.test(out), `${f} ASCII 만`);
			const back = canon(J.parseJson(out).node);
			if (!o.sortKeys) assert.deepEqual(back, canon(node), `${f} ${JSON.stringify(o)}`);
			if (!J.parseJson(text(f)).duplicates.length) assert.equal(sortDeep(JSON.parse(out)), sortDeep(JSON.parse(text(f).replace(/^﻿/, ''))), `${f} JSON.parse`);
		}
	}
});

function sortDeep(v) {
	const s = (x) => (Array.isArray(x) ? x.map(s) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, s(x[k])])) : x);
	return JSON.stringify(s(v));
}

it('아주 긴 수(400자 넘게)도 받고 원문 그대로 둔다 — Python json·JSON.parse 처럼', () => {
	for (const raw of ['9'.repeat(500), '-1.' + '5'.repeat(450), '1e' + '1'.repeat(420), '0.' + '0'.repeat(1000) + '1']) {
		const s = `[${raw}, 1]`;
		JSON.parse(s);
		const r = J.parseJson(s);
		assert.equal(J.formatJson(r.node, { indent: '', sortKeys: false, asciiOnly: false }), `[${raw},1]`);
	}
	assert.throws(() => J.parseJson('[' + '1'.repeat(500) + 'x]'), J.JsonError);
	assert.throws(() => J.parseJson('[0' + '1'.repeat(500) + ']'), /앞에 0/);
});
