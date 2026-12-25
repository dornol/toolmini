import { it } from 'vitest';
// jwt.ts·rsa.ts 단위 테스트. 정답은 Node 내장 crypto (OpenSSL): 같은 키로 서로 서명하고 검증한다.
// 실제 JWT 라이브러리(PyJWT·jjwt)와의 교차 확인은 tests/docker/jwt.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as J from '../../src/lib/jwt.ts';
import * as R from '../../src/lib/rsa.ts';
import { sha256 } from '@noble/hashes/sha2.js';

const t = (name, fn) => it(name, fn, 60000);
const enc = (s) => new TextEncoder().encode(s);
const pem = (k, type, format = 'pem') => k.export({ type, format });
const DATA = enc('eyJhbGciOiJ4In0.eyJzdWIiOiIxMjMifQ');

// 모듈러스 비트 수가 8 의 배수가 아닌 키(2049·1025)는 PSS 의 emLen < k 경계를 지난다
const RSA = Object.fromEntries([2048, 2049, 1025, 3072].map((bits) => [bits, crypto.generateKeyPairSync('rsa', { modulusLength: bits })]));
const EC = { 'P-256': crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), 'P-384': crypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' }), 'P-521': crypto.generateKeyPairSync('ec', { namedCurve: 'secp521r1' }) };
const ED = { Ed25519: crypto.generateKeyPairSync('ed25519'), Ed448: crypto.generateKeyPairSync('ed448') };
const ES = { ES256: 'P-256', ES384: 'P-384', ES512: 'P-521' };

/** Node 로 서명 */
function nodeSign(alg, kp, data) {
	const h = 'sha' + alg.slice(2);
	if (alg.startsWith('RS')) return crypto.sign(h, data, kp.privateKey);
	if (alg.startsWith('PS')) return crypto.sign(h, data, { key: kp.privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: Number(alg.slice(2)) / 8 });
	if (alg.startsWith('ES')) return crypto.sign(h, data, { key: kp.privateKey, dsaEncoding: 'ieee-p1363' });
	return crypto.sign(null, data, kp.privateKey);
}
function nodeVerify(alg, kp, data, sig) {
	const h = 'sha' + alg.slice(2);
	if (alg.startsWith('RS')) return crypto.verify(h, data, kp.publicKey, sig);
	if (alg.startsWith('PS')) return crypto.verify(h, data, { key: kp.publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: Number(alg.slice(2)) / 8 }, sig);
	if (alg.startsWith('ES')) return crypto.verify(h, data, { key: kp.publicKey, dsaEncoding: 'ieee-p1363' }, sig);
	return crypto.verify(null, data, kp.publicKey, sig);
}
const cases = () => [
	...['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512'].flatMap((alg) => Object.entries(RSA).filter(([b]) => !(alg === 'PS512' && b === '1025')).map(([b, kp]) => [alg, kp, `RSA ${b}`])),
	...Object.entries(ES).map(([alg, crv]) => [alg, EC[crv], crv]),
	...Object.entries(ED).map(([crv, kp]) => ['EdDSA', kp, crv])
];

t('서명 → Node 검증, Node 서명 → 검증: RS·PS(2048·2049·1025·3072비트)·ES(P-256·384·521)·EdDSA(Ed25519·Ed448)', () => {
	for (const [alg, kp, label] of cases()) {
		const priv = J.parseKey(pem(kp.privateKey, 'pkcs8')).key;
		const pub = J.parseKey(pem(kp.publicKey, 'spki')).key;
		const sig = J.sign(alg, priv, DATA);
		assert.ok(nodeVerify(alg, kp, DATA, Buffer.from(sig)), `${alg} ${label}: 우리 서명을 Node 가 거부`);
		assert.ok(J.verify(alg, pub, DATA, sig), `${alg} ${label}: 우리 서명을 우리가 거부`);
		const ns = new Uint8Array(nodeSign(alg, kp, DATA));
		assert.ok(J.verify(alg, pub, DATA, ns), `${alg} ${label}: Node 서명을 거부`);
		// 한 바이트만 바꾸면 거부
		const bad = ns.slice();
		bad[bad.length >> 1] ^= 1;
		assert.equal(J.verify(alg, pub, DATA, bad), false, `${alg} ${label}: 바뀐 서명을 받아들임`);
		assert.equal(J.verify(alg, pub, enc('other'), ns), false, `${alg} ${label}: 다른 데이터를 받아들임`);
	}
});

