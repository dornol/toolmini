/**
 * PuTTY .ppk (PuTTY-User-Key-File-2·3) 의 개인 부분 풀기와 Private-MAC 확인 (PuTTY sshpubk.c 와 같게).
 *  - v2: 키 = SHA-1(00000000‖암호) ‖ SHA-1(00000001‖암호) 앞 32바이트, IV 0, aes256-cbc. MAC 키 = SHA-1("putty-private-key-file-mac-key"‖암호), HMAC-SHA-1
 *  - v3: Argon2(id·i·d)(암호, 솔트, 메모리·반복·병렬) 80바이트 = 암호 키 32 ‖ IV 16 ‖ MAC 키 32, HMAC-SHA-256. 암호 없는 키는 MAC 키가 빈 값
 *  MAC 은 string(알고리즘)‖string(암호 방식)‖string(주석)‖string(공개 부분)‖string(평문 개인 부분) 의 HMAC: 맞으면 비밀번호도, 파일도 온전하다.
 *  정답: puttygen 0.83 이 만든 키 (tests/fixtures/ppk)
 */
import { NEED_KEY_PW } from './key-messages.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha1 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { argon2d, argon2i, argon2id } from '@noble/hashes/argon2.js';
import { cbc } from '@noble/ciphers/aes.js';

export class PpkError extends Error {}

/** Argon2 메모리 상한 (KiB). puttygen 기본 8192, 크게 잡아도 이 정도. 넘으면 브라우저가 멈추거나 메모리가 모자란다 */
export const MAX_ARGON2_KIB = 256 * 1024;
/** 메모리 × 반복 상한 (KiB·회): 기본(8192 × 34 안팎)의 몇 배까지 */
export const MAX_ARGON2_WORK = 8192 * 400;

const enc = new TextEncoder();
const be32 = (n: number) => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n);
const concat = (...a: Uint8Array[]) => {
	const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
	let o = 0;
	for (const x of a) (out.set(x, o), (o += x.length));
	return out;
};
const str = (b: Uint8Array) => concat(be32(b.length), b);
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export type PpkResult = {
	version: 2 | 3;
	encrypted: boolean;
	/** Private-MAC 이 맞음 = (암호 걸린 키는) 비밀번호가 맞고 파일이 바뀌지 않음 */
	macOk: boolean;
	/** 풀린 개인 부분 (MAC 이 맞을 때만) */
	priv?: Uint8Array;
	kdf?: string;
};

function parse(text: string) {
	const lines = text.split(/\r?\n/);
	const head = (k: string) => {
		const l = lines.find((x) => x.startsWith(`${k}:`));
		return l === undefined ? undefined : l.slice(k.length + 1).trim();
	};
	const block = (k: string) => {
		const at = lines.findIndex((x) => x.startsWith(`${k}:`));
		if (at < 0) throw new PpkError(`${k} 줄이 없습니다`);
		const n = +lines[at].slice(k.length + 1).trim();
		if (!Number.isInteger(n) || n < 0 || at + n >= lines.length) throw new PpkError(`${k} 줄 수가 맞지 않습니다`);
		return b64(lines.slice(at + 1, at + 1 + n).join('').trim());
	};
	const m = /^PuTTY-User-Key-File-(\d+):\s*(\S+)/m.exec(text);
	if (!m) throw new PpkError('PuTTY-User-Key-File 줄이 없습니다');
	const version = +m[1];
	if (version !== 2 && version !== 3) throw new PpkError(`모르는 .ppk 버전: ${version}`);
	return { version: version as 2 | 3, alg: m[2], head, pub: block('Public-Lines'), priv: block('Private-Lines') };
}

