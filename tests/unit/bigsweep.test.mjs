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
	for (const [k, v] of Object.entries(R)) if (k !== 'browser' && k !== 'bigtextPages') assert.deepEqual([k, v.seconds, v.errors], [k, '<10', []]);
	assert.match(R['diff-reversed'].result, /^\+19999 −19999, 처음 그린 줄 3000, 더 보기 뒤 12000/);
	assert.match(R['diff-every4'].result, /^\+5000 −5000, 처음 그린 줄 3000, 더 보기 뒤 12000/);
	assert.equal(R['json-depth-1000'].result, 'ok');
	assert.match(R['json-depth-1001'].result, /중첩이 너무 깊습니다/);
	assert.equal(R['json-16mb'].result, 'ok');
	assert.equal(R['csv-200k'].result, '200000행 × 5열');
});

it('JSON Schema uniqueItems: 8만 개도 금방 (예전 짝마다 비교는 2만 개 4.6초·8만 개 76초), 같다는 판정·알리는 짝은 그대로', async () => {
	const S = await import('../../src/lib/jsonschema.ts');
	const best = (f) => Math.max(1, Math.min(...[0, 1, 2].map(() => time(f)[1])));
	const arr = (n) => Array.from({ length: n }, (_, i) => ({ id: i, t: ['a'], o: { y: 1, x: i } }));
	const big = [...arr(80000), { o: { x: 7, y: 1 }, t: ['a'], id: 7 }];
	const [r, ms] = time(() => S.validate({ uniqueItems: true }, big));
	assert.deepEqual(r.errors.map((e) => e.message), ['7번째와 80000번째 항목이 같습니다']);
	assert.ok(ms < 3000, `${ms}ms`);
	const a4 = arr(20000);
	const a16 = arr(80000);
	const [s, l] = [best(() => S.validate({ uniqueItems: true }, a4)), best(() => S.validate({ uniqueItems: true }, a16))];
	assert.ok(l / s < 9, `2만 ${s}ms → 8만 ${l}ms`);
	// jsonEqual 과 같은 판정: 1 과 1.0 같음, true 와 1 다름, 0 과 -0 같음, 키 순서 무관, 배열 순서는 따짐. 짝은 가장 앞 i 와 그 다음 같은 j
	const msg = (v) => S.validate({ uniqueItems: true }, v).errors.map((e) => e.message);
	assert.deepEqual(msg([1, 1.0]), ['0번째와 1번째 항목이 같습니다']);
	assert.deepEqual(msg([true, 1, '1', null, [1, 2], [2, 1], { a: 1, b: 2 }]), []);
	assert.deepEqual(msg([0, -0]), ['0번째와 1번째 항목이 같습니다']);
	assert.deepEqual(msg([{ a: 1, b: [null] }, { b: [null], a: 1 }]), ['0번째와 1번째 항목이 같습니다']);
	assert.deepEqual(msg(['x', 'b', 'b', 'x']), ['0번째와 3번째 항목이 같습니다']);
	for (const v of [[1, 2, 3], ['a', 'b', 'a'], [{ a: 1 }, { a: 2 }, { a: 1 }], [[1], [1, 1], [1]]]) {
		const pairs = v.flatMap((x, i) => v.slice(i + 1).map((y, k) => [i, i + 1 + k, S.jsonEqual(x, y)]));
		assert.equal(msg(v).length > 0, pairs.some((p) => p[2]), JSON.stringify(v));
	}
});

it('JSON Schema $ref: 값이 깊은 재귀(200겹)는 검사하고, 스키마만 도는 고리는 바로, 너무 깊으면 호출 스택 전에 같은 말로 멈춤', async () => {
	const S = await import('../../src/lib/jsonschema.ts');
	const rec = { $ref: '#/$defs/n', $defs: { n: { anyOf: [{ type: 'integer' }, { type: 'array', items: { $ref: '#/$defs/n' } }] } } };
	const nest = (d, leaf) => { let v = leaf; for (let i = 0; i < d; i++) v = [v]; return v; };
	// 예전에는 $ref 200번이면 「끝없이 돈다」로 잘못 알렸다
	assert.deepEqual(S.validate(rec, nest(240, 0)).errors, []);
	assert.equal(S.validate(rec, nest(240, 'x')).errors.length, 1);
	const tree = { $ref: '#/$defs/p', $defs: { p: { type: 'object', properties: { c: { $ref: '#/$defs/p' } } } } };
	let o = {};
	for (let i = 0; i < 240; i++) o = { c: o };
	assert.deepEqual(S.validate(tree, o).errors, []);
	assert.throws(() => S.validate(rec, nest(1000, 0)), /250단계 넘게/);
	assert.throws(() => S.validate({ $ref: '#/$defs/a', $defs: { a: { $ref: '#/$defs/b' }, b: { $ref: '#/$defs/a' } } }, 1), /끝없이 돌고/);
	assert.throws(() => S.validate({ $ref: '#/$defs/a', $defs: { a: { allOf: [{ $ref: '#/$defs/a' }] } } }, { x: [1] }), /끝없이 돌고/);
	assert.throws(() => S.validate({ $ref: '#/$defs/a', $defs: { a: { anyOf: [{ $ref: '#/$defs/a' }] } } }, [1]), /끝없이 돌고/);
	// 같은 원시값이 여러 자리에 있어도 고리가 아니다
	assert.equal(S.validate({ items: { $ref: '#/$defs/n' }, $defs: { n: { anyOf: [{ const: 1 }, { type: 'array', items: { $ref: '#/$defs/n' } }] } } }, [1, [1, [1]], 1]).errors.length, 0);
	// 뿌리를 가리키는 재귀로 2만 겹도 호출 스택 전에 멈춤
	assert.throws(() => S.validate({ items: { $ref: '#' } }, nest(20000, 0)), /250단계 넘게/);
});

