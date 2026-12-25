import { it } from 'vitest';
// src/lib/openssh-header.ts: ssh-keygen 이 만든 키(tests/fixtures/sshenc, 암호 8가지 × ed25519·ecdsa·rsa)의 머리말을 읽고, 같은 머리말을 읽던 세 곳이 이것 하나를 쓴다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSshHeader } from '../../src/lib/openssh-header.ts';
import * as D from '../../src/lib/ssh-decrypt.ts';
import * as J from '../../src/lib/jwt.ts';

const dir = new URL('../fixtures/sshenc/', import.meta.url);
const fx = (f) => fs.readFileSync(new URL(f, dir), 'utf8');
const keys = fs.readdirSync(dir).filter((f) => f.endsWith('.key'));
const pem = (b) => `-----BEGIN OPENSSH PRIVATE KEY-----\n${Buffer.from(b).toString('base64').replace(/.{70}/g, '$&\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;
const str = (x) => {
	const v = Buffer.from(x);
	const l = Buffer.alloc(4);
	l.writeUInt32BE(v.length);
	return Buffer.concat([l, v]);
};

it('암호·kdf·키 종류: 파일 이름(ssh-keygen -Z 암호)과 .pub 의 종류와 같다. 암호가 없으면 none·none', () => {
	assert.ok(keys.length >= 25, `${keys.length}`);
	for (const f of keys) {
		const h = openSshHeader(fx(f));
		const pubType = fx(f.replace(/\.key$/, '.pub')).split(' ')[0];
		assert.equal(h.keyType, pubType, f);
		const m = /^(ed25519|ecdsa|rsa)-(.+)\.key$/.exec(f);
		if (m) assert.equal(h.cipher.replace(/@openssh\.com$/, ''), m[2], f); // 실제 이름은 aes128-gcm@openssh.com 처럼
		else assert.equal(h.cipher, 'aes256-ctr', f); // default.key: ssh-keygen 기본 암호
		assert.equal(h.kdf, 'bcrypt', f);
		// 풀어 낸 키는 암호 없음
		const plain = D.decryptOpenSsh(fx(f), 'test-pass-1').pem;
		assert.deepEqual(openSshHeader(plain), { cipher: 'none', kdf: 'none', keyType: pubType }, f);
	}
});

it('읽지 못하는 것은 null, 공개 키가 잘렸으면 keyType 만 null. 세 쓰는 곳이 같은 답을 낸다', () => {
	for (const x of ['', 'hello', '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----', pem('not-openssh-key-v1-at-all'), pem('openssh-key-v1\0')]) {
		assert.equal(openSshHeader(x), null, x);
		assert.equal(J.openSshEncrypted(x), null);
		assert.equal(D.isEncryptedOpenSsh(x), false);
	}
	// 길이가 바이트 수보다 큰 문자열 (잘린 파일)
	const big = Buffer.concat([Buffer.from('openssh-key-v1\0'), Buffer.from([0, 0, 1, 0]), Buffer.from('aes')]);
	assert.equal(openSshHeader(pem(big)), null);
	// 암호·kdf 는 있고 공개 키가 잘림: 암호 여부는 알고 종류는 모른다 → /jwt 서명 알고리즘은 고르지 않는다
	const cut = Buffer.concat([Buffer.from('openssh-key-v1\0'), str('aes256-ctr'), str('bcrypt'), str(''), Buffer.from([0, 0, 0, 1]), Buffer.from([0, 0, 0, 99, 0, 0])]);
	assert.deepEqual(openSshHeader(pem(cut)), { cipher: 'aes256-ctr', kdf: 'bcrypt', keyType: null });
	assert.equal(J.openSshEncrypted(pem(cut)), true);
	assert.equal(D.isEncryptedOpenSsh(pem(cut)), true);
	assert.equal(J.signAlgFor(pem(cut)), null);
	// 앞뒤 글·CRLF 가 붙어도 블록만 읽는다
	const k = fx('ed25519-aes256-ctr.key');
	assert.equal(openSshHeader(`메모\r\n${k.replace(/\n/g, '\r\n')}\r\n끝`).keyType, 'ssh-ed25519');
	for (const f of keys) {
		assert.equal(J.openSshEncrypted(fx(f)), true, f);
		assert.equal(D.isEncryptedOpenSsh(fx(f)), true, f);
	}
});

it('머리말만 보는 곳(/jwt 의 암호 여부·서명 알고리즘, ssh-decrypt 의 isEncryptedOpenSsh)은 openssh-header.ts 를 쓴다. 끝까지 읽는 풀기·JWK 만들기는 제 파서를 둔다', () => {
	const j = fs.readFileSync(new URL('../../src/lib/jwt.ts', import.meta.url), 'utf8');
	assert.doesNotMatch(j, /'openssh-key-v1\\0'|subarray\(0, 15\)/, '머리말 바이트를 직접 읽음');
	assert.match(j, /from '\.\/openssh-header\.js'/);
	const d = fs.readFileSync(new URL('../../src/lib/ssh-decrypt.ts', import.meta.url), 'utf8');
	assert.match(d, /export function isEncryptedOpenSsh[^}]*openSshHeader\(text\)/);
});
