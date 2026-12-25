import { it } from 'vitest';
// /jwt 의 암호 걸린 개인 키 (jwt.ts decryptPrivatePem → keystore.ts toPkcs8). 정답은 OpenSSL 3.5 가 만든 키 (tests/fixtures/jwtkeys/make.sh):
// 키 4종(RSA·P-256·P-384·Ed25519) × 암호 5가지(openssl 기본 PBKDF2-SHA256+AES-256, PBKDF2-SHA1+AES-128, 3DES, PKCS#12 PBE-SHA1-3DES, scrypt)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as J from '../../src/lib/jwt.ts';
import * as K from '../../src/lib/keystore.ts';

const D = new URL('../fixtures/jwtkeys/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const KEYS = { rsa: 'RS256', p256: 'ES256', p384: 'ES384', ed25519: 'EdDSA' };
const MODES = ['default', 'aes128-sha1', 'des3', 'pbe-sha1-3des', 'scrypt'];

it('20가지 모두: 푼 PKCS#8 이 openssl 의 평문 키와 바이트까지 같고, 그 키로 서명한 토큰이 평문 키의 공개 키로 검증된다', async () => {
	let n = 0;
	for (const [k, alg] of Object.entries(KEYS)) {
		const plain = read(`${k}.pem`);
		for (const m of MODES) {
			const enc = read(`${k}-${m}.pem`);
			assert.ok(J.isEncryptedPem(enc));
			const pem = await J.decryptPrivatePem(enc, 'test-pass-1');
			assert.deepEqual(K.pemBlocks(pem)[0].der, K.pemBlocks(plain)[0].der, `${k} ${m}`);
			const key = J.parseKey(pem).key;
			const tok = J.encode({ alg, typ: 'JWT' }, { sub: 'x' }, key);
			assert.ok(J.verifyToken(tok, J.parseKey(J.publicPem(J.parseKey(plain).key)).key), `${k} ${m}`);
			n++;
		}
	}
	assert.equal(n, 20);
});

it('틀린 비밀번호·빈 비밀번호·암호 없는 키: 알아볼 수 있는 오류', async () => {
	await assert.rejects(J.decryptPrivatePem(read('rsa-default.pem'), 'nope'), /키 비밀번호가 틀렸습니다/);
	await assert.rejects(J.decryptPrivatePem(read('p256-scrypt.pem'), 'nope'), /키 비밀번호가 틀렸습니다/);
	await assert.rejects(J.decryptPrivatePem(read('rsa-pbe-sha1-3des.pem'), 'nope'), /키 비밀번호가 틀렸습니다/);
	await assert.rejects(J.decryptPrivatePem(read('rsa-default.pem'), ''), /키 비밀번호를 넣으세요/);
	await assert.rejects(J.decryptPrivatePem(read('rsa.pem'), 'test-pass-1'), /ENCRYPTED PRIVATE KEY\)가 아닙니다/);
	assert.equal(J.isEncryptedPem(read('rsa.pem')), false);
	// 비밀번호 없이 parseKey 에 넣으면 무엇을 해야 하는지 알려 준다
	assert.throws(() => J.parseKey(read('ed25519-default.pem')), /키 비밀번호를 넣으세요/);
});

it('keystore 의 암호 이름: scrypt 는 N·r·p 를, PBKDF2 는 PRF 를 밝힌다 (/keystore 에도 보임)', () => {
	const info = (f) => {
		const n = K.parseBer(K.pemBlocks(read(f))[0].der);
		return K.pbeDecrypt(n.kids[0], n.kids[1].value, 'test-pass-1').info.name;
	};
	assert.equal(info('rsa-scrypt.pem'), 'PBES2 (scrypt N=16384 r=8 p=1, AES-256-CBC)');
	assert.match(info('rsa-default.pem'), /^PBES2 \(PBKDF2-\S+, AES-256-CBC\)$/);
	assert.match(info('rsa-aes128-sha1.pem'), /^PBES2 \(PBKDF2-\S+, AES-128-CBC\)$/);
	assert.match(info('rsa-des3.pem'), /^PBES2 \(PBKDF2-\S+, 3DES-CBC\)$/);
	assert.equal(info('rsa-pbe-sha1-3des.pem'), 'PBEWithSHA1AndDESede (3DES)');
});

