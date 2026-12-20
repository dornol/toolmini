import { it } from 'vitest';
// /openapi-diff 판정을 oasdiff v1.46.0 과 맞춘다 (tests/fixtures/openapi/oasdiff, make.sh·Docker 시험 openapi-oasdiff 가 만듦):
// 작은 명세에 바꾸기 하나씩(45쌍) → 가장 센 판정이 oasdiff 와 같거나, 아래 표에 적은 대로 일부러 다르다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { diffDocs } from '../../src/lib/openapi-diff.ts';
import { pairs, to31, to2 } from '../fixtures/openapi/oasdiff/gen.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../fixtures/openapi/oasdiff/${f}`, import.meta.url), 'utf8'));
const O30 = read('oasdiff-30.json');
const O31 = read('oasdiff-31.json');
const SEV = { info: 1, warning: 2, breaking: 3 };
const NAME = ['-', 'info', 'warning', 'breaking'];
const ours = (p) => NAME[diffDocs(p.before, p.after).changes.reduce((m, c) => Math.max(m, SEV[c.sev]), 0)];
const theirs = (o) => NAME[(o ?? []).reduce((m, c) => Math.max(m, c.level), 0)];

// 일부러 다르게 판정하는 것 (쌍 이름 → [우리, oasdiff])
const INTENDED = {
	// 예고·이름 바뀜은 알아 두어야 할 일: 한 단계 올려 보여 준다
	'op-deprecated': ['warning', 'info'],
	'op-deprecated-then-removed': ['warning', 'info'],
	'operation-id-changed': ['warning', 'info'], // 생성한 클라이언트의 메서드 이름이 바뀜
	'path-param-renamed': ['info', '-'],
	'response-prop-removed-optional': ['warning', 'info'],
	// 응답이 넓어지는 것: Jackson 기본 설정이면 받는 쪽이 깨지지 않으니 확인 필요(warning)로 (모르는 enum 값은 Jackson 도 실패해 메시지로 알림)
	'response-prop-became-optional': ['warning', 'breaking'],
	'response-became-nullable': ['warning', 'breaking'],
	'response-enum-value-added': ['warning', 'breaking'],
	'response-prop-format-widened': ['warning', 'breaking']
};

it('oasdiff 기준: 3.0 과 그것을 3.1 로 옮긴 명세의 결과가 같다', () => {
	assert.deepEqual(O31, O30);
	assert.equal(Object.keys(O30).length, pairs().length);
});

it('가장 센 판정이 oasdiff 와 같다 (일부러 다른 것은 표대로)', () => {
	const diff = [];
	for (const p of pairs()) {
		const got = ours(p);
		const want = theirs(O30[p.name]);
		const expect = INTENDED[p.name] ?? [want, want];
		assert.equal(expect[1], want, `${p.name}: 표의 oasdiff 판정이 기준과 다름`);
		if (got !== expect[0]) diff.push(`${p.name}: 우리 ${got} ≠ ${expect[0]} (oasdiff ${want})`);
	}
	assert.deepEqual(diff, []);
});

it('같은 바꾸기를 OpenAPI 3.1·Swagger 2.0 으로 써도 3.0 과 같은 변경을 찾는다', () => {
	const sig = (p) => diffDocs(p.before, p.after).changes.map((c) => `${c.sev}|${c.op}|${c.where}|${c.msg}`).sort();
	const A = pairs();
	for (const [conv, name] of [
		[to31, '3.1'],
		[to2, '2.0']
	]) {
		const B = pairs(conv);
		A.forEach((p, i) => assert.deepEqual(sig(B[i]), sig(p), `${name} ${p.name}`));
	}
});

it('고친 것: query 파라미터를 string 으로 넓히면 info, 본문이 선택이 되면 알림, 응답 미디어 타입이 바뀌면 breaking', () => {
	const get = (n) => diffDocs(...Object.values(pairs().find((p) => p.name === n)).slice(1)).changes.map((c) => `${c.sev}:${c.msg}`);
	assert.deepEqual(get('query-param-type-changed'), ['info:타입이 바뀜: integer → string']);
	assert.deepEqual(get('request-body-became-optional'), ['info:본문이 선택이 됨']);
	assert.deepEqual(get('response-media-type-removed'), ['breaking:미디어 타입이 바뀜: application/json → application/xml']);
	// JSON 본문에선 여전히 깨짐 (3 과 "3" 은 다름)
	assert.deepEqual(get('request-prop-type-changed'), ['breaking:타입이 바뀜: number → string']);
});
