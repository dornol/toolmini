import { it } from 'vitest';
// aes.ts 를 실제 구현이 만든 결과와 맞춘다 (tests/fixtures/aes, make.sh 로 다시 만듦):
// Java 21 Cipher·Python cryptography(키·IV 직접 지정), OpenSSL 1.1.1·3.x enc(비밀번호, salt 고정), CryptoJS 4.2
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as A from '../../src/lib/aes.ts';

const FX = new URL('../fixtures/aes/', import.meta.url);
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8'));
const C = read('cases.json');
const hex = (b) => Buffer.from(b).toString('hex');
const unhex = (s) => new Uint8Array(Buffer.from(s ?? '', 'hex'));
const utf8 = (s) => new Uint8Array(Buffer.from(s ?? '', 'utf8'));
const pt = (x) => (x.ptHex !== undefined ? unhex(x.ptHex) : utf8(x.pt));
const b64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const params = (o) => ({ mode: o.mode, keyBits: o.bits, kdf: o.kdf, iter: o.iter });

it('키·IV 직접 지정: Java Cipher·Python cryptography 와 같은 바이트, 그 암호문을 다시 푼다', () => {
	const java = read('ref-java.json');
	const py = read('ref-python.json');
	for (const r of C.raw) {
		const args = [r.mode, unhex(r.key), unhex(r.iv), pt(r), r.aad ? utf8(r.aad) : undefined, r.padding !== false];
		const ours = hex(A.encrypt(...args));
		assert.equal(ours, java[r.id], `${r.id} vs Java`);
		assert.equal(ours, py[r.id], `${r.id} vs Python`);
		assert.deepEqual(A.decrypt(r.mode, unhex(r.key), unhex(r.iv), unhex(java[r.id]), args[4], args[5]), pt(r), r.id);
	}
});

it('AEAD 는 태그·AAD 를 확인한다', () => {
	const r = C.raw.find((x) => x.id === 'gcm-128-aad');
	const ct = unhex(read('ref-java.json')[r.id]);
	assert.throws(() => A.decrypt('gcm', unhex(r.key), unhex(r.iv), ct, utf8('order-43')), /인증 실패/);
	ct[0] ^= 1;
	assert.throws(() => A.decrypt('gcm', unhex(r.key), unhex(r.iv), ct, utf8(r.aad)), /인증 실패/);
});

it('openssl enc: 1.1.1·3.x 가 만든 암호문과 같은 바이트, 그리고 푼다 (3.x 는 -S 로 salt 를 주면 Salted__ 헤더를 빼고 씀)', () => {
	const o11 = read('ref-openssl-1.1.json');
	const o3 = read('ref-openssl-3.json');
	for (const o of C.openssl) {
		const r = A.opensslEncrypt(params(o), o.password, pt(o), unhex(o.salt));
		assert.equal(Buffer.from(r.data).toString('base64'), o11[o.id], `${o.id} vs OpenSSL 1.1.1`);
		assert.equal(hex(r.data.subarray(16)), hex(b64(o3[o.id])), `${o.id} vs OpenSSL 3 (헤더 뺀 본문)`);
		assert.deepEqual(A.opensslDecrypt(params(o), o.password, b64(o11[o.id])).plaintext, pt(o), o.id);
	}
	// 헤더 없는 데이터는 풀 수 없음을 알린다
	const o = C.openssl[0];
	assert.throws(() => A.opensslDecrypt(params(o), o.password, b64(o3[o.id])), /Salted__.*-S/);
});

it('CryptoJS.AES.encrypt(msg, "password") 는 EVP_BytesToKey·MD5·AES-256-CBC, 키·IV 를 주면 그냥 CBC', () => {
	const cjs = read('ref-cryptojs.json');
	for (const x of C.cryptojs) {
		if (x.password) {
			const d = b64(cjs[x.id]);
			assert.equal(Buffer.from(d.subarray(0, 8)).toString(), 'Salted__');
			assert.equal(Buffer.from(A.opensslDecrypt({ mode: 'cbc', keyBits: 256, kdf: 'evp-md5', iter: 1 }, x.password, d).plaintext).toString(), x.pt, x.id);
		} else assert.equal(Buffer.from(A.encrypt('cbc', unhex(x.key), unhex(x.iv), utf8(x.pt))).toString('base64'), cjs[x.id], x.id);
	}
	assert.ok(A.KDFS.find((k) => k.id === 'evp-md5').note.includes('CryptoJS'));
});

it('opensslCommand: 옵션 모양 (실제 실행은 Docker 시험 aes)', () => {
	assert.equal(A.opensslCommand({ mode: 'cbc', keyBits: 256, kdf: 'pbkdf2-sha256', iter: 10000 }, true, 'pw'), "openssl enc -aes-256-cbc -d -pbkdf2 -a -A -pass 'pass:pw'");
	assert.equal(A.opensslCommand({ mode: 'ctr', keyBits: 128, kdf: 'pbkdf2-sha512', iter: 5 }, false, "it's"), "openssl enc -aes-128-ctr -pbkdf2 -iter 5 -md sha512 -a -A -pass 'pass:it'\\''s'");
	assert.equal(A.opensslCommand({ mode: 'ecb', keyBits: 192, kdf: 'evp-md5', iter: 1 }, false, 'x'), "openssl enc -aes-192-ecb -md md5 -a -A -pass 'pass:x'");
});
