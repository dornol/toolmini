import { it } from 'vitest';
// toml.ts (/yaml 의 TOML): 공식 toml-test 의 TOML 1.0 시험 모음 전부(suite/, 커밋 고정)와 Python 3.13 tomllib (cases.json·ref.json)
// suite 받기: sh tests/fixtures/toml/fetch.sh, tomllib 기준: make.sh (Docker 시험 toml 이 다시 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from '../../src/lib/toml.ts';
import { cases, VALUES } from '../fixtures/toml/gen.mjs';

const FX = new URL('../fixtures/toml/', import.meta.url);
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8'));

// toml-test 와 tomllib 는 날짜·실수를 다르게 적는다 (1979-05-27 07:32:00Z ↔ 1979-05-27T07:32:00+00:00, 72 ↔ 72.0): 뜻으로 비교
const normDate = (s) =>
	s
		.replace(/^(\d{4}-\d\d-\d\d)[Tt ]/, '$1T')
		.replace(/[zZ]$|\+00:00$/, 'Z')
		.replace(/\.(\d*?)0+(?=$|[Z+-])/, (m, d) => (d ? '.' + d : ''));
function same(a, b) {
	if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
	if (a && typeof a.type === 'string' && typeof a.value === 'string' && Object.keys(a).length === 2) {
		if (!b || a.type !== b.type) return false;
		if (a.type === 'float') {
			const x = +a.value.replace('inf', 'Infinity'), y = +b.value.replace('inf', 'Infinity');
			return (Number.isNaN(x) && Number.isNaN(y)) || Object.is(x, y);
		}
		return /date|time/.test(a.type) ? normDate(a.value) === normDate(b.value) : a.value === b.value;
	}
	if (a && typeof a === 'object') {
		const ka = Object.keys(a).sort();
		return !!b && typeof b === 'object' && JSON.stringify(ka) === JSON.stringify(Object.keys(b).sort()) && ka.every((k) => same(a[k], b[k]));
	}
	return a === b;
}

it('toml-test 의 TOML 1.0 시험 모음: 맞는 문서는 같은 값, 틀린 문서는 모두 거부', () => {
	const files = fs.readFileSync(new URL('suite/files.txt', FX), 'utf8').split('\n').filter((f) => f.endsWith('.toml'));
	const fails = [];
	let valid = 0, invalid = 0;
	for (const f of files) {
		const raw = fs.readFileSync(new URL(`suite/${f}`, FX));
		let text;
		try {
			text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
		} catch {
			// UTF-8 이 아닌 파일: 페이지에서는 입력 자체가 글이라 생기지 않음
			if (!f.startsWith('invalid/')) fails.push(`${f}: UTF-8 이 아님`);
			continue;
		}
		let got, err;
		try {
			got = T.tagged(T.parseToml(text));
		} catch (e) {
			err = e;
		}
		if (f.startsWith('invalid/')) {
			invalid++;
			if (!err) fails.push(`${f}: 받아들임`);
			else assert.ok(err instanceof T.TomlError && err.line >= 1, f);
		} else {
			valid++;
			if (err) fails.push(`${f}: ${err.message}`);
			else if (!same(read(`suite/${f.replace(/\.toml$/, '.json')}`), got)) fails.push(`${f}: 값이 다름`);
		}
	}
	assert.deepEqual(fails, []);
	assert.ok(valid > 200 && invalid > 400, `${valid} ${invalid}`);
});

it('Python tomllib 와 같음: 우리가 쓴 TOML 을 읽으면 원래 값, 같은 문서를 같은 값으로, 망가진 문서는 같은 줄에서 오류', () => {
	const C = read('cases.json'), R = read('ref.json');
	assert.deepEqual(C, JSON.parse(JSON.stringify(cases())));
	for (const [k, v] of Object.entries(VALUES)) {
		// -0 은 -0.0 으로 써서 부호가 남는다 (tomllib 도 -0.0 으로 읽음): 부호까지 비교
		const want = structuredClone(v);
		assert.deepEqual(R.written[k], want, k);
		assert.deepEqual(T.toPlain(T.parseToml(C.written[k].text)), want, k);
		assert.deepEqual(C.written[k].notes, []);
	}
	for (const k of Object.keys(C.read)) assert.ok(same(C.read[k].value, R.read[k]), k);
	for (const [k, b] of Object.entries(C.bad)) {
		// tomllib 는 64비트를 넘는 정수도 받는다 (TOML 1.0 은 오류여야 한다고 적음): 우리는 명세를 따른다
		if (k === 'overflow') {
			assert.equal(R.bad[k].line, null);
			assert.equal(b.line, 1);
			continue;
		}
		assert.equal(b.line, R.bad[k].line, `${k}: ${b.message} / ${R.bad[k].message}`);
	}
});

