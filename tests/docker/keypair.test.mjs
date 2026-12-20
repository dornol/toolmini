import { it } from 'vitest';
// keys.ts generateKey 가 만든 키(RSA 2048·3072·4096, ECDSA P-256·384·521, Ed25519, X25519)를 실제 도구에 넣는다
// (tests/fixtures/keypair/check.sh, debian:trixie-slim): openssl pkey -check, PEM↔JWK(jwcrypto)·kid 지문, ssh-keygen -y·-l·-i,
// ssh-keygen -Y sign/verify, Python 이 읽은 OpenSSH 개인키 = PEM 개인키, 실제 sshd 에 그 키로 로그인.
// 그리고 openssl 이 PEM 개인키로 만든 서명을 WebCrypto 가 JWK 공개키로 확인한다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as K from '../../src/lib/keys.ts';

const KEYS = [
	['rsa2048', { alg: 'RSA', rsaBits: 2048 }],
	['rsa3072', { alg: 'RSA', rsaBits: 3072 }],
	['rsa4096', { alg: 'RSA', rsaBits: 4096 }],
	['ecdsa256', { alg: 'ECDSA', curve: 'P-256' }],
	['ecdsa384', { alg: 'ECDSA', curve: 'P-384' }],
	['ecdsa521', { alg: 'ECDSA', curve: 'P-521' }],
	['ed25519', { alg: 'Ed25519' }],
	['x25519', { alg: 'X25519' }]
];

it('만든 키를 openssl·ssh-keygen·jwcrypto·sshd 가 받아들이고 서명이 서로 맞는다', async () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-keys-'));
	const k = path.join(tmp, 'k');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(k);
	fs.mkdirSync(out);
	const gen = {};
	for (const [n, o] of KEYS) {
		const g = await K.generateKey({ ...o, comment: n === 'ed25519' ? '' : `${n}@toolmini.test` });
		gen[n] = g;
		const w = (f, s) => fs.writeFileSync(path.join(k, f), s);
		w(`${n}.pem`, g.pem.private);
		w(`${n}.pub.pem`, g.pem.public);
		w(`${n}.jwk.json`, JSON.stringify(g.jwk.private));
		w(`${n}.pub.jwk.json`, JSON.stringify(g.jwk.public));
		if (g.ssh) {
			w(`${n}.ssh`, g.ssh.private);
			w(`${n}.ssh.pub`, g.ssh.public);
			w(`${n}.fp`, g.ssh.fingerprint);
		}
	}
	execFileSync('docker', ['run', '--rm', '-v', `${k}:/k:ro`, '-v', `${out}:/out`, '-v', `${new URL('../fixtures/keypair/check.sh', import.meta.url).pathname}:/check.sh:ro`, 'debian:trixie-slim', 'bash', '/check.sh'], { stdio: 'ignore' });
	const rows = fs.readFileSync(path.join(out, 'check.tsv'), 'utf8').trim().split('\n').map((l) => l.split('\t'));
	const fails = rows.filter((r) => r[2] !== 'OK').map((r) => r.join(' | '));
	assert.deepEqual(fails, []);
	// 모든 키·항목이 실제로 돌았는지
	const expect = { openssl: 8, 'jwk-vs-pem': 8, 'ssh-keygen-y': 7, 'ssh-keygen-l': 7, sshsig: 7, 'python-ssh': 7, 'sshd-login': 7 };
	for (const [what, n] of Object.entries(expect)) assert.equal(rows.filter((r) => r[1] === what || (what === 'openssl' && r[1] === 'openssl-priv')).length, n, what);
	// openssl 서명(PEM 개인키) → WebCrypto 가 JWK 공개키로 확인
	const msg = Buffer.from('hello toolmini\n');
	for (const [n, o] of KEYS.filter(([, o]) => o.alg !== 'X25519')) {
		const sig = fs.readFileSync(path.join(out, `${n}.sig`));
		const jwk = gen[n].jwk.public;
		const alg = o.alg === 'RSA' ? { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } : o.alg === 'ECDSA' ? { name: 'ECDSA', namedCurve: o.curve, hash: 'SHA-256' } : { name: 'Ed25519' };
		const key = await crypto.subtle.importKey('jwk', jwk, alg, false, ['verify']);
		assert.ok(await crypto.subtle.verify(alg, key, o.alg === 'ECDSA' ? derToRaw(sig, o.curve) : sig, msg), n);
	}
}, 900000);

// openssl 의 ECDSA 서명(DER SEQUENCE{r,s}) → WebCrypto 형식(r‖s, 고정 길이)
function derToRaw(der, curve) {
	const size = { 'P-256': 32, 'P-384': 48, 'P-521': 66 }[curve];
	let o = 2;
	if (der[1] & 0x80) o += der[1] & 0x7f;
	const int = () => {
		const len = der[o + 1];
		const v = der.subarray(o + 2, o + 2 + len);
		o += 2 + len;
		const t = v[0] === 0 ? v.subarray(1) : v;
		return Buffer.concat([Buffer.alloc(size - t.length), t]);
	};
	return Buffer.concat([int(), int()]);
}
