import { it } from 'vitest';
// radix.ts (/bytes 진법 변환): Python 3.13 format()·int(s, base)·& mask, Java 21 BigInteger·Long·Integer 와 같은지 (tests/fixtures/radix: make.sh·Docker 시험 radix)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as R from '../../src/lib/radix.ts';
import { cases } from '../fixtures/radix/gen.mjs';

const FX = new URL('../fixtures/radix/', import.meta.url);
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8'));

it('Python·Java 와 같은 진법 문자열, 2의 보수 (Long.toHexString·toUnsignedString 포함)', () => {
	const C = read('cases.json'), P = read('ref-python.json'), J = read('ref-java.json');
	assert.deepEqual(C, cases());
	C.forEach((x, i) => {
		assert.deepEqual(x.to, P[i].to, x.dec);
		assert.deepEqual(x.to, J[i].to, x.dec);
		assert.deepEqual(x.twos, P[i].twos, x.dec);
		assert.ok(x.back, x.dec);
		if (J[i].hex64) {
			assert.equal(BigInt(x.twos[64].unsigned).toString(16), J[i].hex64, x.dec);
			assert.equal(BigInt(x.twos[64].unsigned).toString(2), J[i].bin64, x.dec);
			assert.equal(x.twos[64].unsigned, J[i].unsigned64, x.dec);
		}
		if (J[i].hex32) assert.equal(x.twos[32].unsigned, J[i].unsigned32, x.dec);
	});
});

it('읽기: 접두어·밑줄·음수·틀린 글자·8진수 같은 0 시작', () => {
	assert.equal(R.parseRadix('0xFF').value, 255n);
	assert.equal(R.parseRadix('-0b1010').value, -10n);
	assert.equal(R.parseRadix('0o17').value, 15n);
	assert.equal(R.parseRadix('1_000_000').value, 1000000n);
	assert.equal(R.parseRadix('ff', 16).value, 255n);
	assert.equal(R.parseRadix('zz', 36).value, 1295n);
	assert.match(R.parseRadix('017').notes[0], /8진수 15/);
	assert.throws(() => R.parseRadix('12a'), /10진수에 없는 글자 "a"/);
	assert.throws(() => R.parseRadix('0x'), /숫자가 없습니다/);
	assert.throws(() => R.parseRadix('1', 37), /2~36/);
});

it('2의 보수·묶어 쓰기·언어별 표기', () => {
	assert.deepEqual(R.twosComplement(-1n, 8), { unsigned: 255n, signed: -1n, fits: true });
	assert.deepEqual(R.twosComplement(200n, 8), { unsigned: 200n, signed: -56n, fits: true });
	assert.equal(R.twosComplement(256n, 8).fits, false);
	assert.equal(R.group('deadbeef', 4), 'dead_beef');
	assert.equal(R.group('-11111111', 4, ' '), '-1111 1111');
	assert.deepEqual(R.literals(255n).map((x) => x.code), ['0xFF', '0xFF', '0xff', '0xFF']);
	assert.deepEqual(R.literals(2n ** 40n).map((x) => x.code), ['0x10000000000L', '0x10000000000L', '0x10000000000', '0x10000000000']);
	assert.deepEqual(R.literals(2n ** 70n).map((x) => x.code)[0], 'new BigInteger("400000000000000000", 16)');
	assert.equal(R.literals(2n ** 60n).at(-1).code, '0x1000000000000000n');
});