it('오류 문구 (줄·칸과 까닭)', () => {
	const msg = (s) => {
		try {
			T.parseToml(s);
		} catch (e) {
			return e.message;
		}
	};
	assert.equal(msg('a = 1\na = 2'), '2줄 1칸: 키 "a" 를 두 번 정의했습니다');
	assert.equal(msg('[a]\n[a]'), '2줄 1칸: [a] 표를 두 번 정의했습니다');
	assert.match(msg('a = hello'), /1줄 5칸: 값으로 읽을 수 없습니다: hello \(문자열이면 따옴표로/);
	assert.match(msg('a = { b = 1,\n c = 2 }'), /한 줄에 써야 합니다/);
	assert.match(msg('a = 2026-02-30'), /2026-02 에는 30일이 없습니다/);
	assert.match(msg('x = "a\\qb"'), /알 수 없는 이스케이프 \\q/);
	assert.match(msg('a = 9223372036854775808'), /64비트 범위/);
	assert.match(msg('[fruit]\napple.color = 1\n[fruit.apple]'), /3줄 1칸: \[fruit\.apple\] 표를 두 번/);
});

it('쓰기: 키 따옴표, 표·표 배열 순서, null 은 빼고 알림, 맨 바깥이 표가 아니면 오류, 큰 정수·실수', () => {
	assert.equal(T.stringifyToml({ a: 1, 'b.c': 'x', t: { y: [1, 2] }, list: [{ n: 1 }, { n: 2 }] }).text, 'a = 1\n"b.c" = "x"\n\n[t]\ny = [1, 2]\n\n[[list]]\nn = 1\n\n[[list]]\nn = 2\n');
	assert.equal(T.stringifyToml({ a: { b: { c: 1 } } }).text, '[a.b]\nc = 1\n');
	assert.deepEqual(T.stringifyToml({ a: null, b: [1, null] }).notes, ['a: TOML 에는 null 이 없어 뺐습니다', 'b[1]: TOML 에는 null 이 없어 뺐습니다']);
	assert.throws(() => T.stringifyToml([1]), /맨 바깥은 표/);
	assert.equal(T.stringifyToml({ f: 1.5, g: 1e300, n: NaN, i: Infinity, z: -0, b: 12345678901234567890n }).text, 'f = 1.5\ng = 1e300\nn = nan\ni = inf\nz = -0.0\nb = 12345678901234567890\n');
	// 읽어서 다시 쓰면 같은 값 (날짜·정수 그대로)
	const doc = T.parseToml('d = 1979-05-27T07:32:00Z\nbig = 9223372036854775807\n[[x]]\ny = 1.5\n');
	assert.deepEqual(T.tagged(T.parseToml(T.stringifyToml(doc).text)), T.tagged(doc));
	assert.deepEqual(T.toPlain(doc), { d: '1979-05-27T07:32:00Z', big: '9223372036854775807', x: [{ y: 1.5 }] });
});

it('/yaml 에 이어 붙임: TOML 감지, 평탄한 키(점 든 키는 [키]), TOML 로 쓰기, 오류 줄', async () => {
	const C = await import('../../src/lib/config.ts');
	const doc = '# 앱 설정\ntitle = "toolmini"\n[server]\nport = 8080\nhosts = ["a", "b"]\n[server."x.y"]\nz = 1.5\n[[users]]\nname = "kim"\n';
	assert.equal(C.detect(doc), 'toml');
	assert.equal(C.detect('a = "x"\nb = 1\n'), 'toml');
	assert.equal(C.detect('server.port=8080\nspring.application.name=x\n'), 'properties');
	assert.equal(C.detect('server:\n  port: 8080\n'), 'yaml');
	assert.equal(C.detect('A=1\nB=2\n'), 'env');
	const r = C.parseAny(doc, 'toml');
	assert.deepEqual(
		r.docs[0].entries.map((e) => [e.key, e.value]),
		[
			['title', 'toolmini'],
			['server.port', '8080'],
			['server.hosts[0]', 'a'],
			['server.hosts[1]', 'b'],
			['server[x.y].z', '1.5'],
			['users[0].name', 'kim']
		]
	);
	assert.equal(C.toProperties(r.docs, true), 'title=toolmini\nserver.port=8080\nserver.hosts[0]=a\nserver.hosts[1]=b\nserver[x.y].z=1.5\nusers[0].name=kim');
	const y = C.parseAny('spring:\n  application:\n    name: app\nserver:\n  port: 8080\n  ssl:\n    enabled: on\n---\nx: 1\n', 'yaml');
	const t = C.toToml(y.docs);
	assert.equal(t.text, '[spring.application]\nname = "app"\n\n[server]\nport = 8080\n\n[server.ssl]\nenabled = true\n');
	assert.deepEqual(t.notes, ['TOML 에는 문서 구분(---)이 없어 첫 번째 문서만 옮겼습니다']);
	assert.throws(
		() => C.parseAny('a = 1\nb = \n', 'toml'),
		(e) => e.line === 2 && /값이 없습니다 \(5칸\)/.test(e.message)
	);
	assert.match(C.parseAny('x = inf\n', 'toml').docs[0].entries[0].note, /Spring 이 숫자로 읽지 못합니다/);
});
