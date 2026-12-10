// jsonpath.ts: JSONPath 공식 적합성 시험(jsonpath-compliance-test-suite, BSD-2, fixtures/jsonpath/LICENSE) 전부
import { it } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as J from '../../src/lib/jsonpath.ts';
const { tests } = JSON.parse(fs.readFileSync(new URL('../fixtures/jsonpath/cts.json', import.meta.url), 'utf8'));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

it(`적합성 시험 ${tests.length}개 (그중 ${tests.filter((t) => t.invalid_selector).length}개는 문법 오류여야 함)`, () => {
	const fails = [];
	for (const t of tests) {
		let ok;
		try {
			const r = J.query(t.document, t.selector);
			const vals = r.map((n) => n.value), paths = r.map((n) => n.path);
			ok = !t.invalid_selector && (t.results ? t.results.some((res, i) => same(res, vals) && same(t.results_paths[i], paths)) : same(t.result, vals) && same(t.result_paths, paths));
		} catch (e) {
			ok = !!t.invalid_selector && e instanceof J.JsonPathError;
		}
		if (!ok) fails.push(`${t.name}: ${t.selector}`);
	}
	assert.deepEqual(fails, []);
	assert.ok(tests.length >= 700);
});

it('오류 위치와 정규화 경로', () => {
	assert.throws(() => J.query({}, '$[?@.a >'), (e) => e instanceof J.JsonPathError && e.pos === 8);
	assert.deepEqual(J.query({ "it's": [1] }, '$..*').map((n) => n.path), ["$['it\\'s']", "$['it\\'s'][0]"]);
});
