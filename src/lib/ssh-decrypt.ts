/**
 * 암호 걸린 OpenSSH 개인키(openssh-key-v1, kdf bcrypt)를 풀어 암호 없는 같은 형식 PEM 으로 (sshkey.ts 가 다시 읽는다).
 * OpenSSH sshkey.c sshkey_parse_private2 · cipher.c 와 같게: 키와 IV 는 bcrypt_pbkdf(비밀번호, 솔트, 키+IV 길이, 반복),
 * 인증 암호(GCM·chacha20-poly1305)는 태그가 암호문 뒤(길이 밖)에 붙는다. 맞는 비밀번호인지는 풀린 확인용 숫자 두 개로 안다.
 * /ssh 키 탭에서 비밀번호를 넣었을 때만 불러온다. 정답: ssh-keygen 10.0 이 암호 8가지로 건 키 (tests/fixtures/sshenc)
 */
import { cbc, ctr, gcm } from '@noble/ciphers/aes.js';
import { chacha20orig } from '@noble/ciphers/chacha.js';
import { poly1305 } from '@noble/ciphers/_poly1305.js';
import { bcryptPbkdf } from './bcrypt-pbkdf.js';
import { NEED_KEY_PW, WRONG_KEY_PW } from './key-messages.js';
import { openSshHeader } from './openssh-header.js';

export class SshDecryptError extends Error {}

/** 암호 이름 → [키 길이, IV 길이, 방식]. OpenSSH cipher.c 의 ciphers[] 에서 키 파일에 쓸 수 있는 것 */
const CIPHERS: Record<string, [number, number, 'ctr' | 'cbc' | 'gcm' | 'chacha']> = {
	'aes128-ctr': [16, 16, 'ctr'],
	'aes192-ctr': [24, 16, 'ctr'],
	'aes256-ctr': [32, 16, 'ctr'],
	'aes128-cbc': [16, 16, 'cbc'],
	'aes192-cbc': [24, 16, 'cbc'],
	'aes256-cbc': [32, 16, 'cbc'],
	'aes128-gcm@openssh.com': [16, 12, 'gcm'],
	'aes256-gcm@openssh.com': [32, 12, 'gcm'],
	'chacha20-poly1305@openssh.com': [64, 0, 'chacha']
};
/** 반복 상한: 1회가 32바이트당 약 3.5ms. ssh-keygen 기본 24 (OpenSSH 10.0), -a 100 이 흔한 값. 이보다 크면 브라우저가 오래 멈춘다 */
export const MAX_ROUNDS = 2000;

const MAGIC = 'openssh-key-v1\0';
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const be32 = (n: number) => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n);
const sshStr = (b: Uint8Array) => {
	const out = new Uint8Array(4 + b.length);
	out.set(be32(b.length));
	out.set(b, 4);
	return out;
};
const concat = (...a: Uint8Array[]) => {
	const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
	let o = 0;
	for (const x of a) (out.set(x, o), (o += x.length));
	return out;
};

function reader(buf: Uint8Array) {
	let o = 0;
	const need = (n: number) => {
		if (o + n > buf.length) throw new SshDecryptError('키가 중간에 끊겼습니다');
	};
	return {
		u32() {
			need(4);
			const v = u32(buf, o);
			o += 4;
			return v;
		},
		bytes() {
			const n = this.u32();
			need(n);
			const v = buf.subarray(o, o + n);
			o += n;
			return v;
		},
		rest: () => buf.subarray(o)
	};
}

const b64dec = (s: string) => Uint8Array.from(atob(s.replace(/[^A-Za-z0-9+/=]/g, '')), (c) => c.charCodeAt(0));
const b64enc = (b: Uint8Array) => {
	let s = '';
	for (const x of b) s += String.fromCharCode(x);
	return btoa(s);
};
const BLOCK = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]*?)-----END OPENSSH PRIVATE KEY-----/;

export function isEncryptedOpenSsh(text: string): boolean {
	const h = openSshHeader(text);
	return !!h && h.cipher !== 'none';
}

