import { it } from 'vitest';
// /ascii 를 Python 3.13·Java 21·git 과 맞춘다 (tests/fixtures/ascii, make.sh·Docker 시험 ascii 가 만듦):
// 우리가 찍은 \u·\U·\x·%·&#·CSS 표기를 각 언어가 읽으면 원래 글자, 각 언어가 찍은 표기를 우리가 읽으면 원래 글자, 표의 이름·windows-1252·엔티티
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as A from '../../src/lib/ascii.ts';
import { cases, STRINGS } from '../fixtures/ascii/gen.mjs';

const read = (f) => fs.readFileSync(new URL(`../fixtures/ascii/${f}`, import.meta.url), 'utf8');
const PY = JSON.parse(read('ref-python.json'));
const JAVA = JSON.parse(read('ref-java.json'));
const u16 = (s) => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join(' ');
const fmt = (k) => A.FORMATS.find((f) => f.key === k);

it('저장한 cases.json 이 지금 코드의 출력과 같다', () => {
	assert.deepEqual(JSON.parse(read('cases.json')), cases());
});

it('Java: \\u 출력이 문자열 리터럴로 컴파일되고 같은 글자 (따옴표·역슬래시·줄바꿈 포함)', () => {
	STRINGS.forEach((s, i) => assert.equal(JAVA[i], u16(s), JSON.stringify(s)));
});

it('JS: \\u·\\u{…} 출력을 문자열 리터럴로 읽으면 같은 글자', () => {
	for (const s of STRINGS) for (const k of ['\\u', '\\u{}']) assert.equal(eval(`"${fmt(k).fn(s, fmt(k).units[0])}"`), s, `${k} ${JSON.stringify(s)}`);
});

it('Python: \\U·\\x·% 는 같은 글자, HTML·CSS 는 알림을 띄운 글자만 다르다', () => {
	const nonchar = (s) => [...s].every((c) => (c.codePointAt(0) & 0xfffe) === 0xfffe);
	STRINGS.forEach((s, i) => {
		const r = PY.read[i];
		for (const k of ['\\U', '\\x', '%']) assert.equal(r[k], s, `${k} ${JSON.stringify(s)}`);
		for (const k of ['&#', '&#x']) {
			if (r[k] === s) continue;
			// Python html.unescape 는 제어 문자·비문자(U+FFFF 등)를 버린다. 브라우저는 제어 문자 일부만 바꾸고 비문자는 둔다
			assert.ok(fmt(k).note(s) || nonchar(s), `${k} ${JSON.stringify(s)} → ${JSON.stringify(r[k])} 인데 알림 없음`);
		}
		if (r.css !== s) assert.ok(fmt('css').note(s), `css ${JSON.stringify(s)}`);
	});
});

it('Python·git 이 찍은 표기를 읽는다 (\\u 서로게이트 쌍, \\U, \\x·% UTF-8 바이트, &#, git 의 8진 바이트)', () => {
	for (const [s, made] of Object.entries(PY.made)) for (const [k, v] of Object.entries(made)) assert.equal(A.decode(v).text, s, `${k}: ${v}`);
	const git = read('ref-git.txt').trim().split('\n');
	assert.deepEqual(git, ['"a\\"b"', '"\\355\\225\\234\\352\\270\\200"']);
	assert.equal(A.decode(git[1]).text, '한글');
	// 우리 \u 출력(짧은 이스케이프 섞임)도 되읽는다
	for (const s of STRINGS) assert.equal(A.decode(fmt('\\u').fn(s, 'utf16')).text, s, JSON.stringify(s));
});

it('표: 제어 문자 약어는 유니코드 별칭, 128–159 는 windows-1252, 엔티티 이름은 HTML5 와 같다', () => {
	for (const [abbr, cp] of Object.entries(PY.controlAliases)) assert.equal(A.CONTROL[cp]?.abbr, abbr);
	for (const [b, cp] of Object.entries(PY.cp1252)) assert.equal(A.CP1252[b], cp ?? undefined, `0x${Number(b).toString(16)}`);
	for (const [cp, name] of Object.entries(A.ENTITY)) assert.equal(PY.entities[name], Number(cp), name);
	for (const n of ['hellip', 'mdash', 'ndash', 'lsquo', 'rsquo', 'ldquo', 'rdquo', 'bull', 'middot', 'trade', 'euro', 'larr', 'rarr', 'zwj', 'zwnj']) assert.equal(A.decode(`&${n};`).text.codePointAt(0), PY.entities[n], n);
	// 깨진 모양: Latin-1 글자를 UTF-8 로 저장하고 windows-1252 로 읽음 (정의 안 된 바이트는 브라우저처럼 C1 제어 문자)
	const win = (b) => String.fromCodePoint(PY.cp1252[b] ?? b);
	for (let n = 160; n < 256; n++) assert.equal(A.row(n).mojibake, [...Buffer.from(String.fromCharCode(n), 'utf8')].map((b) => (b < 128 || b >= 160 ? String.fromCharCode(b) : win(b))).join(''));
});