it('XML·TOML 깊은 중첩: 1000단계까지는 되고 넘으면 줄·칸이 있는 오류 (예전에는 5000겹에서 RangeError), libxml2 한도 256 을 넘으면 알림', async () => {
	const X = await import('../../src/lib/xmldoc.ts');
	const T = await import('../../src/lib/toml.ts');
	const xml = (d) => '<a>'.repeat(d) + '</a>'.repeat(d);
	assert.deepEqual(X.parseXml(xml(256)).notes, []);
	assert.match(X.parseXml(xml(257)).notes.join(), /257단계.*256단계/);
	const d1000 = X.parseXml(xml(1000));
	assert.equal(d1000.stats.depth, 1000);
	assert.ok(X.writeXml(d1000, { indent: '  ' }).length > 1000);
	assert.ok(X.xmlToJson(xml(1000)).a);
	for (const d of [1001, 100000]) {
		const e = (() => { try { X.parseXml(xml(d)); } catch (e) { return e; } })();
		assert.ok(e instanceof X.XmlError, String(e));
		assert.equal(e.line, 1);
		assert.equal(e.col, 3001);
		assert.match(e.message, /1000단계 넘음/);
	}
	assert.equal(T.MAX_NEST, 1000);
	assert.ok(T.parseToml('a = ' + '['.repeat(1000) + ']'.repeat(1000)).a);
	assert.ok(T.parseToml('a = ' + '{b='.repeat(500) + '[1]' + '}'.repeat(500) + '\nb = [' + '['.repeat(999) + ']'.repeat(999) + ']').b);
	for (const s of ['a = ' + '['.repeat(1001) + ']'.repeat(1001), 'a = ' + '{b='.repeat(100000) + '1' + '}'.repeat(100000), 'a = [' + '{b=['.repeat(501) + ']}'.repeat(501) + ']'])
		assert.throws(() => T.parseToml(s), (e) => e instanceof T.TomlError && /1000단계 넘음/.test(e.message));
});

it('큰 입력 Chromium 결과 (tests/fixtures/bigui/results.json): XML 8MB·붙여 넣기·JSON Schema·TOML 10만 줄도 10초 안 (1만 줄 넘으면 입력칸 대신 요약), 페이지 오류 없음, 한도는 알아볼 수 있는 말로', () => {
	const r = JSON.parse(fs.readFileSync('tests/fixtures/bigui/results.json', 'utf8'));
	for (const [k, v] of Object.entries(r)) if (k !== 'browser' && k !== 'bigtextPages') assert.ok(v.seconds === '<10' && !v.errors.length && !String(v.result).startsWith('timeout'), `${k}: ${JSON.stringify(v)}`);
	assert.match(r['xml-8mb'].result, /요소 480001개.*큰 입력 · 8\.4MB · 80,000줄, 입력칸 감춤/);
	// 실제 붙여 넣기(Ctrl+A 뒤 ClipboardEvent)도 입력칸에 그리기 전에 받아 요약으로, 비우기·고치기 단추
	assert.match(r['xml-paste-8mb'].result, /요소 480001개 .* \/ 큰 입력 · 8\.4MB · 80,001줄, 입력칸 감춤 \/ 비우기 뒤 입력칸 보임 값 0글자 \/ 고치기 뒤 입력칸 보임, 요약 0개$/);
	assert.equal(r['toml-100k-lines'].result, '출력 3.3MB');
	assert.equal(r['xml-xpath-20k'].result, '2857개, 그린 항목 500');
	assert.match(r['xml-depth-100k'].result, /1000단계 넘음/);
	assert.equal(r['schema-unique-80k'].result, '오류 1개, 그린 줄 1');
	assert.equal(r['schema-80k-errors'].result, '오류 80000개, 그린 줄 500, 앞 500개만');
	assert.match(r['schema-ref-depth-1000'].result, /250단계/);
	assert.match(r['toml-depth-1001'].result, /1000단계 넘음/);
});

