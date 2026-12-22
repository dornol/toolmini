import { it } from 'vitest';
// /text 이스케이프 탭을 실제 언어와 맞춘다 (tests/fixtures/escape: gen.mjs 가 cases.json, make.sh·Docker 시험 escape 가 ref-*.json)
// Python 3.13(ast·html·xml.etree·sqlite3·shlex·csv)·bash 5.2·Java 21(javac·Pattern)·MySQL 8.4, JS·JSON 은 여기서 바로
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../../src/lib/escape.ts';
import { cases, STRINGS } from '../fixtures/escape/gen.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../fixtures/escape/${f}`, import.meta.url), 'utf8'));
const C = read('cases.json');
const P = read('ref-python.json');
const J = read('ref-java.json');
const M = read('ref-mysql.json');
const u16 = (s) => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join(' ');
const n = STRINGS.length;
/** 그 형식에 담을 수 없다고 우리가 알리는 문자열 */
const flagged = (s, key) => E.escapeNotes(s, key).some((x) => /넣을 수 없습니다|담을 수 없습니다/.test(x));

it('저장한 cases.json 이 지금 코드의 출력과 같다', () => {
	assert.deepEqual(C, cases());
});

it(`문자열 ${n}개: Python·HTML·XML·SQLite·shlex·bash·csv 가 읽으면 원문 (담을 수 없다고 알린 것만 예외)`, () => {
	const keyOf = { python: 'python', 'python-ascii': 'python', html: 'html', 'xml-text': 'xml', 'xml-attr': 'xml', sql: 'sql', 'shell-shlex': 'shell', 'shell-bash': 'shell', csv: 'csv' };
	STRINGS.forEach((s, i) => {
		for (const [k, v] of Object.entries(P.escaped[i])) {
			if (v === u16(s)) continue;
			assert.ok(flagged(s, keyOf[k]), `${k} ${JSON.stringify(s)} → ${v} 인데 알림 없음`);
		}
	});
	// 실제로 걸리는 것: XML 은 제어 문자, SQL·셸은 NUL
	assert.equal(STRINGS.filter((s) => flagged(s, 'xml')).length, 4);
	assert.equal(STRINGS.filter((s) => flagged(s, 'shell')).length, 2);
});

it('Java 21: 따옴표 붙인 결과(ASCII 만으로도)를 javac 가 컴파일하면 원문, Pattern 이 원문만 맞춘다', () => {
	STRINGS.forEach((s, i) => {
		assert.equal(J.literals[i], u16(s), `java ${JSON.stringify(s)}`);
		assert.equal(J.literals[n + i], u16(s), `java ascii ${JSON.stringify(s)}`);
		assert.equal(J.regex[i], true, `regex-java ${JSON.stringify(s)}`);
	});
	for (const k of ['java-ascii', 'json-ascii', 'js-ascii', 'python-ascii']) for (const e of C.escaped) assert.match(e[k], /^[\x20-\x7e]*$/, k);
});

it('MySQL 8.4 (기본 sql_mode): MySQL 이스케이프를 읽으면 원문', () => {
	STRINGS.forEach((s, i) => assert.equal(M[i], u16(s), JSON.stringify(s)));
});

it('JSON·JavaScript: JSON.parse·eval 이 원문, JS 정규식 이스케이프는 플래그 없음·u·v 모두에서 원문만 맞춘다', () => {
	C.escaped.forEach((e, i) => {
		const s = STRINGS[i];
		assert.equal(JSON.parse(e.json), s);
		assert.equal(JSON.parse(e['json-ascii']), s);
		assert.equal(eval(e.js), s);
		assert.equal(eval(e['js-ascii']), s);
		for (const f of ['', 'u', 'v']) {
			const re = new RegExp(`^(?:${e['regex-js']})$`, f);
			assert.ok(re.test(s) && !re.test(s + 'x'), `${f} ${JSON.stringify(s)}`);
		}
	});
});

it('손으로 쓴 리터럴을 각 언어가 읽은 것과 우리 풀기가 같다 (Java 8진수·\\uuuu·\\s, Python \\U·모르는 이스케이프, HTML windows-1252 숫자 참조, 셸 따옴표 섞기)', () => {
	for (const [k, xs] of Object.entries(C.literals))
		xs.forEach((x, i) => {
			const ref = k === 'java' ? J.literals[2 * n + i] : k === 'js' ? u16(eval(`'${x.src}'`)) : P.literals[k][i];
			assert.equal(x.error ?? u16(x.ours), ref, `${k} ${x.src}`);
		});
});
