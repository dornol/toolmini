import { it } from 'vitest';
// /base64 디코딩을 Java 21 Base64·Python base64 와 맞춘다 (tests/fixtures/base64, make.sh·Docker 시험 base64 가 만듦):
// 표준·URL-safe 중 하나로 읽히면 그 바이트, 둘 다 거부하면 우리도 거부. data: URL 접두는 떼고 읽는다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decodeBase64, hexDump } from '../../src/lib/base64.ts';
import { bytesToBase64, toUrlSafe } from '../../src/lib/utils.ts';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../fixtures/base64/${f}`, import.meta.url), 'utf8'));
const J = read('ref-java.json');
const P = read('ref-python.json');
const hex = (b) => Buffer.from(b).toString('hex');

it('기준끼리 같다 (Java 표준·URL 디코더 = Python validate=True)', () => {
	for (const k of Object.keys(J)) assert.deepEqual({ std: J[k].std, url: J[k].url }, P[k], JSON.stringify(k));
});

it('디코딩: 받는 것·거부하는 것과 바이트가 Java·Python 과 같다 (공백·줄바꿈·= 없음·쓰지 않는 끝 비트 허용, = 위치·길이·글자 섞임 거부)', () => {
	const diff = [];
	for (const [k, r] of Object.entries(J)) {
		const data = /^data:[^,]*;base64,/.exec(k);
		const want = data ? (P[k.slice(data[0].length)] ?? J[k.slice(data[0].length)] ?? { std: null }).std ?? null : (r.std ?? r.url);
		let got;
		try {
			got = hex(decodeBase64(k).bytes);
		} catch {
			got = null;
		}
		if (data && want === null) {
			// 기준에 없는 data: URL 본문은 Java 로 직접
			const body = k.slice(data[0].length);
			if (got !== Buffer.from(body, 'base64').toString('hex')) diff.push(`${JSON.stringify(k)}: ${got}`);
			continue;
		}
		if (got !== want) diff.push(`${JSON.stringify(k)}: 우리 ${got} ≠ ${want}`);
	}
	assert.deepEqual(diff, []);
});

it('인코딩: 0~300 바이트 무작위·모든 바이트 값이 Node Buffer(표준·base64url)와 같고, 되읽으면 같다', () => {
	let x = 7;
	for (let n = 0; n <= 300; n++) {
		const b = Uint8Array.from({ length: n }, (_, i) => (x = (x * 1103515245 + 12345 + i) & 0xff));
		const std = bytesToBase64(b);
		assert.equal(std, Buffer.from(b).toString('base64'));
		assert.equal(toUrlSafe(std), Buffer.from(b).toString('base64url'));
		assert.equal(hex(decodeBase64(toUrlSafe(std)).bytes), hex(b));
	}
});

it('결과 표시: UTF-8 이면 글, 아니면 16진수 덤프, data: URL 은 형식을 알려 준다, 오류는 이유를 말한다', () => {
	assert.equal(decodeBase64('7ZWc6riA').text, '한글');
	assert.equal(decodeBase64('AAEC/f7/').text, null);
	assert.match(hexDump(decodeBase64('AAEC/f7/').bytes), /^00000000  00 01 02 fd fe ff +\.{6}$/);
	assert.equal(decodeBase64('data:text/plain;base64,7ZWc6riA').dataUrl, 'text/plain');
	assert.throws(() => decodeBase64('QU*D'), /없는 글자 "\*" \(3번째\)/);
	assert.throws(() => decodeBase64('-/8='), /섞여/);
	assert.throws(() => decodeBase64('QUJDR'), /길이/);
	assert.throws(() => decodeBase64('QQ=A'), /끝에만/);
	assert.throws(() => decodeBase64('QQ==='), /= 개수/);
});
