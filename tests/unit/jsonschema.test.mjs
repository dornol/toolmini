import { it } from 'vitest';
// jsonschema.ts (/json 스키마 탭): 공식 JSON-Schema-Test-Suite(Draft 2020-12·7, 커밋 고정 suite/) 와 Python jsonschema 4.25 (cases.json·ref.json)
// suite 받기: sh tests/fixtures/jsonschema/fetch.sh, Python 기준: make.sh (Docker 시험 jsonschema 가 다시 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as S from '../../src/lib/jsonschema.ts';
import { cases } from '../fixtures/jsonschema/gen.mjs';

const FX = new URL('../fixtures/jsonschema/', import.meta.url);
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8'));
const compatible = (c, v) => !c || String(c).split(',').every((x) => (x.startsWith('<=') ? v <= +x.slice(2) : x.startsWith('=') ? v === +x.slice(1) : v >= +x));

// 지원하지 않는 것 (UI 에 알림이 뜸): 바깥 문서·URL·$id 기준 $ref, unevaluated*·$dynamic*, 국제화 도메인(IDNA A-label) 검사
const UNSUPPORTED = (g) => {
	const j = JSON.stringify(g.schema);
	return /"\$ref":"(?!#)|"\$id":"(?!#)|unevaluated|\$dynamic|\$recursive/.test(j) || /A-label|punycode/i.test(g.description);
};

for (const [ver, label] of [
	[2020, 'Draft 2020-12'],
	[7, 'Draft-07']
])
	it(`공식 시험 모음 ${label}: 지원하는 키워드 시험은 모두 맞음`, () => {
		let pass = 0, skipped = 0;
		const fails = [];
		for (const f of fs.readdirSync(new URL('suite/', FX)).filter((f) => f.endsWith('.json'))) {
			for (const g of read(`suite/${f}`).tests) {
				if (!compatible(g.compatibility, ver)) continue;
				if (UNSUPPORTED(g)) {
					skipped += g.tests.length;
					continue;
				}
				let schema = g.schema;
				if (ver === 7 && schema && typeof schema === 'object' && !schema.$schema) schema = { $schema: 'http://json-schema.org/draft-07/schema#', ...schema };
				for (const t of g.tests) {
					if (!compatible(t.compatibility, ver)) continue;
					// format-*.json 은 "annotation" 시험만 기본(검사 안 함), 나머지는 검사 켜고
					const assertFormat = f.startsWith('format-') && !/annotation/.test(g.description + t.description);
					const r = S.validate(schema, t.data, { assertFormat });
					if (r.valid === t.valid) pass++;
					else fails.push(`${f} · ${g.description} · ${t.description}`);
				}
			}
		}
		assert.deepEqual(fails, []);
		assert.ok(pass > 1000, `${pass}`);
		assert.ok(skipped < 80, `건너뛴 시험 ${skipped}`);
	});

it('Python jsonschema 와 같은 판정·같은 오류 위치, 만든 스키마는 Python 이 스키마로 받아들임', () => {
	const C = read('cases.json'), R = read('ref.json');
	assert.deepEqual(C, JSON.parse(JSON.stringify(cases())));
	let n = 0;
	for (const [k, v] of Object.entries(C.inferred))
		v.results.forEach((x, i) => {
			n++;
			assert.deepEqual([x.valid, x.paths], [R.inferred[k][i].valid, R.inferred[k][i].paths], `${k} ${i}`);
			assert.equal(R.inferred[k][i].draft, v.schema.$schema.includes('draft-07') ? 'Draft7Validator' : 'Draft202012Validator');
		});
	C.hand.forEach((h, j) => h.results.forEach((x, i) => (n++, assert.deepEqual([x.valid, x.paths], [R.hand[j][i].valid, R.hand[j][i].paths], `hand ${j} ${i}`))));
	assert.equal(n, 35);
	// 예시 그 자체는 만든 스키마에 맞아야 한다
	for (const k of Object.keys(C.inferred)) assert.equal(C.inferred[k].results[0].valid || k === 'orderLoose', true);
});

it('예시 → 스키마: 타입 합치기·required·format·배열 항목 합치기', () => {
	const s = S.inferSchema({ a: 1, b: [{ x: 1 }, { x: 2.5, y: 'z' }], c: null, d: '2026-01-02', e: 'x@y.co' });
	assert.equal(s.$schema, 'https://json-schema.org/draft/2020-12/schema');
	assert.deepEqual(s.required, ['a', 'b', 'c', 'd', 'e']);
	assert.equal(s.additionalProperties, false);
	assert.deepEqual(s.properties.a, { type: 'integer' });
	assert.deepEqual(s.properties.b.items.properties.x, { type: 'number' });
	assert.deepEqual(s.properties.b.items.required, ['x']);
	assert.deepEqual(s.properties.c, { type: 'null' });
	assert.equal(s.properties.d.format, 'date');
	assert.equal(s.properties.e.format, 'email');
	assert.deepEqual(S.inferSchema([1, 'a', null]).items.type, ['integer', 'null', 'string']);
	assert.equal(S.inferSchema({}, { ...S.DEFAULT_INFER, draft: '07' }).$schema, 'http://json-schema.org/draft-07/schema#');
	assert.equal(S.inferSchema(['x'], { ...S.DEFAULT_INFER, formats: false }).items.format, undefined);
});

it('오류 문구·위치·알림', () => {
	const r = S.validate({ type: 'object', properties: { port: { type: 'integer', maximum: 65535 } }, required: ['name'] }, { port: 70000 });
	assert.deepEqual(
		r.errors.map((e) => [e.path, e.keyword, e.message]),
		[
			['', 'required', '필수 속성 "name" 가 없습니다'],
			['/port', 'maximum', '65535 이하여야 합니다']
		]
	);
	assert.equal(r.errors[1].schemaPath, '#/properties/port/maximum');
	assert.match(S.validate({ $ref: 'other.json#/x' }, 1).notes[0], /바깥 \$ref/);
	assert.match(S.validate({ unevaluatedProperties: false }, {}).notes[0], /지원하지 않아/);
	assert.match(S.validate({ tyep: 'string' }, 1).notes[0], /모르는 키워드.*tyep/);
	assert.throws(() => S.validate({ $ref: '#/$defs/nope' }, 1), /가리키는 곳이 없습니다/);
	assert.throws(() => S.validate({ $defs: { a: { $ref: '#/$defs/a' } }, $ref: '#/$defs/a' }, 1), /끝없이/);
	// 2020-12 기본: format 은 검사하지 않음
	assert.equal(S.validate({ format: 'email' }, 'nope').valid, true);
	assert.equal(S.validate({ format: 'email' }, 'nope', { assertFormat: true }).valid, false);
	assert.equal(S.validate({ type: 'string', maxLength: 2 }, '😀😀').valid, true);
	assert.equal(S.validate({ multipleOf: 0.01 }, 19.99).valid, true);
	assert.equal(S.validate({ multipleOf: 0.01 }, 19.999).valid, false);
});
