import { it } from 'vitest';
// openssh-jwk.ts: /jwt 서명 탭이 OpenSSH 개인키를 쓰도록 JWK 로. 키는 ssh-keygen 10.0 이 만든 것 (tests/fixtures/sshenc, 암호 test-pass-1).
// 개인 값 전체가 ssh-keygen 의 PEM 변환과 같은지는 Docker 시험(tests/docker/sshenc.test.mjs)이 지금 만든 키로 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as O from '../../src/lib/openssh-jwk.ts';
import * as J from '../../src/lib/jwt.ts';
import { decryptOpenSsh } from '../../src/lib/ssh-decrypt.ts';

const fx = (f) => fs.readFileSync(new URL(`../fixtures/sshenc/${f}`, import.meta.url), 'utf8');
const PW = 'test-pass-1';
const CIPHERS = ['aes128-cbc', 'aes128-ctr', 'aes128-gcm', 'aes192-ctr', 'aes256-cbc', 'aes256-ctr', 'aes256-gcm', 'chacha20-poly1305'];
const big = (s) => BigInt('0x' + Buffer.from(s, 'base64url').toString('hex'));
/** ssh 공개키 blob 의 문자열들 */
const blobParts = (pub) => {
	const b = Buffer.from(pub.split(' ')[1], 'base64');
	const out = [];
	for (let o = 0; o < b.length; ) {
		const n = b.readUInt32BE(o);
		out.push(b.subarray(o + 4, o + 4 + n));
		o += 4 + n;
	}
	return out;
};

it('키 3종 × 암호 8가지: 공개 부분이 ssh-keygen 의 .pub 와 같고, 개인 값이 수학적으로 맞고, Node crypto 가 그 JWK 로 서명·검증한다', () => {
	for (const t of ['ed25519', 'ecdsa', 'rsa'])
		for (const c of CIPHERS) {
			const name = `${t}-${c}`;
			const r = O.openSshPrivateJwk(fx(`${name}.key`), PW);
			assert.equal(r.comment, `fixture-${name}`);
			const parts = blobParts(fx(`${name}.pub`));
			const priv = crypto.createPrivateKey({ key: r.jwk, format: 'jwk' });
			const pub = crypto.createPublicKey(priv).export({ format: 'jwk' });
			if (t === 'ed25519') {
				assert.deepEqual([r.type, r.alg, r.jwk.crv], ['ssh-ed25519', 'EdDSA', 'Ed25519']);
				assert.equal(r.jwk.x, parts[1].toString('base64url'), name);
				assert.equal(pub.x, r.jwk.x, `${name}: seed 에서 나온 공개 키`);
			} else if (t === 'ecdsa') {
				assert.deepEqual([r.type, r.alg, r.jwk.crv], ['ecdsa-sha2-nistp256', 'ES256', 'P-256']);
				assert.equal(Buffer.concat([Buffer.of(4), Buffer.from(r.jwk.x, 'base64url'), Buffer.from(r.jwk.y, 'base64url')]).toString('hex'), parts[2].toString('hex'), name);
				assert.deepEqual([pub.x, pub.y], [r.jwk.x, r.jwk.y], `${name}: d 에서 나온 공개 점`);
				assert.equal(Buffer.from(r.jwk.d, 'base64url').length, 32);
			} else {
				assert.deepEqual([r.type, r.alg], ['ssh-rsa', 'RS256']);
				const strip = (b) => b.subarray(b[0] === 0 ? 1 : 0).toString('base64url');
				assert.deepEqual([r.jwk.e, r.jwk.n], [strip(parts[1]), strip(parts[2])], name);
				const [n, e, d, p, q] = ['n', 'e', 'd', 'p', 'q'].map((k) => big(r.jwk[k]));
				assert.equal(p * q, n);
				assert.equal(big(r.jwk.dp), d % (p - 1n));
				assert.equal(big(r.jwk.dq), d % (q - 1n));
				assert.equal((big(r.jwk.qi) * q) % p, 1n);
				assert.equal((e * big(r.jwk.dp)) % (p - 1n), 1n);
			}
			const msg = Buffer.from('openssh-jwk');
			const sig = crypto.sign(t === 'ed25519' ? null : 'sha256', msg, priv);
			assert.ok(crypto.verify(t === 'ed25519' ? null : 'sha256', msg, crypto.createPublicKey(priv), sig), name);
			// jwt.ts 로도: 이 JWK 로 서명한 토큰이 검증된다
			const k = J.parseKey(JSON.stringify(r.jwk)).key;
			assert.ok(J.verifyToken(J.encode({ alg: r.alg }, { sub: 'x' }, k), J.publicOf(k)), name);
		}
});