/** 풀어서 암호 없는 openssh-key-v1 PEM 과 암호 이름·반복 횟수 */
export function decryptOpenSsh(text: string, password: string): { pem: string; cipher: string; rounds: number } {
	const m = BLOCK.exec(text);
	if (!m) throw new SshDecryptError('OpenSSH 개인키(-----BEGIN OPENSSH PRIVATE KEY-----)가 아닙니다');
	const der = b64dec(m[1]);
	if (new TextDecoder().decode(der.subarray(0, MAGIC.length)) !== MAGIC) throw new SshDecryptError('openssh-key-v1 머리말이 없습니다');
	const rd = reader(der.subarray(MAGIC.length));
	const dec = new TextDecoder();
	const cipher = dec.decode(rd.bytes());
	const kdf = dec.decode(rd.bytes());
	const kdfOpts = rd.bytes();
	const nkeys = rd.u32();
	const pubs: Uint8Array[] = [];
	for (let i = 0; i < nkeys; i++) pubs.push(rd.bytes());
	const enc = rd.bytes();
	const tag = rd.rest();
	if (cipher === 'none') throw new SshDecryptError('암호가 걸리지 않은 키입니다');
	const spec = CIPHERS[cipher];
	if (!spec) throw new SshDecryptError(`지원하지 않는 암호: ${cipher}`);
	if (kdf !== 'bcrypt') throw new SshDecryptError(`지원하지 않는 키 유도: ${kdf}`);
	if (!password) throw new SshDecryptError(NEED_KEY_PW);
	const kr = reader(kdfOpts);
	const salt = kr.bytes();
	const rounds = kr.u32();
	if (rounds > MAX_ROUNDS) throw new SshDecryptError(`반복 횟수가 너무 큽니다: ${rounds} (이 화면은 ${MAX_ROUNDS}회까지 풉니다)`);
	const [keyLen, ivLen, mode] = spec;
	const kiv = bcryptPbkdf(new TextEncoder().encode(password), salt, keyLen + ivLen, rounds);
	const key = kiv.subarray(0, keyLen),
		iv = kiv.subarray(keyLen);
	const wrong = () => new SshDecryptError(WRONG_KEY_PW);
	let plain: Uint8Array;
	if (mode === 'ctr') plain = ctr(key, iv).decrypt(enc);
	else if (mode === 'cbc') plain = cbc(key, iv, { disablePadding: true }).decrypt(enc);
	else if (mode === 'gcm') {
		if (tag.length < 16) throw new SshDecryptError('인증 태그가 없습니다');
		try {
			plain = gcm(key, iv).decrypt(concat(enc, tag.subarray(0, 16)));
		} catch {
			throw wrong();
		}
	} else {
		// chacha20-poly1305@openssh.com (PROTOCOL.chacha20poly1305): 앞 32바이트가 본문 키, 순번 0 이 nonce,
		// 키 흐름 첫 블록 앞 32바이트가 Poly1305 키, 본문은 블록 1 부터. 키 파일은 길이 머리(뒤 32바이트 키)를 쓰지 않는다
		if (tag.length < 16) throw new SshDecryptError('인증 태그가 없습니다');
		const k = key.subarray(0, 32),
			nonce = new Uint8Array(8);
		const polyKey = chacha20orig(k, nonce, new Uint8Array(32));
		const want = poly1305(enc, polyKey);
		if (!want.every((x, i) => x === tag[i])) throw wrong();
		plain = chacha20orig(k, nonce, enc, undefined, 1);
	}
	if (plain.length < 8 || u32(plain, 0) !== u32(plain, 4)) throw wrong();
	const out = concat(new TextEncoder().encode(MAGIC), sshStr(new TextEncoder().encode('none')), sshStr(new TextEncoder().encode('none')), sshStr(new Uint8Array(0)), be32(nkeys), ...pubs.map(sshStr), sshStr(plain));
	return { pem: `-----BEGIN OPENSSH PRIVATE KEY-----\n${b64enc(out).match(/.{1,70}/g)!.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`, cipher, rounds };
}
