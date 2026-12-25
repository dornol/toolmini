import { it } from 'vitest';
// /ssh 키 탭의 PuTTY .ppk 풀기·Private-MAC 확인 (ppk-decrypt.ts · sshkey.ts ppkChecked). 정답: puttygen 0.83 이 만든 키 (tests/fixtures/ppk/make.sh)
//  v2 (SHA-1 키 유도, HMAC-SHA1) · v3 (Argon2id·i·d, HMAC-SHA256) × ed25519·rsa·ecdsa, 암호 없는 v2·v3, puttygen 기본값
//  MAC 이 맞는 것과 별도로, 풀린 개인 부분이 진짜 그 키인지 수학으로 확인한다 (Ed25519·ECDSA 는 공개키를 다시 계산, RSA 는 p·q = n)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import * as P from '../../src/lib/ppk-decrypt.ts';
import * as S from '../../src/lib/sshkey.ts';

const dir = new URL('../fixtures/ppk/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, dir), 'utf8');
const ENC = ['ed25519', 'rsa', 'ecdsa'].flatMap((t) => ['v2', 'v3-argon2id', 'v3-argon2i', 'v3-argon2d'].map((v) => `${t}-${v}`)).concat('default');
const PLAIN = ['ed25519-v2-plain', 'ed25519-v3-plain'];

// SSH wire 형식 읽기
function wire(buf) {
	let o = 0;
	const u32 = () => ((buf[o++] << 24) | (buf[o++] << 16) | (buf[o++] << 8) | buf[o++]) >>> 0;
	return {
		bytes() {
			const n = u32();
			const v = buf.subarray(o, o + n);
			o += n;
			return v;
		},
		mpint() {
			const b = this.bytes();
			return b.length ? BigInt('0x' + Buffer.from(b).toString('hex')) : 0n;
		}
	};
}
const ppkBlock = (text, k) => {
	const lines = text.split(/\r?\n/);
	const at = lines.findIndex((l) => l.startsWith(k + ':'));
	return Buffer.from(lines.slice(at + 1, at + 1 + +lines[at].split(':')[1]).join(''), 'base64');
};

/** 풀린 개인 부분이 공개 부분과 같은 키인지 */
function sameKey(text, priv) {
	const pub = wire(ppkBlock(text, 'Public-Lines'));
	const type = new TextDecoder().decode(pub.bytes());
	const pr = wire(priv);
	if (type === 'ssh-ed25519') return Buffer.from(ed25519.getPublicKey(pr.bytes())).equals(Buffer.from(pub.bytes()));
	if (type === 'ssh-rsa') {
		const [e, n] = [pub.mpint(), pub.mpint()];
		const [d, p, q, iqmp] = [pr.mpint(), pr.mpint(), pr.mpint(), pr.mpint()];
		// p·q = n, (q·iqmp) mod p = 1, 그리고 d 로 실제 서명·검증이 되는지 (m^(e·d) = m)
		const pow = (b, x, m) => {
			let r = 1n;
			for (b %= m; x; x >>= 1n, b = (b * b) % m) if (x & 1n) r = (r * b) % m;
			return r;
		};
		return p * q === n && (q * iqmp) % p === 1n && pow(pow(12345n, d, n), e, n) === 12345n;
	}
	if (type === 'ecdsa-sha2-nistp256') {
		pub.bytes();
		const point = pub.bytes();
		return Buffer.from(p256.getPublicKey(Buffer.from(pr.mpint().toString(16).padStart(64, '0'), 'hex'), false)).equals(Buffer.from(point));
	}
	throw new Error(type);
}

it('암호 걸린 .ppk 13개: 맞는 비밀번호면 MAC 이 맞고, 풀린 개인 부분이 진짜 그 키 (수학으로 확인), 틀리면 MAC 이 안 맞는다', () => {
	for (const n of ENC) {
		const text = read(`${n}.ppk`);
		const r = P.checkPpk(text, 'test-pass-1');
		assert.equal(r.encrypted, true, n);
		assert.equal(r.macOk, true, n);
		assert.equal(r.version, n.includes('v2') ? 2 : 3, n);
		if (r.version === 3) assert.equal(r.kdf, n === 'default' ? 'Argon2id' : { argon2id: 'Argon2id', argon2i: 'Argon2i', argon2d: 'Argon2d' }[n.split('-').pop()], n);
		assert.ok(sameKey(text, r.priv), n);
		const bad = P.checkPpk(text, 'test-pass-2');
		assert.deepEqual([bad.macOk, bad.priv], [false, undefined], n);
		assert.throws(() => P.checkPpk(text, ''), /암호 걸린 개인 키입니다: 키 비밀번호를 넣으세요$/);
	}
	assert.equal(ENC.length, 13);
});

it('암호 없는 .ppk (v2·v3): 비밀번호 없이 MAC 확인, 주석 한 글자만 바꿔도 MAC 이 안 맞고 보고에 오류로 남는다', () => {
	for (const n of PLAIN) {
		const text = read(`${n}.ppk`);
		const r = P.checkPpk(text);
		assert.deepEqual([r.encrypted, r.macOk], [false, true], n);
		assert.ok(sameKey(text, r.priv), n);
		const orig = S.analyzePrivate(text);
		const ok = S.ppkChecked(orig, true);
		assert.ok(ok.problems.some((p) => p.title === 'Private-MAC 확인: 파일이 온전함' && /비밀번호 없이/.test(p.detail)));
		assert.equal(orig.problems.length + 1, ok.problems.length, '원래 보고는 건드리지 않는다');
		const tampered = text.replace(`Comment: fixture-${n}`, `Comment: fixture-${n}x`);
		assert.notEqual(tampered, text);
		assert.equal(P.checkPpk(tampered).macOk, false, n);
		const bad = S.ppkChecked(S.analyzePrivate(tampered), false);
		assert.ok(bad.problems.some((p) => p.level === 'error' && p.title === 'Private-MAC 이 맞지 않음'));
	}
});

it('암호 걸린 키의 공개 부분을 바꿔도(다른 키로 바꿔치기) 맞는 비밀번호로 MAC 이 안 맞는다', () => {
	const a = read('ed25519-v3-argon2id.ppk'),
		b = read('ed25519-v2.ppk');
	const pubLines = (t) => t.slice(t.indexOf('Public-Lines:'), t.indexOf('Key-Derivation:') > 0 ? t.indexOf('Key-Derivation:') : t.indexOf('Private-Lines:'));
	const swapped = a.replace(pubLines(a), pubLines(b));
	assert.notEqual(swapped, a);
	assert.equal(P.checkPpk(swapped, 'test-pass-1').macOk, false);
});

it('.ppk 와 함께 넣은 .pub 은 puttygen -O public-openssh 와 같은 공개키 (기존 분석)', () => {
	for (const n of [...ENC, ...PLAIN]) {
		const r = S.analyzePrivate(read(`${n}.ppk`));
		assert.equal(S.toOpenSshLine(r.pub).split(' ').slice(0, 2).join(' '), read(`${n}.pub`).trim().split(' ').slice(0, 2).join(' '), n);
		assert.equal(r.comment, `fixture-${n}`);
	}
});

it('터무니없는 Argon2 값·빠진 줄·모르는 버전은 계산 전에 거부', () => {
	const t = read('rsa-v3-argon2id.ppk');
	assert.throws(() => P.checkPpk(t.replace(/^Argon2-Memory: \d+/m, `Argon2-Memory: ${P.MAX_ARGON2_KIB + 1}`), 'x'), /Argon2 값이 너무 큽니다/);
	assert.throws(() => P.checkPpk(t.replace(/^Argon2-Passes: \d+/m, 'Argon2-Passes: 100000'), 'x'), /Argon2 값이 너무 큽니다/);
	assert.throws(() => P.checkPpk(t.replace(/^Argon2-Passes: \d+/m, 'Argon2-Passes: 0'), 'x'), /Argon2 값이 맞지 않습니다/);
	assert.throws(() => P.checkPpk(t.replace(/^Key-Derivation: \S+/m, 'Key-Derivation: scrypt'), 'x'), /모르는 키 유도: scrypt/);
	assert.throws(() => P.checkPpk(t.replace(/^Private-MAC: .*$/m, ''), 'x'), /Private-MAC 줄이 없습니다/);
	assert.throws(() => P.checkPpk(t.replace('PuTTY-User-Key-File-3', 'PuTTY-User-Key-File-4'), 'x'), /모르는 .ppk 버전: 4/);
	assert.throws(() => P.checkPpk(t.replace(/^Encryption: .*$/m, 'Encryption: aes128-cbc'), 'x'), /모르는 암호 방식/);
	assert.throws(() => P.checkPpk(t.replace(/^Private-Lines: (\d+)/m, (_, n) => `Private-Lines: ${+n + 50}`), 'x'), /줄 수가 맞지 않습니다/);
});

it('.ppk → OpenSSH (ppkToOpenSsh) 15개: 다시 읽으면 같은 공개키·주석, 암호 없음, 16바이트 패딩 1,2,3…, 확인용 숫자 둘이 같음', () => {
	const seq = (n) => Uint8Array.from({ length: n }, (_, i) => 0xa0 + i);
	for (const n of [...ENC, ...PLAIN]) {
		const text = read(`${n}.ppk`);
		const c = P.checkPpk(text, 'test-pass-1');
		const pem = P.ppkToOpenSsh(text, c.priv, seq);
		const r = S.analyzePrivate(pem);
		assert.deepEqual([r.format, r.encrypted, r.comment], ['openssh', false, `fixture-${n}`], n);
		assert.equal(S.toOpenSshLine(r.pub).split(' ').slice(0, 2).join(' '), read(`${n}.pub`).trim().split(' ').slice(0, 2).join(' '), n);
		assert.ok(!r.problems.some((p) => p.level === 'error'), n);
		const b = Buffer.from(pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''), 'base64');
		// 마지막 string 이 개인 부분: 길이는 16 의 배수, 앞 8바이트는 주입한 확인용 숫자 두 번, 끝은 1,2,3… 패딩
		let o = 15;
		const str = () => {
			const len = b.readUInt32BE(o);
			const v = b.subarray(o + 4, o + 4 + len);
			o += 4 + len;
			return v;
		};
		str(), str(), str();
		o += 4;
		str();
		const sec = str();
		assert.equal(o, b.length, '뒤에 남는 바이트 없음');
		assert.equal(sec.length % 16, 0, n);
		assert.deepEqual([...sec.subarray(0, 8)], [0xa0, 0xa1, 0xa2, 0xa3, 0xa0, 0xa1, 0xa2, 0xa3]);
		const comment = Buffer.from(`fixture-${n}`);
		const at = sec.lastIndexOf(comment) + comment.length;
		assert.deepEqual([...sec.subarray(at)], Array.from({ length: sec.length - at }, (_, i) => i + 1), n);
		// 기본 확인용 숫자는 무작위: 두 번 바꾸면 다르다 (키 내용은 같음)
		if (n === 'default') assert.notEqual(P.ppkToOpenSsh(text, c.priv), P.ppkToOpenSsh(text, c.priv));
	}
	// 공개 부분과 머리말의 알고리즘이 다르면 바꾸지 않는다
	const t = read('ed25519-v2-plain.ppk');
	assert.throws(() => P.ppkToOpenSsh(t.replace('PuTTY-User-Key-File-2: ssh-ed25519', 'PuTTY-User-Key-File-2: ssh-rsa'), P.checkPpk(t).priv), /알고리즘이 머리말과 다릅니다/);
	assert.throws(() => P.ppkToOpenSsh(t, new Uint8Array(3)), /끊겼습니다/);
});
