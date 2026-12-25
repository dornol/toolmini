import { it } from 'vitest';
// /x509 에 함께 넣은 개인 키가 어느 인증서와 짝인지 (keymatch.ts · x509.ts parseInputText). 정답: OpenSSL 이 만든 키와 그 키로 발급한 인증서
// (tests/fixtures/keystore: CA·중간·잎 사슬, PKCS#8·PKCS#1·SEC1·암호 걸린 PKCS#8 / tests/fixtures/jwtkeys: scrypt 로 암호 건 P-256 + 자체 서명)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseInputText } from '../../src/lib/x509.ts';
import { matchKeys } from '../../src/lib/keymatch.ts';

const ks = (f) => fs.readFileSync(new URL(`../fixtures/keystore/${f}`, import.meta.url), 'utf8');
const jk = (f) => fs.readFileSync(new URL(`../fixtures/jwtkeys/${f}`, import.meta.url), 'utf8');
const run = async (text, pw) => {
	const input = parseInputText(text);
	const certs = input.items.filter((i) => i.kind === 'certificate').map((i) => i.cert);
	const csrs = input.items.filter((i) => i.kind === 'csr').map((i) => i.csr);
	return { input, certs, csrs, r: await matchKeys(input.keys ?? [], certs, pw, csrs) };
};
const CHAIN = ks('leaf.crt') + ks('int.crt') + ks('ca.crt');

it('사슬(잎·중간·CA) 과 키를 함께 넣으면 그 키의 인증서만 짝: PKCS#8·PKCS#1(RSA)·SEC1(EC)', async () => {
	for (const [key, at] of [['leaf.key', 0], ['leaf-sec1.key', 0], ['int.key', 1], ['int-pkcs1.key', 1], ['ca.key', 2]]) {
		const { r, certs, input } = await run(ks(key) + CHAIN);
		assert.equal(certs.length, 3);
		assert.equal(input.items.length, 3, '키는 인증서 목록에 끼지 않는다');
		assert.equal(r.length, 1);
		assert.deepEqual([r[0].matches, r[0].error], [[at], undefined], key);
	}
	// 키 두 개를 함께 넣어도 각각
	const { r } = await run(ks('leaf.key') + ks('ca.key') + CHAIN);
	assert.deepEqual(r.map((k) => k.matches), [[0], [2]]);
});

it('다른 키: 어느 인증서와도 짝이 아니다 (nginx key values mismatch 상황)', async () => {
	const { r } = await run(jk('rsa.pem') + CHAIN);
	assert.deepEqual([r[0].matches, r[0].error], [[], undefined]);
	const { r: r2 } = await run(jk('p256.pem') + CHAIN);
	assert.deepEqual(r2[0].matches, []);
	// 알고리즘이 같아도 다른 키면 아니다 (P-256 자체 서명 vs 다른 P-256 키)
	const { r: r3 } = await run(ks('leaf-sec1.key') + jk('p256.crt'));
	assert.deepEqual(r3[0].matches, []);
});

it('암호 걸린 키: 비밀번호 없으면 그렇다고, 틀리면 틀렸다고, 맞으면 짝 (OpenSSL PBES2·scrypt)', async () => {
	for (const [key, cert, pw] of [[ks('leaf-enc.key'), CHAIN, 'keypw123'], [jk('p256-scrypt.pem'), jk('p256.crt'), 'test-pass-1']]) {
		const none = (await run(key + cert)).r[0];
		assert.deepEqual([none.needPassword, none.matches], [true, []]);
		assert.match(none.error, /키 비밀번호를 넣으면/);
		const bad = (await run(key + cert, 'nope')).r[0];
		assert.deepEqual([bad.needPassword, bad.error], [true, '키 비밀번호가 틀렸습니다']);
		assert.deepEqual((await run(key + cert, pw)).r[0].matches, [0]);
	}
});

it('키 블록 다루기: OpenSSH 키는 알리고 건너뜀, 옛 OpenSSL 암호(Proc-Type)는 푸는 방법 안내, 키만 넣으면 인증서 없음', async () => {
	const ossh = fs.readFileSync(new URL('../fixtures/sshkey/keys/ed25519', import.meta.url), 'utf8');
	const a = parseInputText(ossh + CHAIN);
	assert.equal(a.keys.length, 0);
	assert.ok(a.notices.some((n) => /OpenSSH 개인 키는 인증서와 짝을 맞추지 않습니다/.test(n)));
	const legacy = fs.readFileSync(new URL('../fixtures/sshkey/keys/rsa-pem-enc', import.meta.url), 'utf8');
	assert.match(legacy, /Proc-Type: 4,ENCRYPTED/);
	const { r } = await run(legacy + CHAIN);
	assert.match(r[0].error, /옛 OpenSSL 암호\(Proc-Type: 4,ENCRYPTED\)/);
	const only = await run(ks('leaf.key'));
	assert.deepEqual([only.certs.length, only.r[0].matches], [0, []]);
	// 개인 키가 없으면 keystore.ts 를 부르지 않고 빈 결과
	assert.deepEqual(await matchKeys([], []), []);
	assert.equal(parseInputText(CHAIN).keys.length, 0);
});

it('CSR 도: 그 키로 만든 CSR 은 짝 (OpenSSL req 로 만든 잎·중간 CSR), 다른 키의 CSR 은 아님, 인증서와 함께면 따로 본다', async () => {
	for (const [key, csr] of [['leaf.key', 'leaf.csr'], ['leaf-sec1.key', 'leaf.csr'], ['int.key', 'int.csr'], ['int-pkcs1.key', 'int.csr']]) {
		const { r, csrs } = await run(ks(key) + ks(csr));
		assert.equal(csrs.length, 1);
		assert.deepEqual([r[0].csrMatches, r[0].matches], [[0], []], `${key} ${csr}`);
	}
	assert.deepEqual((await run(ks('leaf.key') + ks('int.csr'))).r[0].csrMatches, []);
	// CSR 과 인증서를 함께: CSR 은 맞는데 인증서는 다른 키 것 (이 CSR 로 받은 인증서가 아님)
	const mix = (await run(ks('leaf.key') + ks('leaf.csr') + ks('int.crt'))).r[0];
	assert.deepEqual([mix.csrMatches, mix.matches], [[0], []]);
	// 둘 다 맞음
	const both = (await run(ks('leaf.key') + ks('leaf.csr') + ks('int.csr') + CHAIN)).r[0];
	assert.deepEqual([both.csrMatches, both.matches], [[0], [0]]);
	// 암호 걸린 키도 비밀번호를 넣으면 CSR 짝
	assert.deepEqual((await run(ks('leaf-enc.key') + ks('leaf.csr'), 'keypw123')).r[0].csrMatches, [0]);
});