it('scrypt 값이 터무니없으면(메모리 256MB 넘음·p > 16) 계산하지 않고 거부한다 — 브라우저가 멈추지 않게', async () => {
	const der = Uint8Array.from(K.pemBlocks(read('rsa-scrypt.pem'))[0].der);
	// openssl 기본 scrypt 값: INTEGER N=16384 (02 02 40 00), r=8 (02 01 08), p=1 (02 01 01)
	const at = Buffer.from(der).indexOf(Buffer.from([2, 2, 0x40, 0, 2, 1, 8, 2, 1, 1]));
	assert.ok(at > 0);
	const pemOf = (d) => `-----BEGIN ENCRYPTED PRIVATE KEY-----\n${Buffer.from(d).toString('base64')}\n-----END ENCRYPTED PRIVATE KEY-----`;
	const p32 = Uint8Array.from(der);
	p32[at + 9] = 32;
	await assert.rejects(J.decryptPrivatePem(pemOf(p32), 'test-pass-1'), /scrypt 값이 너무 큽니다: N=16384 r=8 p=32/);
	assert.equal(K.SCRYPT_MAX_BYTES, 256 * 2 ** 20);
	// 경계 양쪽 (r 한 바이트만 바꿔 DER 길이를 유지): r=127 → 메모리 254MB, 받아들이고 계산 (값이 달라 비밀번호가 틀린 것으로).
	// r=129 → 258MB, 계산하지 않고 거부. 0x81 은 엄밀한 DER 이면 음수지만 berInt 는 부호 없이 읽는다 (이 시험은 상한만 본다)
	const withR = (r) => {
		const d = Uint8Array.from(der);
		d[at + 6] = r;
		return pemOf(d);
	};
	await assert.rejects(J.decryptPrivatePem(withR(127), 'test-pass-1'), /키 비밀번호가 틀렸습니다/);
	await assert.rejects(J.decryptPrivatePem(withR(129), 'test-pass-1'), /scrypt 값이 너무 큽니다: N=16384 r=129 p=1 \(메모리 258MB, 이 화면은 256MB 까지\)/);
});

it('/ssh 키 탭: 암호 걸린 PKCS#8 을 풀면 지문·공개키가 ssh-keygen 이 평문 키에서 낸 것과 같고, .pub 짝도 확인한다 (20가지)', async () => {
	const S = await import('../../src/lib/sshkey.ts');
	const D8 = await import('../../src/lib/pkcs8-decrypt.ts');
	const fps = Object.fromEntries(read('fingerprints.txt').trim().split('\n').map((l) => l.split(' ')).map(([k, , fp]) => [k, fp]));
	for (const k of Object.keys(KEYS)) {
		const pub = read(`${k}.pub`).trim();
		for (const m of MODES) {
			const enc = read(`${k}-${m}.pem`);
			const before = S.analyzePrivate(enc);
			assert.equal(before.format, 'pkcs8-encrypted');
			assert.equal(before.pub, undefined);
			const d = await D8.decryptPrivateKey(enc, 'test-pass-1');
			const r = S.analyzeUnlocked(enc, d.pem, S.analyzePrivate(enc), d.scheme);
			assert.equal(r.pub.sha256, fps[k], `${k} ${m}`);
			assert.equal(S.toOpenSshLine(r.pub).split(' ').slice(0, 2).join(' '), pub.split(' ').slice(0, 2).join(' '), `${k} ${m}`);
			assert.equal(r.encrypted, true);
			assert.equal(r.format, 'pkcs8-encrypted');
			assert.ok(r.problems.some((p) => p.title === '암호(passphrase)가 걸린 키' && p.detail.startsWith(d.scheme)), `${k} ${m}`);
			assert.ok(!r.problems.some((p) => /풀어야/.test(p.title)));
			// 함께 붙여 넣은 .pub: 짝이 맞음 / 다른 키의 .pub 는 안 맞음
			assert.equal(S.analyzeUnlocked(`${enc}\n${pub}\n`, d.pem, S.analyzePrivate(`${enc}\n${pub}\n`), d.scheme).pair?.match, true);
			const other = read(k === 'rsa' ? 'ed25519.pub' : 'rsa.pub').trim();
			assert.equal(S.analyzeUnlocked(`${enc}\n${other}\n`, d.pem, S.analyzePrivate(`${enc}\n${other}\n`), d.scheme).pair?.match, false);
		}
	}
	assert.equal((await D8.decryptPrivateKey(read('rsa-scrypt.pem'), 'test-pass-1')).scheme, 'PBES2 (scrypt N=16384 r=8 p=1, AES-256-CBC)');
});

