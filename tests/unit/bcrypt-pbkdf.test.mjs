import { it } from 'vitest';
// /ssh 키 탭의 OpenSSH 암호 키 풀기 (bcrypt-pbkdf.ts · ssh-decrypt.ts). 정답:
//  - Blowfish 초기 표: bcryptjs 가 싣고 있는 표 (P_ORIG·S_ORIG). 우리는 π 를 계산해 만든다
//  - bcrypt_pbkdf: Python bcrypt.kdf (pyca/bcrypt 4.3) 가 낸 값 (tests/fixtures/sshenc/kdf.json)
//  - 키: ssh-keygen 10.0 이 암호 8가지 × 키 3종으로 건 것과 기본값 (tests/fixtures/sshenc/make.sh). 주석과 ssh-keygen -y 공개키가 정답
//  풀린 키를 ssh-keygen 이 비밀번호 없이 다시 읽는지는 tests/docker/sshenc.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { piWords, bcryptPbkdf } from '../../src/lib/bcrypt-pbkdf.ts';
import * as D from '../../src/lib/ssh-decrypt.ts';
import * as S from '../../src/lib/sshkey.ts';

const dir = new URL('../fixtures/sshenc/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, dir), 'utf8');
const CIPHERS = ['aes256-ctr', 'aes128-ctr', 'aes192-ctr', 'aes128-cbc', 'aes256-cbc', 'aes128-gcm', 'aes256-gcm', 'chacha20-poly1305'];
const TYPES = ['ed25519', 'rsa', 'ecdsa'];
const pubOf = (line) => line.trim().split(' ').slice(0, 2).join(' ');

it('Blowfish 초기 표(π 의 16진 자리) 1042개가 bcryptjs 의 P_ORIG·S_ORIG 와 같다', () => {
	const src = fs.readFileSync(new URL('../../node_modules/bcryptjs/index.js', import.meta.url), 'utf8');
	const arr = (name) => src.match(new RegExp(`var ${name} = \\[([^\\]]*)\\]`))[1].match(/0x[0-9a-f]+/gi).map(Number);
	const want = [...arr('P_ORIG'), ...arr('S_ORIG')];
	assert.equal(want.length, 18 + 1024);
	assert.deepEqual([...piWords()], want);
	assert.equal(piWords(), piWords(), '한 번만 계산해 둔다');
});

it('bcrypt_pbkdf: Python bcrypt.kdf 와 같다 (길이 16~77·반복 1~16·한글 비밀번호·긴 솔트, 32바이트 경계를 넘는 흩어 놓기 포함)', () => {
	const cases = JSON.parse(read('kdf.json'));
	assert.equal(cases.length, 5);
	for (const c of cases) assert.equal(Buffer.from(bcryptPbkdf(Buffer.from(c.pass, 'hex'), Buffer.from(c.salt, 'hex'), c.len, c.rounds)).toString('hex'), c.key, JSON.stringify(c));
	assert.throws(() => bcryptPbkdf(Buffer.from('x'), Buffer.from('s'), 32, 0), /값이 맞지 않습니다/);
	assert.throws(() => bcryptPbkdf(Buffer.from('x'), new Uint8Array(0), 32, 1), /값이 맞지 않습니다/);
});

it('ssh-keygen 이 건 키 25개: 풀면 주석·공개키가 정답과 같고, 암호·KDF·반복은 원래 값으로 남는다', () => {
	let n = 0;
	for (const t of TYPES)
		for (const c of CIPHERS) {
			const text = read(`${t}-${c}.key`);
			const orig = S.analyzePrivate(text);
			assert.equal(orig.encrypted, true);
			assert.equal(orig.comment, undefined, '주석은 암호 안에 있다');
			assert.ok(D.isEncryptedOpenSsh(text));
			const d = D.decryptOpenSsh(text, 'test-pass-1');
			assert.equal(d.rounds, 4);
			assert.ok(!D.isEncryptedOpenSsh(d.pem));
			const r = S.analyzeUnlocked(text, d.pem, orig);
			assert.equal(r.comment, `fixture-${t}-${c}`);
			assert.equal(pubOf(S.toOpenSshLine(r.pub)), pubOf(read(`${t}-${c}.pub`)));
			assert.deepEqual([r.format, r.encrypted, r.cipher, r.kdf, r.rounds], ['openssh', true, d.cipher, 'bcrypt', 4]);
			assert.equal(r.formatLabel, 'OpenSSH (openssh-key-v1, 암호 걸림 · 풀어서 읽음)');
			assert.ok(!r.problems.some((p) => p.level === 'error'), `${t} ${c}: ${r.problems.map((p) => p.title)}`);
			assert.equal(r.problems.filter((p) => p.title === '암호(passphrase)가 걸린 키').length, 1);
			// 함께 넣은 .pub 짝
			assert.equal(S.analyzeUnlocked(`${text}\n${read(`${t}-${c}.pub`)}`, d.pem, orig).pair?.match, true);
			n++;
		}
	assert.equal(n, 24);
	const def = read('default.key');
	const d = D.decryptOpenSsh(def, 'test-pass-1');
	assert.deepEqual([d.cipher, d.rounds], ['aes256-ctr', 24]);
	assert.equal(S.analyzeUnlocked(def, d.pem, S.analyzePrivate(def)).comment, 'fixture-default');
});

it('틀린 비밀번호는 방식마다 다른 길로 걸러진다: CTR·CBC 는 확인용 숫자, GCM·chacha20-poly1305 는 인증 태그', () => {
	for (const c of CIPHERS) assert.throws(() => D.decryptOpenSsh(read(`ed25519-${c}.key`), 'test-pass-2'), /키 비밀번호가 틀렸습니다/, c);
	assert.throws(() => D.decryptOpenSsh(read('rsa-aes256-ctr.key'), ''), /암호 걸린 개인 키입니다: 키 비밀번호를 넣으세요$/);
});

const der = (text) => Buffer.from(text.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''), 'base64');
const pem = (b) => `-----BEGIN OPENSSH PRIVATE KEY-----\n${b.toString('base64')}\n-----END OPENSSH PRIVATE KEY-----\n`;