t('HS256·384·512: Node HMAC 과 같음, 짧은 시크릿 경고', () => {
	const secret = crypto.randomBytes(64);
	const k = J.secretKey(secret.toString('base64'), 'base64');
	for (const alg of ['HS256', 'HS384', 'HS512']) {
		const want = crypto.createHmac('sha' + alg.slice(2), secret).update(DATA).digest();
		assert.deepEqual(Buffer.from(J.sign(alg, k, DATA)), want, alg);
		assert.ok(J.verify(alg, k, DATA, new Uint8Array(want)));
	}
	assert.match(J.weakSecret('HS256', J.secretKey('short', 'utf8')), /5바이트입니다\. HS256는 32바이트/);
	assert.equal(J.weakSecret('HS256', k), null);
	assert.deepEqual(J.secretKey('00ff', 'hex').k, new Uint8Array([0, 255]));
});

t('키 형식: PKCS#8·PKCS#1·SEC1·SPKI·JWK·JWKS 가 같은 키, 공개 키 PEM·JWK 내보내기가 Node 와 같음', async () => {
	const kp = RSA[2048];
	const a = J.parseKey(pem(kp.privateKey, 'pkcs8')).key;
	const b = J.parseKey(pem(kp.privateKey, 'pkcs1')).key;
	const c = J.parseKey(JSON.stringify(kp.privateKey.export({ format: 'jwk' }))).key;
	for (const k of [b, c]) for (const f of ['n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi']) assert.equal(k[f], a[f], f);
	assert.equal(J.parseKey(pem(kp.publicKey, 'pkcs1')).key.n, a.n);
	const ec = EC['P-384'];
	const e1 = J.parseKey(pem(ec.privateKey, 'sec1')).key;
	assert.deepEqual([e1.crv, Buffer.from(e1.d).toString('hex')], ['P-384', Buffer.from(J.parseKey(pem(ec.privateKey, 'pkcs8')).key.d).toString('hex')]);
	assert.deepEqual(e1.pub, J.parseKey(pem(ec.publicKey, 'spki')).key.pub);
	// 공개 키 내보내기
	for (const kp2 of [RSA[2049], EC['P-521'], ED.Ed25519, ED.Ed448]) {
		const k = J.parseKey(pem(kp2.privateKey, 'pkcs8')).key;
		assert.equal(J.publicPem(J.publicOf(k)).trim(), pem(kp2.publicKey, 'spki').trim());
		const jwk = kp2.publicKey.export({ format: 'jwk' });
		assert.deepEqual(J.toJwk(J.publicOf(k)), jwk);
	}
	// JWKS: kid 로 고름, 여러 개인데 kid 가 없으면 알려 줌
	const jwks = JSON.stringify({ keys: [{ ...EC['P-256'].publicKey.export({ format: 'jwk' }), kid: 'a' }, { ...ED.Ed25519.publicKey.export({ format: 'jwk' }), kid: 'b' }] });
	assert.equal(J.parseKey(jwks, 'b').key.crv, 'Ed25519');
	assert.throws(() => J.parseKey(jwks), /키가 2개 있습니다/);
	assert.throws(() => J.parseKey(pem(RSA[2048].privateKey, 'pkcs8', 'pem').replace('PRIVATE KEY', 'X').replace('PRIVATE KEY', 'X')), /지원하지 않는 PEM 종류/);
	// 암호 걸린 PKCS#8 (Node 가 만든 것): 비밀번호 없이는 그렇다고 알리고, 비밀번호로 풀면 같은 키 (openssl 이 만든 20가지는 jwt-enc.test.mjs)
	const encPem = kp.privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'x' });
	assert.throws(() => J.parseKey(encPem), /키 비밀번호를 넣으세요/);
	assert.deepEqual(J.parseKey(await J.decryptPrivatePem(encPem, 'x')).key, J.parseKey(kp.privateKey.export({ type: 'pkcs8', format: 'pem' })).key);
});

