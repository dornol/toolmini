import { it } from 'vitest';
// 큰 입력 훑기에서 찾은 것: 설정 변환의 중복 키 찾기(제곱 시간), JSON 중첩 한도(호출 스택), 실제 Chromium 에서 큰 입력 (tests/fixtures/bigui, make.sh·Docker 시험 bigui)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as CF from '../../src/lib/config.ts';
import { parseJson, formatJson, MAX_DEPTH } from '../../src/lib/json.ts';
import { parseJson as diffParseJson } from '../../src/lib/diff.ts';

const time = (f) => {
	const t = Date.now();
	const r = f();
	return [r, Date.now() - t];
};

it('YAML 한 맵에 키 1만6천 개·properties 1만6천 줄도 금방 (예전에는 중복 키 찾기가 제곱 시간: 1.2초·0.4초, 4배면 16배)', () => {
	// 절대 시간은 기계마다 다르므로(CI 는 느림) 4배 입력의 시간 비로 본다: 선형이면 약 4배, 제곱이면 16배. 가장 빠른 세 번 중 최솟값
	const best = (f) => Math.max(1, Math.min(...[0, 1, 2].map(() => time(f)[1])));
	const yaml = (n) => Array.from({ length: n }, (_, i) => `app${i}:\n  name: x${i}\n  nested:\n    deep: ${i}`).join('\n');
	const props = (n) => Array.from({ length: n }, (_, i) => `app.list[${i}].name=x${i}`).join('\n') + '\napp.list[3].name=again';
	const y = yaml(16000);
	const r = CF.parseYaml(y);
	assert.equal(r.docs[0].entries.length, 32000);
	const y4 = yaml(4000);
	const [ys, yl] = [best(() => CF.parseYaml(y4)), best(() => CF.parseYaml(y))];
	assert.ok(yl / ys < 9 && yl < 10000, `YAML 4천 ${ys}ms → 1만6천 ${yl}ms`);
	const p = props(16000);
	const p4 = props(4000);
	const [ps, pl] = [best(() => CF.parseProperties(p4)), best(() => CF.parseProperties(p))];
	assert.ok(pl / Math.max(ps, 5) < 9 && pl < 3000, `properties 4천 ${ps}ms → 1만6천 ${pl}ms`);
	const rp = CF.parseProperties(p);
	assert.equal(rp.docs[0].entries.length, 16000);
	assert.equal(rp.docs[0].entries[3].value, 'again');
	assert.deepEqual(rp.warnings, ['16001행: 키 app.list[3].name가 중복됩니다 — 뒤의 값이 이깁니다']);
});

it('YAML 중복 키 판정·줄 번호는 yaml 라이브러리 uniqueKeys 와 같다 (따옴표 키·흐름 맵·목록 안 맵·<< 두 번·여러 문서)', () => {
	const cases = [
		['a: 1\nb: 2\na: 3\n', 3], ['x:\n  y: 1\n  z: 2\n  y: 3\n', 4], ['a: {p: 1, p: 2}\n', 1], ['"a": 1\na: 2\n', 2], ['1: x\n"1": y\n', 2],
		['a: 1\n---\na: 2\nb: 1\nb: 2\n', 5], ['l:\n  - k: 1\n    k: 2\n', 3], ['<<: {a: 1}\n<<: {b: 2}\n', 2], ['a: &x 1\nb: *x\nb: 2\n', 3]
	];
	for (const [y, line] of cases) {
		assert.throws(() => CF.parseYaml(y), (e) => e.message === '중복된 키 — Spring Boot는 이 파일을 읽지 못합니다 (Map keys must be unique)' && e.line === line, y);
	}
	assert.equal(CF.parseYaml('k: 1\nK: 2\n').docs[0].entries.length, 2);
});

it('JSON 중첩은 1000겹까지 (Jackson 2.23 StreamReadConstraints 와 같은 경계: 1000 통과·1001 거부). 예전 한도 5000 은 보기 정렬에서 호출 스택을 넘음', () => {
	const deep = (n) => '['.repeat(n) + ']'.repeat(n);
	assert.equal(MAX_DEPTH, 1000);
	const r = parseJson(deep(1000));
	assert.doesNotThrow(() => formatJson(r.node, { indent: '  ', sortKeys: true, asciiOnly: false }));
	assert.throws(() => parseJson(deep(1001)), /중첩이 너무 깊습니다 \(1000단계 넘음/);
	assert.throws(() => parseJson('{"a":'.repeat(1000) + '[]' + '}'.repeat(1000)), /중첩이 너무 깊습니다/);
	assert.doesNotThrow(() => parseJson('{"a":'.repeat(999) + '[1]' + '}'.repeat(999)));
	assert.equal(diffParseJson(deep(1000)).ok, true);
	assert.deepEqual(diffParseJson(deep(1001)), { ok: false, error: '중첩이 너무 깊습니다 (1001단계, 1000단계까지)' });
});

it('실제 Chromium 에서 큰 입력: diff 2만 줄은 3000줄만 그리고 더 보기, JSON 16MB·1000겹, CSV 20만 행이 10초 안에, 페이지 오류 없이', () => {
	const R = JSON.parse(fs.readFileSync(new URL('../fixtures/bigui/results.json', import.meta.url), 'utf8'));
	for (const [k, v] of Object.entries(R)) if (k !== 'browser') assert.deepEqual([k, v.seconds, v.errors], [k, '<10', []]);
	assert.match(R['diff-reversed'].result, /^\+19999 −19999, 처음 그린 줄 3000, 더 보기 뒤 12000/);
	assert.match(R['diff-every4'].result, /^\+5000 −5000, 처음 그린 줄 3000, 더 보기 뒤 12000/);
	assert.equal(R['json-depth-1000'].result, 'ok');
	assert.match(R['json-depth-1001'].result, /중첩이 너무 깊습니다/);
	assert.equal(R['json-16mb'].result, 'ok');
	assert.equal(R['csv-200k'].result, '200000행 × 5열');
});