it('인증 암호는 암호문 한 바이트만 바뀌어도 거부 (맞는 비밀번호라도), CTR 은 확인용 숫자가 깨지면 거부', () => {
	for (const c of ['aes256-gcm', 'chacha20-poly1305', 'aes256-ctr']) {
		const b = der(read(`ed25519-${c}.key`));
		// 공개키 덩어리(string "ssh-ed25519" + string 32바이트) 다음이 암호문 길이, 그 뒤 첫 블록에 확인용 숫자가 있다
		const encStart = b.indexOf(Buffer.from('ssh-ed25519')) + 11 + 4 + 32 + 4;
		const tampered = Buffer.from(b);
		tampered[encStart + 1] ^= 1;
		assert.throws(() => D.decryptOpenSsh(pem(tampered), 'test-pass-1'), /틀렸습니다/, c);
		// 끝(패딩) 바이트: 확인용 숫자로는 모른다. 인증 암호만 태그로 잡고, CTR 은 무결성이 없어 그대로 풀린다 (OpenSSH 도 같음)
		const tail = Buffer.from(b);
		tail[b.length - (c === 'aes256-ctr' ? 0 : 16) - 1] ^= 1;
		if (c === 'aes256-ctr') assert.ok(D.decryptOpenSsh(pem(tail), 'test-pass-1').pem);
		else assert.throws(() => D.decryptOpenSsh(pem(tail), 'test-pass-1'), /틀렸습니다/, c);
		// 건드리지 않은 것은 풀린다 (위치 계산이 맞는지)
		assert.ok(D.decryptOpenSsh(pem(b), 'test-pass-1').pem);
	}
});

it('반복 횟수가 상한(2000)을 넘으면 계산하지 않는다, 암호 없는 키·다른 블록은 그렇다고 알린다', () => {
	const b = der(read('ed25519-aes256-ctr.key'));
	// kdfoptions: string(salt 16) + u32 rounds=4 → 그 4바이트를 바꾼다
	const at = b.indexOf(Buffer.from([0, 0, 0, 4]), b.indexOf(Buffer.from('bcrypt')) + 6 + 4 + 4 + 16);
	const big = Buffer.from(b);
	big.writeUInt32BE(D.MAX_ROUNDS + 1, at);
	assert.throws(() => D.decryptOpenSsh(pem(big), 'test-pass-1'), /반복 횟수가 너무 큽니다: 2001/);
	const plain = D.decryptOpenSsh(read('ed25519-aes256-ctr.key'), 'test-pass-1').pem;
	assert.throws(() => D.decryptOpenSsh(plain, 'x'), /암호가 걸리지 않은 키/);
	assert.throws(() => D.decryptOpenSsh('-----BEGIN PRIVATE KEY-----\nAA==\n-----END PRIVATE KEY-----', 'x'), /OpenSSH 개인키/);
	assert.equal(D.isEncryptedOpenSsh('nothing'), false);
	// 잘린 키
	assert.throws(() => D.decryptOpenSsh(pem(b.subarray(0, 60)), 'x'), /끊겼습니다/);
});