it('암호 없는 키 (앱이 푼 것과, 기본 설정 default.key 를 푼 것): 같은 JWK, 비밀번호 필요 없음', () => {
	for (const f of ['ed25519-aes256-ctr.key', 'rsa-chacha20-poly1305.key', 'ecdsa-aes128-gcm.key', 'default.key']) {
		const plain = decryptOpenSsh(fx(f), PW).pem;
		assert.equal(J.openSshEncrypted(plain), false);
		assert.deepEqual(O.openSshPrivateJwk(plain), O.openSshPrivateJwk(fx(f), PW), f);
	}
});

it('openSshEncrypted: 암호 이름만 읽어 판단 (암호 8가지 모두 true), OpenSSH 가 아니면 null', () => {
	for (const t of ['ed25519', 'ecdsa', 'rsa']) for (const c of CIPHERS) assert.equal(J.openSshEncrypted(fx(`${t}-${c}.key`)), true, `${t}-${c}`);
	assert.equal(J.openSshEncrypted(fx('default.key')), true);
	assert.equal(J.openSshEncrypted('-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----'), null);
	assert.equal(J.openSshEncrypted('-----BEGIN OPENSSH PRIVATE KEY-----\nbm90LW9wZW5zc2g=\n-----END OPENSSH PRIVATE KEY-----'), null);
	assert.equal(J.openSshEncrypted(''), null);
});

it('오류: 비밀번호 없음·틀림, OpenSSH 가 아님, 끊긴 키. parseKey 는 OpenSSH 개인 키에 서명 탭을 안내', () => {
	assert.throws(() => O.openSshPrivateJwk(fx('ed25519-aes256-ctr.key')), /키 비밀번호를 넣으세요/);
	assert.throws(() => O.openSshPrivateJwk(fx('ed25519-aes256-ctr.key'), 'wrong'), /키 비밀번호가 틀렸습니다/);
	assert.throws(() => O.openSshPrivateJwk('-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----'), /OpenSSH 개인키/);
	const plain = decryptOpenSsh(fx('rsa-aes256-ctr.key'), PW).pem;
	const body = plain.split('\n').slice(1, -2).join('');
	const cut = `-----BEGIN OPENSSH PRIVATE KEY-----\n${body.slice(0, Math.floor(body.length / 2 / 4) * 4)}\n-----END OPENSSH PRIVATE KEY-----\n`;
	assert.throws(() => O.openSshPrivateJwk(cut), /끊겼습니다/);
	assert.throws(() => J.parseKey(fx('ed25519-aes256-ctr.key')), /서명 탭에서 바로 쓸 수 있습니다/);
});

