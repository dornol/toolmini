import { it } from 'vitest';
// config.ts 단위 테스트: Spring Boot 3.5·4.2 가 같은 파일을 읽은 결과(../fixtures/config, make.sh 로 다시 만듦)와 맞춘다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as C from '../../src/lib/config.ts';

const D = new URL('../fixtures/config/', import.meta.url).pathname;
const q = (s) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
/** Spring 결과: 문서마다 "키 = 값" (자바 타입 표시는 뗌) */
const spring = (f) =>
	fs.readFileSync(D + f, 'utf8').split(/^--- doc\n/m).slice(1).map((d) => d.split('\n').filter(Boolean).map((l) => l.replace(/ {2}\[\w+\]$/, '')));
const ours = (r) => r.docs.map((d) => d.entries.map((e) => `${e.key} = ${q(e.value)}`));

it('YAML: Spring Boot 3.5 와 키·값·순서·문서가 같음 (YAML 1.1 불리언·8진수·60진수·실수·태그·앵커·병합·여러 줄)', () => {
	const r = C.parseYaml(fs.readFileSync(D + 'values.yml', 'utf8'));
	assert.deepEqual(ours(r), spring('boot3-values.yml.spring.txt'));
	assert.deepEqual(r.warnings, []);
	// Boot 4.2 는 빈 맵({})도 빈 값으로 낸다. 그 밖에는 같다
	const b4 = spring('values.yml.spring.txt');
	assert.deepEqual(b4[0].filter((x) => x !== 'app.empty-map = '), ours(r)[0]);
	assert.deepEqual(b4.slice(1), ours(r).slice(1));
	const get = (k) => r.docs[0].entries.find((e) => e.key === k)?.value;
	assert.deepEqual([get('app.flags.a'), get('app.flags.e'), get('app.nums.oct'), get('app.nums.sexa'), get('app.nums.float'), get('app.nums.leading-zero-dec'), get('app.strs.date')], ['true', 'y', '83', '90', '1000.0', '09', '2024-01-02']);
});

it('properties: Spring Boot 3.5·4.2 와 같음 (이음·이스케이프·#--- 문서), UTF-8 글자는 ISO-8859-1 로 읽혀 깨진다는 경고', () => {
	const text = fs.readFileSync(D + 'values.properties', 'utf8');
	const r = C.parseProperties(text);
	for (const f of ['boot3-values.properties.spring.txt', 'values.properties.spring.txt']) {
		const want = spring(f);
		// i2=éㄱ: Spring 은 파일 바이트를 ISO-8859-1 로 읽어 Ã©ã± 가 된다. 붙여 넣은 글자는 이미 풀린 것이라 경고로 알린다
		assert.ok(want[0].includes('i2 = Ã©ã\u0084±'), want[0].find((x) => x.startsWith('i2')));
		assert.deepEqual(ours(r).map((d) => d.filter((x) => !x.startsWith('i2 = '))), want.map((d) => d.filter((x) => !x.startsWith('i2 = '))), f);
	}
	assert.match(r.warnings[0], /^14행 .*ISO-8859-1/);
	assert.ok(r.warnings.some((w) => /dup/.test(w)));
	// 주석의 한글은 경고하지 않는다
	assert.deepEqual(C.parseProperties('# 한글 주석\na=1').warnings, []);
});

it('환경변수 이름: Spring SystemEnvironmentPropertyMapper 와 같음', () => {
	const lines = fs.readFileSync(D + 'env.spring.txt', 'utf8').trim().split('\n');
	const SKIP = {
		// 점이 든 맵 키: Spring 은 MAP_KEY.WITH.DOTS 를 받지만 쉘 export·.env 로는 쓸 수 없어 변환하지 않고 알린다
		'map[key.with.dots]': null,
		'spring.jpa.properties[hibernate.format_sql]': null,
		// camelCase 는 Spring 표준 이름이 아니다(InvalidConfigurationPropertyName). 느슨한 바인딩 기준으로 FOOBAR_BAZQUX
		'fooBar.bazQux': 'FOOBAR_BAZQUX'
	};
	let n = 0;
	for (const l of lines) {
		let m = /^(.*) -> \[?(.*?)\]?$/.exec(l);
		if (m) {
			const got = C.propertyToEnv(m[1]);
			if (m[1] in SKIP) assert.equal(got, SKIP[m[1]], m[1]);
			else assert.ok(m[2].split(', ').includes(got), `${m[1]}: ${got} 는 Spring 이 찾는 이름(${m[2]})이 아님`);
			n++;
			continue;
		}
		m = /^(.*) <- (.*)$/.exec(l);
		assert.equal(C.envToProperty(m[1]), m[2], m[1]);
		n++;
	}
	assert.ok(n >= 22);
	assert.equal(C.propertyToEnv('map[x-y]'), 'MAP_X_Y');
});
