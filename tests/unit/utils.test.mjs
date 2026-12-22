import { it } from 'vitest';
// utils.ts 의 함께 쓰는 도우미 (여러 모듈에 따로 있던 것을 모음): hex·바이트 잇기·ANSI 빼기·HTML 이스케이프
import assert from 'node:assert/strict';
import { bytesToHex, hexToBytes, concatBytes, stripAnsi, escapeHtml } from '../../src/lib/utils.ts';
import { toHex } from '../../src/lib/bytes.ts';
import { hex } from '../../src/lib/asn1.ts';
import { concat } from '../../src/lib/keystore.ts';
import { concat as concatList } from '../../src/lib/compress.ts';
import { escapeHtml as mdEscape } from '../../src/lib/md-render.ts';

it('bytesToHex: 0 채움·구분자, hexToBytes 와 되돌리기, 예전 이름(toHex·hex)도 같은 결과', () => {
	const b = new Uint8Array([0, 1, 0x0f, 0xab, 0xff]);
	assert.equal(bytesToHex(b), '00010fabff');
	assert.equal(bytesToHex(b, ':'), '00:01:0f:ab:ff');
	assert.equal(bytesToHex(new Uint8Array()), '');
	assert.deepEqual(hexToBytes(bytesToHex(b)), b);
	assert.equal(toHex(b), '00 01 0f ab ff');
	assert.equal(hex(b), '00010fabff');
});

it('concatBytes: 빈 조각·순서, keystore·compress 의 concat 도 같음', () => {
	const r = concatBytes(new Uint8Array([1]), new Uint8Array(), new Uint8Array([2, 3]));
	assert.deepEqual([...r], [1, 2, 3]);
	assert.deepEqual([...concatBytes()], []);
	assert.deepEqual([...concat(new Uint8Array([9]), new Uint8Array([8]))], [9, 8]);
	assert.deepEqual([...concatList([new Uint8Array([7]), new Uint8Array([6])])], [7, 6]);
});

it('stripAnsi: 색·굵게·커서 이동만 빼고 글은 둔다', () => {
	assert.equal(stripAnsi('\x1b[31mERROR\x1b[0m \x1b[1;32mok\x1b[m \x1b[2K\x1b[?25lx'), 'ERROR ok x');
	assert.equal(stripAnsi('[31m 이스케이프 없는 대괄호'), '[31m 이스케이프 없는 대괄호');
});

it('escapeHtml: & 를 먼저 (두 번 바꾸지 않음), md-render 의 것과 같은 함수', () => {
	assert.equal(escapeHtml('<a href="x">&amp;</a>'), '&lt;a href="x"&gt;&amp;amp;&lt;/a&gt;');
	assert.equal(mdEscape, escapeHtml);
});