it('EC 개인 값이 짧을 때 (앞 바이트가 0 이라 mpint 가 짧아짐): 곡선 크기로 채워 Node 가 만든 JWK 와 같다. 직접 짠 openssh-key-v1 파일', () => {
	const str = (b) => {
		const x = Buffer.isBuffer(b) ? b : Buffer.from(b);
		const l = Buffer.alloc(4);
		l.writeUInt32BE(x.length);
		return Buffer.concat([l, x]);
	};
	const mpint = (b) => {
		let i = 0;
		while (i < b.length - 1 && b[i] === 0) i++;
		const v = b.subarray(i);
		return str(v[0] & 0x80 ? Buffer.concat([Buffer.of(0), v]) : v);
	};
	for (const [curve, crv, size] of [['nistp256', 'P-256', 32], ['nistp384', 'P-384', 48]]) {
		let jwk;
		for (let i = 0; i < 5000; i++) {
			const k = crypto.generateKeyPairSync('ec', { namedCurve: crv }).privateKey.export({ format: 'jwk' });
			if (Buffer.from(k.d, 'base64url')[0] === 0) {
				jwk = k;
				break;
			}
		}
		assert.ok(jwk, `${crv}: 앞 바이트가 0 인 키를 찾지 못함`);
		const q = Buffer.concat([Buffer.of(4), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
		const type = `ecdsa-sha2-${curve}`;
		const pubBlob = Buffer.concat([str(type), str(curve), str(q)]);
		let priv = Buffer.concat([Buffer.from('a1b2c3d4a1b2c3d4', 'hex'), str(type), str(curve), str(q), mpint(Buffer.from(jwk.d, 'base64url')), str('made-by-node')]);
		for (let i = 1; priv.length % 8; i++) priv = Buffer.concat([priv, Buffer.of(i)]);
		const file = Buffer.concat([Buffer.from('openssh-key-v1\0'), str('none'), str('none'), str(''), Buffer.from([0, 0, 0, 1]), str(pubBlob), str(priv)]);
		const pem = `-----BEGIN OPENSSH PRIVATE KEY-----\n${file.toString('base64').replace(/.{70}/g, '$&\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;
		const r = O.openSshPrivateJwk(pem);
		assert.equal(Buffer.from(r.jwk.d, 'base64url').length, size, crv);
		assert.deepEqual(r.jwk, { kty: 'EC', crv, x: jwk.x, y: jwk.y, d: jwk.d }, crv);
		assert.equal(r.comment, 'made-by-node');
	}
});

it('검증 칸의 OpenSSH 공개 키 한 줄 (.pub): ssh-keygen 의 .pub 25개가 개인 키에서 나온 공개 JWK 와 같고, 그 키로 서명한 토큰이 검증된다', () => {
	const files = fs.readdirSync(new URL('../fixtures/sshenc/', import.meta.url)).filter((f) => f.endsWith('.pub'));
	assert.equal(files.length, 25);
	for (const f of files) {
		const line = fx(f).trim();
		const r = O.openSshPrivateJwk(fx(f.replace(/\.pub$/, '.key')), PW);
		const p = J.parseKey(line);
		assert.match(p.source, /^OpenSSH 공개 키 \(fixture-|^OpenSSH 공개 키/);
		const { d, p: _p, q, dp, dq, qi, ...pub } = r.jwk;
		assert.deepEqual(J.toJwk(p.key), J.toJwk(J.publicOf(J.parseKey(JSON.stringify(r.jwk)).key)), f);
		assert.deepEqual(Object.fromEntries(Object.entries(J.toJwk(p.key)).filter(([k]) => k in pub)), pub, f);
		const tok = J.encode({ alg: r.alg }, { sub: 'x' }, J.parseKey(JSON.stringify(r.jwk)).key);
		assert.ok(J.verifyToken(tok, p.key), f);
	}
});

it('.pub 줄: Node 가 만든 P-384·P-521·RSA 4096 키를 직접 .pub 로 써도 같은 공개 키. 종류가 어긋나거나 끊긴 줄은 오류, HS 토큰에 넣으면 알고리즘 혼동', () => {
	const str = (b) => {
		const l = Buffer.alloc(4);
		l.writeUInt32BE(b.length);
		return Buffer.concat([l, b]);
	};
	const mp = (b64) => {
		const v = Buffer.from(b64, 'base64url');
		return str(v[0] & 0x80 ? Buffer.concat([Buffer.of(0), v]) : v);
	};
	const cases = [
		['ec', { namedCurve: 'P-384' }, 'ecdsa-sha2-nistp384', (j) => Buffer.concat([str(Buffer.from('ecdsa-sha2-nistp384')), str(Buffer.from('nistp384')), str(Buffer.concat([Buffer.of(4), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')]))])],
		['ec', { namedCurve: 'P-521' }, 'ecdsa-sha2-nistp521', (j) => Buffer.concat([str(Buffer.from('ecdsa-sha2-nistp521')), str(Buffer.from('nistp521')), str(Buffer.concat([Buffer.of(4), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')]))])],
		['rsa', { modulusLength: 4096 }, 'ssh-rsa', (j) => Buffer.concat([str(Buffer.from('ssh-rsa')), mp(j.e), mp(j.n)])]
	];
	for (const [kind, opts, type, blob] of cases) {
		const { publicKey } = crypto.generateKeyPairSync(kind, opts);
		const j = publicKey.export({ format: 'jwk' });
		const p = J.parseKey(`${type} ${blob(j).toString('base64')} node@test`);
		assert.equal(p.source, 'OpenSSH 공개 키 (node@test)');
		const got = J.toJwk(p.key);
		for (const k of Object.keys(j)) assert.equal(got[k], j[k], `${type} ${k}`);
	}
	const ed = fx('ed25519-aes256-ctr.pub').split(' ')[1];
	assert.throws(() => J.parseKey(`ssh-rsa ${ed}`), /줄 앞의 종류\(ssh-rsa\)와 키 안의 종류\(ssh-ed25519\)가 다릅니다/);
	assert.throws(() => J.parseKey(`ssh-ed25519 ${ed.slice(0, 40)}`), /끊겼습니다/);
	const hs = J.encode({ alg: 'HS256' }, { sub: 'x' }, J.secretKey('s', 'utf8'));
	assert.deepEqual(J.headerFindings(hs, fx('rsa-aes256-ctr.pub')).map((f) => f.title), ['HS 토큰을 공개 키로 검증하려 함 (알고리즘 혼동)']);
});

it('signAlgFor: 서명 탭에 넘겨받은 키에 맞는 알고리즘 (OpenSSH 는 암호가 걸려도 공개 부분에서), PEM 은 키에서, 암호 걸린 PKCS#8·키 아닌 것은 null', () => {
	for (const f of fs.readdirSync(new URL('../fixtures/sshenc/', import.meta.url)).filter((f) => f.endsWith('.key'))) {
		const want = O.openSshPrivateJwk(fx(f), PW).alg;
		assert.equal(J.signAlgFor(fx(f)), want, f);
	}
	const jk = (f) => fs.readFileSync(new URL(`../fixtures/jwtkeys/${f}`, import.meta.url), 'utf8');
	assert.deepEqual(['rsa.pem', 'p256.pem', 'p384.pem', 'ed25519.pem'].map((f) => J.signAlgFor(jk(f))), ['RS256', 'ES256', 'ES384', 'EdDSA']);
	for (const f of ['rsa-default.pem', 'p256-scrypt.pem', 'ed25519-default.pem']) assert.equal(J.signAlgFor(jk(f)), null, f);
	for (const x of ['', 'hello', 'my-hmac-secret', '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----']) assert.equal(J.signAlgFor(x), null, x);
	// 손으로 짠 P-384 OpenSSH 키 (위 시험과 같은 방식은 길어 공개 부분만): 종류 이름만 보고 ES384
	const str = (b) => {
		const l = Buffer.alloc(4);
		l.writeUInt32BE(b.length);
		return Buffer.concat([l, Buffer.from(b)]);
	};
	const file = Buffer.concat([Buffer.from('openssh-key-v1\0'), str('aes256-ctr'), str('bcrypt'), str(''), Buffer.from([0, 0, 0, 1]), str(Buffer.concat([str('ecdsa-sha2-nistp384'), str('nistp384')])), str('x')]);
	assert.equal(J.signAlgFor(`-----BEGIN OPENSSH PRIVATE KEY-----\n${file.toString('base64')}\n-----END OPENSSH PRIVATE KEY-----`), 'ES384');
});

it('PuTTY .ppk → JWK (puttygen 이 만든 v2·v3 × ed25519·ecdsa·rsa, 암호 있음·없음): 공개 부분이 같은 키의 .pub 와 같고 Node 로 서명·검증된다, 알고리즘·암호 여부는 머리말에서', () => {
	const dir = new URL('../fixtures/ppk/', import.meta.url);
	const pk = (f) => fs.readFileSync(new URL(f, dir), 'utf8');
	const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ppk'));
	assert.ok(files.length >= 15, `${files.length}`);
	for (const f of files) {
		const text = pk(f);
		const plain = /-plain\.ppk$/.test(f);
		assert.equal(J.ppkEncrypted(text), !plain, f);
		const r = O.ppkPrivateJwk(text, plain ? '' : PW);
		assert.equal(J.signAlgFor(text), r.alg, f);
		const [ptype, pb64] = pk(f.replace(/\.ppk$/, '.pub')).trim().split(/\s+/);
		const pub = J.openSshPublicJwk(ptype, pb64);
		assert.equal(r.type, ptype, f);
		const { d, p, q, dp, dq, qi, ...rjwkPub } = r.jwk;
		for (const k of Object.keys(rjwkPub)) if (k !== 'alg' && k !== 'kid') assert.equal(rjwkPub[k], pub[k], `${f} ${k}`);
		assert.ok(d, f);
		const priv = crypto.createPrivateKey({ key: r.jwk, format: 'jwk' });
		const pubKey = crypto.createPublicKey({ key: { ...rjwkPub }, format: 'jwk' });
		const data = Buffer.from(`ppk ${f}`);
		const hash = r.type === 'ssh-ed25519' ? null : 'sha256';
		assert.ok(crypto.verify(hash, data, pubKey, crypto.sign(hash, data, priv)), f);
		if (!plain) {
			assert.throws(() => O.ppkPrivateJwk(text, ''), /암호 걸린 개인 키입니다/, f);
			assert.throws(() => O.ppkPrivateJwk(text, 'wrong-pass'), /키 비밀번호가 틀렸습니다 \(또는 파일이 바뀌었습니다\)/, f);
		}
	}
	// 암호 없는 키의 개인 줄을 바꾸면 MAC 이 맞지 않는다
	const t = pk('ed25519-v3-plain.ppk');
	const lines = t.split('\n');
	const at = lines.findIndex((l) => l.startsWith('Private-Lines:')) + 1;
	lines[at] = (lines[at][0] === 'A' ? 'B' : 'A') + lines[at].slice(1);
	assert.throws(() => O.ppkPrivateJwk(lines.join('\n')), /\.ppk 파일이 바뀌었거나 깨졌습니다/);
	// .ppk 가 아니면 null, 검증 칸에 넣으면 서명 탭으로 안내
	for (const x of ['', 'hello', fx('ed25519-aes256-ctr.key')]) assert.equal(J.ppkEncrypted(x), null);
	assert.throws(() => J.parseKey(t), /PuTTY \.ppk 개인 키는 서명 탭에서 바로 쓸 수 있습니다/);
});