t('토큰: encode → Node 로 확인, 잘못 만든 토큰(DER ES 서명·alg none·자른 RSA 서명)', () => {
	const kp = EC['P-256'];
	const key = J.parseKey(pem(kp.privateKey, 'pkcs8')).key;
	const tok = J.encode({ alg: 'ES256', typ: 'JWT' }, { sub: '123', name: '홍길동' }, key);
	const [h, p, s] = tok.split('.');
	assert.ok(nodeVerify('ES256', kp, enc(`${h}.${p}`), Buffer.from(J.unb64url(s))));
	assert.equal(JSON.parse(Buffer.from(J.unb64url(p)).toString()).name, '홍길동');
	assert.ok(J.verifyToken(tok, J.publicOf(key)));
	// Java Signature 결과(DER)를 그대로 넣은 ES 토큰
	const der = crypto.sign('sha256', enc(`${h}.${p}`), kp.privateKey);
	assert.throws(() => J.verifyToken(`${h}.${p}.${J.b64url(der)}`, J.publicOf(key)), /서명이 DER 형식입니다/);
	assert.throws(() => J.verify('none', key, DATA, new Uint8Array()), /none/);
	// RS: 앞의 0 을 뺀 짧은 서명은 JWS 에서 거부
	const rk = J.parseKey(pem(RSA[2048].privateKey, 'pkcs8')).key;
	let sig;
	for (let i = 0; i < 2000 && !sig; i++) {
		const d = enc(`m${i}`);
		const x = J.sign('RS256', rk, d);
		if (x[0] === 0) sig = [d, x];
	}
	if (sig) assert.equal(J.verify('RS256', J.publicOf(rk), sig[0], sig[1].subarray(1)), false);
});

t('rsa.ts: 인증서 쪽 쓰임(솔트 길이·MGF 해시가 다른 PSS, 길이 느슨한 PKCS#1)', () => {
	const kp = RSA[2048];
	const k = J.parseKey(pem(kp.privateKey, 'pkcs8')).key;
	// 솔트 20바이트 (OpenSSL 의 옛 기본·인증서에서 흔함)
	const s20 = new Uint8Array(crypto.sign('sha256', DATA, { key: kp.privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 20 }));
	assert.ok(R.pssVerify(k.n, k.e, sha256, sha256(DATA), s20, 20));
	assert.equal(R.pssVerify(k.n, k.e, sha256, sha256(DATA), s20, 32), false);
	// 솔트 0
	const s0 = R.pssSign(k, sha256, sha256(DATA), new Uint8Array());
	assert.ok(crypto.verify('sha256', DATA, { key: kp.publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 0 }, s0));
	// PKCS#1: 서명이 모듈러스보다 크면 거부, 길이 느슨함은 strictLength 로만 막음
	const sig = R.pkcs1Sign(k, 'SHA-256', sha256(DATA));
	assert.ok(crypto.verify('sha256', DATA, kp.publicKey, sig));
	assert.equal(R.pkcs1Verify(k.n, k.e, 'SHA-256', sha256(DATA), R.i2osp(k.n, 256)), false);
	assert.equal(R.pkcs1Verify(k.n, k.e, 'SHA-256', sha256(DATA), new Uint8Array([0, ...sig])), false);
	assert.throws(() => R.rsaPrivate({ n: k.n, e: k.e }, 5n), /개인 키가 필요/);
	// CRT 없이(d 만)도 같은 서명
	assert.deepEqual(R.pkcs1Sign({ n: k.n, e: k.e, d: k.d }, 'SHA-256', sha256(DATA)), sig);
});
