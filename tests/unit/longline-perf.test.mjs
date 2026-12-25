import { it } from 'vitest';
// 긴 한 줄을 넣어도 도구가 멈추지 않는다. 고친 정규식이 예전 것과 같은 결과를 내는지 무작위 글로 비교하고, 예전 정규식이면 수 초 걸리던 입력의 시간을 잰다.
// 입력은 6만 자: 예전 정규식은 제곱 시간이라 2~4초로 한도에 확실히 걸리되 끝은 난다 (정규식은 vitest 시간 제한으로 못 멈춘다)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyze, xnHosts } from '../../src/lib/homoglyph.ts';
import { parseAuthorizedKeys } from '../../src/lib/sshkey.ts';
import { words } from '../../src/lib/naming.ts';
import { normalize } from '../../src/lib/epub.ts';

let seed = 31;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const randomText = (parts, max) => {
	let s = '';
	for (let j = 1 + Math.floor(rnd() * max); j > 0; j--) s += parts[Math.floor(rnd() * parts.length)];
	return s;
};
const timed = (fn) => {
	const t = performance.now();
	fn();
	return performance.now() - t;
};

it('homoglyph xn-- 주소 찾기: 글 전체에 정규식을 돌린 것과 같은 결과 (대소문자·밑줄·점 겹침·낱말 속 xn--·소문자로 길이가 바뀌는 글자 섞은 글 4만 개)', () => {
	const OLD = /\b(?:[a-z0-9-]+\.)*xn--[a-z0-9-]+(?:\.[a-z0-9-]+)*/gi;
	// İ 는 toLowerCase 하면 두 글자가 된다: 자리를 바꾸지 않는지
	const parts = ['xn--', 'XN--', 'Xn--', 'a', 'b9', '-', '.', '..', '_', ' ', 'é', 'İ', 'ẞ', 'xn', 'n--', 'com', '!', 'Z', '\n'];
	let hits = 0;
	for (let k = 0; k < 40000; k++) {
		const s = randomText(parts, 25);
		const want = [...s.matchAll(OLD)].map((m) => [m.index, m[0]]);
		hits += want.length;
		assert.deepEqual([...xnHosts(s)].map((m) => [m.index, m[0]]), want, s);
	}
	assert.ok(hits > 15000, `${hits}`);
	// 실제로 풀어 보는지: 퓨니코드 주소는 찾는다
	assert.equal(analyze('see http://xn--pple-43d.com/login now').punycode.length, 1);
	// 앞에 İ 가 많아도 자리가 그대로 (소문자로 바꾼 글에서 찾은 자리를 원래 글에 쓰므로 길이가 같아야 함)
	const pre = 'İ'.repeat(40) + ' 링크: ';
	assert.deepEqual([...xnHosts(pre + 'xn--pple-43d.com 와 XN--80ak6aa92e.com')].map((m) => [m.index - pre.length, m[0]]), [[0, 'xn--pple-43d.com'], [19, 'XN--80ak6aa92e.com']]);
});

it('homoglyph: 점·하이픈 이은 6만 자 한 줄도 금방 (예전에는 2~4초)', () => {
	for (const s of ['a.'.repeat(3e4) + '!', 'a-'.repeat(3e4) + '!', 'Ab-'.repeat(2e4) + '!', 'a.'.repeat(3e4) + ' xn--pple-43d.com'])
		assert.ok(timed(() => analyze(s)) < 500, s.slice(0, 12));
});

it('authorized_keys 옵션: 낱말 첫 글자에서만 시작해도 결과가 같다 (따옴표·역슬래시·쉼표 섞은 옵션 4만 개)', () => {
	const OLD = /([A-Za-z-]+)(?:="((?:[^"\\]|\\.)*)")?(?:,|$)/g;
	const src = new URL('../../src/lib/sshkey.ts', import.meta.url);
	const NEW = new RegExp(/const re = \/(\(\?<!\[A-Za-z-\]\)[^\n]*)\/g;/.exec(fs.readFileSync(src, 'utf8'))[1], 'g');
	const parts = ['a', 'b-c', '=', '"', '\\', ',', ' ', 'x', '"q"', '!', 'no-pty', '=1', 'Z'];
	let hits = 0;
	for (let k = 0; k < 40000; k++) {
		const s = randomText(parts, 25);
		const want = [...s.matchAll(OLD)].map((m) => [m.index, m[0], m[2]]);
		hits += want.length;
		assert.deepEqual([...s.matchAll(NEW)].map((m) => [m.index, m[0], m[2]]), want, s);
	}
	assert.ok(hits > 20000, `${hits}`);
});

it('authorized_keys: 키 값만 6만 자 붙여 넣은 줄도 금방 (예전에는 옵션으로 읽으며 2~4초)', () => {
	for (const s of ['A'.repeat(6e4) + '!', 'a-'.repeat(3e4) + '!', 'Ab-'.repeat(2e4) + '!']) assert.ok(timed(() => parseAuthorizedKeys(s)) < 500, s.slice(0, 12));
});

it('이름 나누기 대문자 경계·EPUB 줄 끝 공백: 예전 정규식과 같은 결과 (무작위 글 4만 개, 유니코드 공백 전부)', () => {
	const parts = ['A', 'B', 'HTTP', 'a', 'b', 'Server', '_', '-', ' ', '9', 'X', 'iD', 'URL', 'é', 'Ä'];
	for (let k = 0; k < 40000; k++) {
		const s = randomText(parts, 20);
		assert.equal(s.replace(/([A-Z])(?=[A-Z][a-z])/g, '$1 '), s.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2'), s);
	}
	assert.deepEqual(words('parseHTTPServerURLId'), ['parse', 'http', 'server', 'url', 'id']);
	// trimEnd 가 지우는 글자와 \s 가 같은지: BMP 전부
	for (let c = 0; c < 0x10000; c++) {
		const ch = String.fromCharCode(c);
		assert.equal(('x' + ch).trimEnd(), ('x' + ch).replace(/[\s　]+$/u, ''), c.toString(16));
	}
	assert.deepEqual(normalize('첫 줄 　\t\r\n둘째 \n셋'), ['첫 줄', '둘째', '셋']);
});

it('이름 나누기·EPUB: 대문자·공백 6만 자 한 줄도 금방 (예전에는 2~4초)', () => {
	assert.ok(timed(() => words('AB'.repeat(3e4) + 'c' + 'A'.repeat(6e4) + '!')) < 500);
	assert.ok(timed(() => normalize('x' + ' '.repeat(6e4) + 'x\n' + '　'.repeat(6e4) + '끝')) < 500);
});