/** 비밀번호로 풀고 MAC 을 확인한다. 암호 없는 키는 비밀번호 없이 MAC 만 확인 */
export function checkPpk(text: string, password = ''): PpkResult {
	const { version, alg, head, pub, priv } = parse(text);
	const encryption = head('Encryption') ?? '';
	const comment = head('Comment') ?? '';
	const mac = (head('Private-MAC') ?? '').toLowerCase();
	if (!mac) throw new PpkError('Private-MAC 줄이 없습니다');
	const encrypted = encryption !== 'none';
	if (encrypted && encryption !== 'aes256-cbc') throw new PpkError(`모르는 암호 방식: ${encryption}`);
	if (encrypted && !password) throw new PpkError(NEED_KEY_PW);
	const pw = encrypted ? enc.encode(password) : new Uint8Array(0);
	let key: Uint8Array | undefined, iv: Uint8Array | undefined, macKey: Uint8Array, kdf: string | undefined;
	if (version === 2) {
		if (encrypted) {
			key = concat(sha1(concat(be32(0), pw)), sha1(concat(be32(1), pw))).subarray(0, 32);
			iv = new Uint8Array(16);
		}
		macKey = sha1(concat(enc.encode('putty-private-key-file-mac-key'), pw));
	} else if (encrypted) {
		kdf = head('Key-Derivation');
		const fn = { Argon2id: argon2id, Argon2i: argon2i, Argon2d: argon2d }[kdf ?? ''];
		if (!fn) throw new PpkError(`모르는 키 유도: ${kdf}`);
		const m = +(head('Argon2-Memory') ?? NaN),
			t = +(head('Argon2-Passes') ?? NaN),
			p = +(head('Argon2-Parallelism') ?? NaN);
		const salt = fromHex(head('Argon2-Salt') ?? '');
		if (![m, t, p].every((x) => Number.isInteger(x) && x > 0) || !salt.length) throw new PpkError('Argon2 값이 맞지 않습니다');
		if (m > MAX_ARGON2_KIB || m * t > MAX_ARGON2_WORK || p > 16) throw new PpkError(`Argon2 값이 너무 큽니다: 메모리 ${m}KiB × ${t}회 (이 화면은 ${MAX_ARGON2_KIB}KiB, 메모리×반복 ${MAX_ARGON2_WORK} 까지 풉니다)`);
		const out = fn(pw, salt, { m, t, p, dkLen: 80 });
		[key, iv, macKey] = [out.subarray(0, 32), out.subarray(32, 48), out.subarray(48, 80)];
	} else macKey = new Uint8Array(0);
	if (priv.length % 16 && encrypted) throw new PpkError('개인 부분 길이가 16 의 배수가 아닙니다 (잘렸을 수 있습니다)');
	const plain = encrypted ? cbc(key!, iv!, { disablePadding: true }).decrypt(priv) : priv;
	const data = concat(str(enc.encode(alg)), str(enc.encode(encryption)), str(enc.encode(comment)), str(pub), str(plain));
	const got = hex(hmac(version === 2 ? sha1 : sha256, macKey, data));
	const macOk = got === mac;
	return { version, encrypted, macOk, priv: macOk ? plain : undefined, kdf };
}

/** SSH wire 읽기 (string·mpint 를 날것 그대로) */
function wire(buf: Uint8Array) {
	let o = 0;
	return {
		bytes() {
			if (o + 4 > buf.length) throw new PpkError('키 내용이 중간에 끊겼습니다');
			const n = ((buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]) >>> 0;
			o += 4;
			if (o + n > buf.length) throw new PpkError('키 내용이 중간에 끊겼습니다');
			const v = buf.subarray(o, o + n);
			o += n;
			return v;
		}
	};
}

/**
 * MAC 이 맞은 .ppk → 암호 없는 OpenSSH 개인키(openssh-key-v1), puttygen key.ppk -O private-openssh-new 와 같은 내용.
 * PuTTY 의 개인 부분(ed25519: 비밀 32바이트 / RSA: d·p·q·iqmp / ECDSA: 스칼라)을 공개 부분과 합쳐 OpenSSH 순서로 다시 적는다.
 * checkint 는 무작위 (ssh-keygen 도 그렇다), 패딩은 1,2,3… 으로 16바이트에 맞춘다 (puttygen 과 같게). 정답은 ssh-keygen 이 이 키를 읽은 결과 (tests/docker/sshenc.test.mjs)
 */
export function ppkToOpenSsh(text: string, priv: Uint8Array, rand: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
	const { alg, head, pub } = parse(text);
	const comment = enc.encode(head('Comment') ?? '');
	const pr = wire(priv),
		pb = wire(pub);
	if (new TextDecoder().decode(pb.bytes()) !== alg) throw new PpkError('공개 부분의 알고리즘이 머리말과 다릅니다');
	let body: Uint8Array;
	if (alg === 'ssh-ed25519') {
		const pk = pb.bytes(),
			sk = pr.bytes();
		if (pk.length !== 32 || sk.length !== 32) throw new PpkError('Ed25519 키 길이가 맞지 않습니다');
		body = concat(str(enc.encode(alg)), str(pk), str(concat(sk, pk)));
	} else if (alg === 'ssh-rsa') {
		const e = pb.bytes(),
			n = pb.bytes();
		const [d, p, q, iqmp] = [pr.bytes(), pr.bytes(), pr.bytes(), pr.bytes()];
		body = concat(str(enc.encode(alg)), str(n), str(e), str(d), str(iqmp), str(p), str(q));
	} else if (alg.startsWith('ecdsa-sha2-')) {
		const curve = pb.bytes(),
			point = pb.bytes();
		body = concat(str(enc.encode(alg)), str(curve), str(point), str(pr.bytes()));
	} else throw new PpkError(`OpenSSH 형식으로 바꾸지 않는 키 종류: ${alg}`);
	const check = rand(4);
	let section = concat(check, check, body, str(comment));
	// 패딩: ssh-keygen 은 암호 없음(none)이면 8바이트, puttygen 은 16바이트에 맞춘다. 둘 다 OpenSSH 가 읽으므로 puttygen 과 같게
	const padLen = (16 - (section.length % 16)) % 16;
	section = concat(section, Uint8Array.from({ length: padLen }, (_, i) => i + 1));
	const none = str(enc.encode('none'));
	const out = concat(enc.encode('openssh-key-v1\0'), none, none, str(new Uint8Array(0)), be32(1), str(pub), str(section));
	let b = '';
	for (const x of out) b += String.fromCharCode(x);
	return `-----BEGIN OPENSSH PRIVATE KEY-----\n${btoa(b).match(/.{1,70}/g)!.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;
}