it('틀린 비밀번호인데 CBC 패딩이 우연히 맞는 경우(약 1/256)도 "틀렸습니다": 풀린 것이 DER 이 아니면 거부', async () => {
	const D8 = await import('../../src/lib/pkcs8-decrypt.ts');
	const enc = read('ed25519-pbe-sha1-3des.pem');
	const n = K.parseBer(K.pemBlocks(enc)[0].der);
	let lucky = null;
	for (let i = 0; i < 5000 && lucky === null; i++) {
		try {
			K.pbeDecrypt(n.kids[0], n.kids[1].value, `w${i}`);
			lucky = `w${i}`;
		} catch {
			/* 패딩 틀림: 다음 */
		}
	}
	assert.ok(lucky, '패딩이 맞는 틀린 비밀번호를 5000개 안에서 찾아야 함');
	await assert.rejects(D8.decryptPrivateKey(enc, lucky), /키 비밀번호가 틀렸습니다/);
});

it('keystore toPkcs8 (/keystore "PEM 에서 추가"): 틀린 비밀번호는 패딩이 틀리든 우연히 맞든 "키 비밀번호가 틀렸습니다", 모르는 암호는 그 이름으로', () => {
	const item = K.pemBlocks(read('p256-scrypt.pem'))[0];
	assert.throws(() => K.toPkcs8(item, 'nope'), (e) => e instanceof K.BadPassword && e.message === '키 비밀번호가 틀렸습니다');
	// 패딩이 우연히 맞는 틀린 비밀번호
	const enc = K.pemBlocks(read('ed25519-pbe-sha1-3des.pem'))[0];
	const n = K.parseBer(enc.der);
	let lucky = null;
	for (let i = 0; i < 5000 && lucky === null; i++) {
		try {
			K.pbeDecrypt(n.kids[0], n.kids[1].value, `w${i}`);
			lucky = `w${i}`;
		} catch {
			/* 다음 */
		}
	}
	assert.ok(lucky);
	assert.throws(() => K.toPkcs8(enc, lucky), (e) => e instanceof K.BadPassword && e.message === '키 비밀번호가 틀렸습니다');
	// 모르는 키 유도 OID (scrypt OID 의 마지막 바이트를 바꿈) → 비밀번호 탓으로 돌리지 않는다
	const der = Uint8Array.from(item.der);
	const oid = Buffer.from(der).indexOf(Buffer.from([0x2b, 6, 1, 4, 1, 0xda, 0x47, 4, 11]));
	assert.ok(oid > 0);
	der[oid + 8] = 12;
	assert.throws(() => K.toPkcs8({ label: item.label, der }, 'test-pass-1'), (e) => !(e instanceof K.BadPassword) && /지원하지 않는 키 유도: 1\.3\.6\.1\.4\.1\.11591\.4\.12/.test(e.message));
	// 맞으면 openssl 평문과 같다
	assert.deepEqual(K.toPkcs8(item, 'test-pass-1'), K.pemBlocks(read('p256.pem'))[0].der);
});
