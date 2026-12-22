import { it } from 'vitest';
// /xml 을 libxml2(lxml 6.0)·xmltodict 0.14 와 맞춘다 (tests/fixtures/xml: gen.mjs 가 cases.json, make.sh·Docker 시험 xml 이 ref.json)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cases, DOCS, BAD } from '../fixtures/xml/gen.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../fixtures/xml/${f}`, import.meta.url), 'utf8'));
const C = read('cases.json');
const R = read('ref.json');

it('저장한 cases.json 이 지금 코드의 출력과 같다', () => {
	assert.deepEqual(C, cases());
});

it(`잘 짜인 문서 ${Object.keys(DOCS).length}개: libxml2 도 받고, 정렬·압축한 결과가 원문과 같은 문서 (공백 노드를 뺀 C14N)`, () => {
	for (const [k, r] of Object.entries(R.docs)) {
		assert.deepEqual(r.parse, { ok: true }, k);
		assert.equal(r.pretty, true, `${k} 정렬`);
		assert.equal(r.minified, true, `${k} 압축`);
	}
});

it('XML → JSON 이 xmltodict.parse 와 같다 (DTD 엔티티만 다름: 우리는 &co; 를 그대로 두고 expat 은 버린다)', () => {
	for (const [k, r] of Object.entries(R.docs)) {
		if (k === 'doctype') {
			assert.deepEqual(r.xmltodict, { r: '& friends' });
			assert.deepEqual(C.docs[k].json, { r: '&co; & friends' });
			continue;
		}
		assert.deepEqual(C.docs[k].json, r.xmltodict, k);
	}
});

it(`잘못된 문서 ${Object.keys(BAD).length}개: libxml2 도 거부하고 오류 줄이 같다`, () => {
	for (const [k, r] of Object.entries(R.bad)) {
		assert.equal(r.ok, false, k);
		assert.ok(C.bad[k].error, `${k}: 우리는 받음`);
		assert.equal(C.bad[k].line, r.line, `${k}: ${C.bad[k].error} / libxml2: ${r.msg}`);
	}
});

it('JSON → XML 이 xmltodict.unparse 와 글자까지 같다 (정렬·한 줄 모두)', () => {
	for (const [k, r] of Object.entries(R.jsons)) {
		assert.equal(C.jsons[k].pretty, r.pretty, `${k} 정렬`);
		assert.equal(C.jsons[k].flat, r.flat, `${k} 한 줄`);
		assert.equal(r.roundtrip, true, k);
	}
});
