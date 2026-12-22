import { it } from 'vitest';
// otp.ts (/otp): RFC 4226·6238 부록의 시험 벡터, oathtool 2.6·pyotp 2.9 가 낸 코드와 otpauth 해석 (tests/fixtures/otp: make.sh·Docker 시험 otp)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as O from '../../src/lib/otp.ts';
import { cases } from '../fixtures/otp/gen.mjs';

const FX = new URL('../fixtures/otp/', import.meta.url);
const C = JSON.parse(fs.readFileSync(new URL('cases.json', FX), 'utf8'));
const R = JSON.parse(fs.readFileSync(new URL('ref.json', FX), 'utf8'));
const ascii = (s) => new TextEncoder().encode(s);

it('RFC 4226 부록 D: HOTP 카운터 0~9', async () => {
	const want = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
	for (let i = 0; i < 10; i++) assert.equal(await O.hotp(ascii('12345678901234567890'), i), want[i]);
});

it('RFC 6238 부록 B: TOTP SHA1·SHA256·SHA512 8자리', async () => {
	const keys = { SHA1: '12345678901234567890', SHA256: '12345678901234567890123456789012', SHA512: '1234567890123456789012345678901234567890123456789012345678901234' };
	const rows = [
		[59, '94287082', '46119246', '90693936'],
		[1111111109, '07081804', '68084774', '25091201'],
		[1111111111, '14050471', '67062674', '99943326'],
		[1234567890, '89005924', '91819424', '93441116'],
		[2000000000, '69279037', '90698825', '38618901'],
		[20000000000, '65353130', '77737706', '47863826']
	];
	for (const [t, a, b, c] of rows) {
		assert.equal(await O.totp(ascii(keys.SHA1), t * 1000, 8, 'SHA1'), a);
		assert.equal(await O.totp(ascii(keys.SHA256), t * 1000, 8, 'SHA256'), b);
		assert.equal(await O.totp(ascii(keys.SHA512), t * 1000, 8, 'SHA512'), c);
	}
});

it(`oathtool·pyotp 와 같은 코드 (TOTP ${C.totp.length}·HOTP ${C.hotp.length}), 같은 otpauth 해석`, async () => {
	assert.deepEqual(C, JSON.parse(JSON.stringify(await cases())));
	C.totp.forEach((x, i) => assert.deepEqual([x.code, x.code], [R.totp[i].oathtool, R.totp[i].pyotp], JSON.stringify(x)));
	C.hotp.forEach((x, i) => assert.deepEqual([x.code, x.code], [R.hotp[i].oathtool, R.hotp[i].pyotp], JSON.stringify(x)));
	C.uris.forEach((u, i) => {
		const { params: p } = O.parseUri(u);
		const r = R.uris[i];
		assert.deepEqual([O.base32Encode(p.secret), p.account, p.issuer ?? null, p.digits, p.algo.toLowerCase().replace('sha', 'sha')], [r.secret, r.name, r.issuer, r.digits, r.digest]);
		if (p.type === 'totp') assert.equal(p.period, r.interval);
		else assert.equal(p.counter, r.counter);
	});
});

it('Base32: 왕복, 공백·소문자·= 허용, 틀린 글자 짚기', () => {
	for (const n of [0, 1, 5, 10, 20, 32, 33]) {
		const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255);
		assert.deepEqual(O.base32Decode(O.base32Encode(b)), b);
		assert.deepEqual(O.base32Decode(O.base32Encode(b, true)), b);
	}
	assert.equal(O.base32Encode(ascii('foobar'), true), 'MZXW6YTBOI======');
	assert.deepEqual(O.base32Decode('jbsw y3dp ehpk 3pxp'), O.base32Decode('JBSWY3DPEHPK3PXP'));
	assert.throws(() => O.base32Decode('JBSWY3DP0'), /"0".*O·I·B/);
	assert.throws(() => O.base32Decode('ABC'), /길이/);
});

it('검사: 앞뒤 칸 허용과 시계 어긋남, HOTP 앞질러 간 카운터', async () => {
	const secret = O.base32Decode('JBSWY3DPEHPK3PXP');
	const p = { type: 'totp', secret, algo: 'SHA1', digits: 6, period: 30, counter: 0 };
	const now = 1_798_000_000_000;
	const prev = await O.totp(secret, now - 30_000);
	assert.deepEqual(await O.verify(p, prev, now), { ok: true, offset: -1 });
	assert.deepEqual(await O.verify(p, await O.totp(secret, now), now), { ok: true, offset: 0 });
	assert.deepEqual(await O.verify(p, await O.totp(secret, now + 90_000), now), { ok: false });
	const h = { ...p, type: 'hotp', counter: 5 };
	assert.deepEqual(await O.verify(h, await O.hotp(secret, 8), now), { ok: true, offset: 3 });
	assert.equal((await O.verify(h, '000000', now)).ok, false);
});

it('otpauth 만들기·읽기의 알림과 오류', () => {
	const p = { type: 'totp', secret: O.base32Decode('JBSWY3DPEHPK3PXP'), algo: 'SHA1', digits: 6, period: 30, counter: 0, issuer: 'A', account: 'b' };
	assert.equal(O.buildUri(p), 'otpauth://totp/A:b?secret=JBSWY3DPEHPK3PXP&issuer=A');
	assert.match(O.parseUri('otpauth://totp/X:y?secret=JBSWY3DPEHPK3PXP&issuer=Z').notes[0], /다릅니다/);
	assert.match(O.parseUri('otpauth://totp/y?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256').notes[0], /Google Authenticator/);
	assert.match(O.parseUri('otpauth://hotp/y?secret=JBSWY3DPEHPK3PXP').notes[0], /counter 가 없어/);
	assert.throws(() => O.parseUri('https://example.com'), /otpauth/);
	assert.throws(() => O.parseUri('otpauth://totp/y?issuer=a'), /secret 이 없습니다/);
	assert.throws(() => O.parseUri('otpauth://totp/y?secret=JBSWY3DPEHPK3PXP&digits=4'), /digits/);
	assert.equal(O.randomSecret().length, 20);
});
