import { it } from 'vitest';
// pq.ts 를 OpenSSL 3.5 와 맞춘다 (tests/fixtures/pq, make.sh 로 다시 만듦): 같은 seed 로 만든 키의 PEM(SPKI·PKCS#8 seed 형식)이
// 바이트까지 같고, OpenSSL 의 서명을 우리 공개키로 확인하고, OpenSSL 의 ML-KEM 암호문을 우리 개인키로 풀면 같은 공유 비밀
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../../src/lib/pq.ts';

const FX = new URL('../fixtures/pq/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, FX));
const KEYS = fs.readFileSync(new URL('keys.tsv', FX), 'utf8').trim().split('\n').map((l) => l.split('\t'));
const MSG = new Uint8Array(read('msg.txt'));

it('18개 알고리즘 전부: 같은 seed → OpenSSL 과 같은 공개키·개인키 PEM', () => {
	assert.equal(KEYS.length, 18);
	assert.deepEqual(KEYS.map(([a]) => a).sort(), P.ALGORITHMS.map((a) => a.name).sort());
	for (const [alg, seedHex] of KEYS) {
		const k = P.generatePqKey(alg, new Uint8Array(Buffer.from(seedHex, 'hex')));
		assert.equal(k.pem.public, read(`${alg}.pub.pem`).toString(), `${alg} 공개키`);
		assert.equal(k.pem.private, read(`${alg}.pem`).toString(), `${alg} 개인키`);
	}
});

it('OpenSSL 서명(ML-DSA·SLH-DSA)을 확인하고, 크기가 FIPS 204·205 와 같다', () => {
	for (const [alg, seedHex] of KEYS.filter(([a]) => !a.startsWith('ML-KEM'))) {
		const k = P.generatePqKey(alg, new Uint8Array(Buffer.from(seedHex, 'hex')));
		const sig = new Uint8Array(read(`${alg}.sig`));
		const def = P.findAlg(alg);
		assert.equal(sig.length, P.sizes(alg).signature, `${alg} 서명 길이`);
		assert.ok(def.impl.verify(sig, MSG, k.publicKey), `${alg} 서명 확인`);
		const bad = MSG.slice();
		bad[0] ^= 1;
		assert.ok(!def.impl.verify(sig, bad, k.publicKey), `${alg} 바뀐 메시지`);
	}
});

it('OpenSSL 이 캡슐화한 ML-KEM 암호문을 우리 개인키로 풀면 같은 공유 비밀', () => {
	for (const [alg, seedHex] of KEYS.filter(([a]) => a.startsWith('ML-KEM'))) {
		const k = P.generatePqKey(alg, new Uint8Array(Buffer.from(seedHex, 'hex')));
		const ct = new Uint8Array(read(`${alg}.ct`));
		assert.equal(ct.length, P.sizes(alg).cipherText, alg);
		assert.deepEqual(Buffer.from(P.findAlg(alg).impl.decapsulate(ct, k.secretKey)), read(`${alg}.ss`), alg);
	}
});

it('ML-DSA JWK(AKP): priv 는 seed, pub 는 공개키 / seed 길이가 틀리면 알린다', () => {
	const [alg, seedHex] = KEYS.find(([a]) => a === 'ML-DSA-65');
	const k = P.generatePqKey(alg, new Uint8Array(Buffer.from(seedHex, 'hex')));
	assert.equal(Buffer.from(k.jwk.private.priv, 'base64url').toString('hex'), seedHex);
	assert.deepEqual(new Uint8Array(Buffer.from(k.jwk.public.pub, 'base64url')), k.publicKey);
	assert.throws(() => P.generatePqKey(alg, new Uint8Array(31)), /32바이트/);
});