it('긴 글을 붙여 넣을 만한 입력칸은 모두 큰 입력 요약으로 (bigui: 페이지마다 보이는 칸에 2만 줄 → 요약으로 바뀐 칸/보이는 칸, 3초 넘은 칸·페이지 오류 없음)', () => {
	const r = JSON.parse(fs.readFileSync('tests/fixtures/bigui/results.json', 'utf8'));
	// Chromium textarea 는 2만 줄만으로 1.4초 넘게 멈춰서 (Firefox·WebKit 은 빠름) 로그·설정·덤프를 붙여 넣는 칸은 BigText 를 쓴다
	const want = { '/text': 1, '/text#길이 · 바이트': 1, '/text#목록 비교 · 정렬': 2, '/json': 1, '/xml': 1, '/yaml': 1, '/diff': 2, '/accesslog': 1, '/applog': 1, '/gclog': 1, '/hserr': 1, '/stacktrace': 1, '/spring-startup': 1, '/build': 1, '/k8s': 1, '/mask': 3, '/csv': 1, '/base64': 2, '/hash': 1, '/regex': 1, '/sql': 1, '/explain': 1, '/heap-histo': 2, '/metrics': 1, '/openapi-diff': 2 };
	assert.deepEqual(r.bigtextPages, Object.fromEntries(Object.entries(want).map(([k, n]) => [k, `${n}/${n}`])));
	// 결과 목록과 실제 소스가 어긋나지 않게: 각 페이지가 BigText 를 쓰고, 목록 밖 페이지에서 새로 쓰면 여기 넣으라고 알린다
	const users = fs.globSync('src/routes/**/*.svelte').filter((f) => fs.readFileSync(f, 'utf8').includes('<BigText')).map((f) => '/' + f.split('/')[2]);
	assert.deepEqual([...new Set(users)].sort(), [...new Set(Object.keys(want).map((k) => k.split('#')[0]))].sort());
});

it('한도 문구의 숫자 = 실제 라이브러리에서 잰 한도 (tests/fixtures/limits: libxml2 2.14 기본·huge, Python 3.13 tomllib·jsonschema 4.26)', async () => {
	const L = JSON.parse(fs.readFileSync('tests/fixtures/limits/limits.json', 'utf8'));
	assert.match(L.versions.libxml2, /^2\.1[4-9]\./);
	assert.match(L.errors.libxml2_default, new RegExp(`Excessive depth in document: ${L.libxml2_default}`));
	assert.match(L.errors.libxml2_huge, new RegExp(`Excessive depth in document: ${L.libxml2_huge}`));
	assert.match(L.errors.tomllib_array, /RecursionError/);
	assert.match(L.errors.jsonschema_ref, /RecursionError/);
	const X = await import('../../src/lib/xmldoc.ts');
	const S = await import('../../src/lib/jsonschema.ts');
	const xml = (d) => '<a>'.repeat(d) + '</a>'.repeat(d);
	// XML: libxml2 기본 한도까지는 알림 없고 하나 넘으면 알림, 오류 문구의 두 숫자
	assert.deepEqual(X.parseXml(xml(L.libxml2_default)).notes, []);
	assert.match(X.parseXml(xml(L.libxml2_default + 1)).notes[0], new RegExp(`기본 한도 ${L.libxml2_default}단계.*${L.libxml2_huge} 까지`));
	assert.throws(() => X.parseXml(xml(X.MAX_XML_DEPTH + 1)), new RegExp(`기본 ${L.libxml2_default}, XML_PARSE_HUGE 로 ${L.libxml2_huge} 에서`));
	// Python 은 호출 스택(1000 프레임)에 걸리는 한도라 「약 N」: 10단계 안
	const about = (re, s) => +re.exec(s)[1];
	const nest = (d) => { let v = 0; for (let i = 0; i < d; i++) v = [v]; return v; };
	const msg = (() => { try { S.validate({ $ref: '#/$defs/n', $defs: { n: { anyOf: [{ type: 'integer' }, { type: 'array', items: { $ref: '#/$defs/n' } }] } } }, nest(1000)); } catch (e) { return e.message; } })();
	assert.ok(Math.abs(about(/jsonschema 4\.26 은 약 (\d+)단계/, msg) - L.jsonschema_ref) <= 10, `${msg} / ${L.jsonschema_ref}`);
	const readme = fs.readFileSync('README.md', 'utf8');
	assert.ok(Math.abs(about(/Python jsonschema 는 약 (\d+)단계/, readme) - L.jsonschema_ref) <= 10);
	assert.ok(Math.abs(about(/tomllib 은 약 (\d+)단계/, readme) - L.tomllib_array) <= 10);
	assert.match(readme, new RegExp(`libxml2 는 기본 ${L.libxml2_default}·huge ${L.libxml2_huge}`));
	const toml = fs.readFileSync('src/lib/toml.ts', 'utf8');
	assert.ok(Math.abs(about(/tomllib 은 배열 약 (\d+)겹/, toml) - L.tomllib_array) <= 10);
	assert.ok(Math.abs(about(/인라인 표 약 (\d+)겹/, toml) - L.tomllib_inline) <= 10);
});
