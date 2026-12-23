import { it } from 'vitest';
// bigtext.ts: 큰 입력 판정(줄 1만·글자 800만)·줄 수·앞 줄·붙여 넣기·크기 (BigText.svelte 가 씀, 화면은 tests/fixtures/bigui)
import assert from 'node:assert/strict';
import * as B from '../../src/lib/bigtext.ts';

it('한도: 줄 1만 개(줄바꿈 1만 개)부터, 한 줄이면 800만 글자 넘을 때', () => {
	assert.equal(B.isBig(''), false);
	assert.equal(B.isBig('a\n'.repeat(B.BIG_LINES - 1)), false);
	assert.equal(B.isBig('a\n'.repeat(B.BIG_LINES)), true);
	assert.equal(B.isBig('\n'.repeat(B.BIG_LINES)), true);
	assert.equal(B.isBig('x'.repeat(B.BIG_CHARS)), false);
	assert.equal(B.isBig('x'.repeat(B.BIG_CHARS + 1)), true);
	// 1만 줄은 넘어도 판정은 한도에서 멈춰 빠르다
	const huge = 'line\n'.repeat(1_000_000);
	const t = performance.now();
	for (let i = 0; i < 100; i++) B.isBig(huge);
	assert.ok(performance.now() - t < 500, `${performance.now() - t}ms`);
});

it('줄 수·앞 줄·붙여 넣기·크기', () => {
	assert.equal(B.lineCount(''), 0);
	assert.equal(B.lineCount('a'), 1);
	assert.equal(B.lineCount('a\n'), 1);
	assert.equal(B.lineCount('a\nb'), 2);
	assert.equal(B.lineCount('a\n\n'), 2);
	assert.equal(B.lineCount('x\n'.repeat(12345)), 12345);
	assert.equal(B.head('1\n2\n3\n4', 2), '1\n2');
	assert.equal(B.head('abcdef\nx', 5, 3), 'abc…\nx');
	assert.equal(B.head('a\r\nb', 5), 'a\r\nb');
	assert.equal(B.splice('hello world', 6, 11, 'there'), 'hello there');
	assert.equal(B.splice('ab', 1, 1, 'X'), 'aXb');
	// 바이트 수는 TextEncoder 와 정확히 (짝 없는 서로게이트는 U+FFFD 3바이트로 바뀐다)
	const cases = ['', 'abc', '한글', '😀x', '😀😀', 'é', '\u07ff\u0800', '\uffff', '\ud800', '\udc00', '\ud800\ud800', '\ud800a', 'a\udc00\ud83d\ude00', '\ud83d', '\u{10ffff}'];
	for (const s of cases) assert.equal(B.utf8Bytes(s), new TextEncoder().encode(s).length, JSON.stringify(s));
	// 무작위 글자(서로게이트 반쪽 포함) 2천 개
	let seed = 7;
	const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
	for (let k = 0; k < 2000; k++) {
		const s = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => String.fromCharCode(rnd() < 0.3 ? 0xd800 + Math.floor(rnd() * 0x800) : Math.floor(rnd() * 0x10000))).join('');
		assert.equal(B.utf8Bytes(s), new TextEncoder().encode(s).length, JSON.stringify(s));
	}
	for (const s of ['', 'abc', '한글', '😀x', 'é', 'a'.repeat(2048), '가'.repeat(400000), '\ud800'])
		assert.equal(B.sizeLabel(s), (() => { const b = new TextEncoder().encode(s).length; return b < 1048576 ? `${(b / 1024).toFixed(1)}KB` : `${(b / 1048576).toFixed(1)}MB`; })(), JSON.stringify(s.slice(0, 5)));
});
