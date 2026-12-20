/**
 * 패스워드 해시 형식 모음.
 * - $1$ MD5-crypt, $apr1$ (Apache), $5$/$6$ SHA-crypt (Drepper 명세) — 직접 구현, openssl passwd로 검증
 * - bcrypt (bcryptjs), Argon2 · scrypt · PBKDF2 (hash-wasm)
 */
import bcrypt from 'bcryptjs';
import {
	argon2id,
	argon2i,
	argon2d,
	argon2Verify,
	scrypt,
	pbkdf2,
	createMD5,
	createSHA1,
	createSHA256,
	createSHA512,
	type IHasher
} from 'hash-wasm';
import { bytesToBase64, base64ToBytes } from './utils.js';

const enc = new TextEncoder();

// ── crypt 공통 ───────────────────────────────

const ITOA64 = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** crypt 전용 base64: 24비트 값을 하위 6비트부터 n글자 */
function to64(v: number, n: number): string {
	let s = '';
	while (n-- > 0) {
		s += ITOA64[v & 0x3f];
		v >>>= 6;
	}
	return s;
}

function encodeTriples(d: Uint8Array, triples: number[][], tail: (d: Uint8Array) => string): string {
	return triples.map(([a, b, c]) => to64((d[a] << 16) | (d[b] << 8) | d[c], 4)).join('') + tail(d);
}

export function randomSalt(len: number): string {
	const r = crypto.getRandomValues(new Uint8Array(len));
	return Array.from(r, (x) => ITOA64[x & 0x3f]).join('');
}

function digest(h: IHasher, ...parts: (Uint8Array | string)[]): Uint8Array {
	h.init();
	for (const p of parts) h.update(typeof p === 'string' ? enc.encode(p) : p);
	return h.digest('binary');
}

// ── MD5-crypt ($1$, $apr1$) ───────────────────

export async function md5Crypt(password: string, salt: string, magic: '$1$' | '$apr1$' = '$1$'): Promise<string> {
	const md5 = await createMD5();
	const pw = enc.encode(password);
	salt = salt.slice(0, 8);

	let fin = digest(md5, pw, salt, pw);
	md5.init();
	md5.update(pw);
	md5.update(enc.encode(magic + salt));
	for (let pl = pw.length; pl > 0; pl -= 16) md5.update(fin.subarray(0, Math.min(pl, 16)));
	for (let i = pw.length; i; i >>= 1) md5.update(i & 1 ? new Uint8Array([0]) : pw.subarray(0, 1));
	fin = md5.digest('binary');

	for (let i = 0; i < 1000; i++) {
		md5.init();
		md5.update(i & 1 ? pw : fin);
		if (i % 3) md5.update(enc.encode(salt));
		if (i % 7) md5.update(pw);
		md5.update(i & 1 ? fin : pw);
		fin = md5.digest('binary');
	}

	const out = encodeTriples(
		fin,
		[
			[0, 6, 12],
			[1, 7, 13],
			[2, 8, 14],
			[3, 9, 15],
			[4, 10, 5]
		],
		(d) => to64(d[11], 2)
	);
	return `${magic}${salt}$${out}`;
}

// ── SHA-crypt ($5$, $6$) ──────────────────────

const SHA256_ORDER = [
	[0, 10, 20], [21, 1, 11], [12, 22, 2], [3, 13, 23], [24, 4, 14],
	[15, 25, 5], [6, 16, 26], [27, 7, 17], [18, 28, 8], [9, 19, 29]
];
const SHA512_ORDER = [
	[0, 21, 42], [22, 43, 1], [44, 2, 23], [3, 24, 45], [25, 46, 4], [47, 5, 26], [6, 27, 48],
	[28, 49, 7], [50, 8, 29], [9, 30, 51], [31, 52, 10], [53, 11, 32], [12, 33, 54], [34, 55, 13],
	[56, 14, 35], [15, 36, 57], [37, 58, 16], [59, 17, 38], [18, 39, 60], [40, 61, 19], [62, 20, 41]
];
export const SHA_CRYPT_DEFAULT_ROUNDS = 5000;

export async function shaCrypt(password: string, salt: string, rounds: number, bits: 256 | 512): Promise<string> {
	const h = bits === 256 ? await createSHA256() : await createSHA512();
	const hl = bits / 8;
	const pw = enc.encode(password);
	const customRounds = rounds !== SHA_CRYPT_DEFAULT_ROUNDS;
	rounds = Math.min(Math.max(rounds, 1000), 999_999_999);
	const sb = enc.encode(salt.slice(0, 16));

	const B = digest(h, pw, sb, pw);
	h.init();
	h.update(pw);
	h.update(sb);
	let n = pw.length;
	for (; n > hl; n -= hl) h.update(B);
	h.update(B.subarray(0, n));
	for (let i = pw.length; i > 0; i >>= 1) h.update(i & 1 ? B : pw);
	const A = h.digest('binary');

	h.init();
	for (let i = 0; i < pw.length; i++) h.update(pw);
	const DP = h.digest('binary');
	const P = new Uint8Array(pw.length);
	for (let i = 0; i < pw.length; i++) P[i] = DP[i % hl];

	h.init();
	for (let i = 0; i < 16 + A[0]; i++) h.update(sb);
	const DS = h.digest('binary');
	const S = DS.subarray(0, sb.length);

	let C = A;
	for (let i = 0; i < rounds; i++) {
		h.init();
		h.update(i & 1 ? P : C);
		if (i % 3) h.update(S);
		if (i % 7) h.update(P);
		h.update(i & 1 ? C : P);
		C = h.digest('binary');
	}

	const out =
		bits === 256
			? encodeTriples(C, SHA256_ORDER, (d) => to64((d[31] << 8) | d[30], 3))
			: encodeTriples(C, SHA512_ORDER, (d) => to64(d[63], 2));
	const prefix = bits === 256 ? '$5$' : '$6$';
	return `${prefix}${customRounds ? `rounds=${rounds}$` : ''}${salt.slice(0, 16)}$${out}`;
}

// ── 알고리즘 정의 ────────────────────────────

/** hash-wasm 은 빈 비밀번호를 받지 않는다 (argon2-cffi·libargon2 는 받음: 실제로 만든 해시로 확인) */
const ARGON2_EMPTY = '빈 비밀번호는 여기서 Argon2 로 해시·검증할 수 없습니다 (브라우저에서 쓰는 hash-wasm 의 제한. 서버의 argon2 라이브러리는 빈 비밀번호도 받습니다)';

export type Algo =
	| 'bcrypt'
	| 'argon2id'
	| 'argon2i'
	| 'argon2d'
	| 'sha512crypt'
	| 'sha256crypt'
	| 'md5crypt'
	| 'apr1'
	| 'scrypt'
	| 'pbkdf2-django'
	| 'sha1-htpasswd';

export type Params = {
	cost: number; // bcrypt
	rounds: number; // sha-crypt
	memory: number; // argon2 (KiB)
	iterations: number; // argon2 t
	pbkdf2Iterations: number; // pbkdf2
	parallelism: number; // argon2 p / scrypt p
	ln: number; // scrypt log2(N)
	r: number; // scrypt r
};

/** OWASP Password Storage Cheat Sheet 권장값 기준 (scrypt는 브라우저 메모리를 고려해 2^15) */
export const DEFAULT_PARAMS: Params = { cost: 10, rounds: 5000, memory: 19456, iterations: 2, pbkdf2Iterations: 600000, parallelism: 1, ln: 15, r: 8 };

export const ALGOS: { id: Algo; label: string; prefix: string; where: string; weak?: boolean; group: string }[] = [
	{ id: 'bcrypt', label: 'bcrypt', prefix: '$2b$', where: 'Spring Security, Laravel, Rails, Node 등 대부분의 웹 프레임워크', group: '권장' },
	{ id: 'argon2id', label: 'Argon2id', prefix: '$argon2id$', where: 'OWASP 1순위 권장. PHP password_hash, Spring Security', group: '권장' },
	{ id: 'scrypt', label: 'scrypt', prefix: '$scrypt$', where: 'passlib(Python) 형식 · ln=log2(N)', group: '권장' },
	{ id: 'pbkdf2-django', label: 'PBKDF2-SHA256 (Django)', prefix: 'pbkdf2_sha256$', where: 'Django 기본 패스워드 해시', group: '권장' },
	{ id: 'sha512crypt', label: 'SHA-512-crypt', prefix: '$6$', where: 'Linux /etc/shadow (RHEL, 구버전 Ubuntu)', group: 'Unix crypt' },
	{ id: 'sha256crypt', label: 'SHA-256-crypt', prefix: '$5$', where: 'Linux /etc/shadow', group: 'Unix crypt' },
	{ id: 'md5crypt', label: 'MD5-crypt', prefix: '$1$', where: '오래된 Linux/BSD, Cisco — 취약', weak: true, group: 'Unix crypt' },
	{ id: 'apr1', label: 'APR1 (Apache MD5)', prefix: '$apr1$', where: 'Apache/nginx .htpasswd — 취약', weak: true, group: 'Unix crypt' },
	{ id: 'argon2i', label: 'Argon2i', prefix: '$argon2i$', where: '부채널 공격 저항형', group: '기타' },
	{ id: 'argon2d', label: 'Argon2d', prefix: '$argon2d$', where: 'GPU 공격 저항형', group: '기타' },
	{ id: 'sha1-htpasswd', label: 'SHA-1 (htpasswd {SHA})', prefix: '{SHA}', where: '.htpasswd 레거시 — salt 없음, 매우 취약', weak: true, group: '기타' }
];

function randomBytes(n: number) {
	return crypto.getRandomValues(new Uint8Array(n));
}

const b64NoPad = (b: Uint8Array) => bytesToBase64(b).replace(/=+$/, '');

export async function hashPassword(algo: Algo, password: string, p: Params, customSalt = ''): Promise<string> {
	switch (algo) {
		case 'bcrypt':
			return bcrypt.hash(password, p.cost);
		case 'argon2id':
		case 'argon2i':
		case 'argon2d': {
			if (!password) throw new Error(ARGON2_EMPTY);
			const fn = { argon2id, argon2i, argon2d }[algo];
			return fn({
				password,
				salt: customSalt ? enc.encode(customSalt) : randomBytes(16),
				iterations: p.iterations,
				memorySize: p.memory,
				parallelism: p.parallelism,
				hashLength: 32,
				outputType: 'encoded'
			});
		}
		case 'sha512crypt':
		case 'sha256crypt':
			return shaCrypt(password, customSalt || randomSalt(16), p.rounds, algo === 'sha512crypt' ? 512 : 256);
		case 'md5crypt':
			return md5Crypt(password, customSalt || randomSalt(8), '$1$');
		case 'apr1':
			return md5Crypt(password, customSalt || randomSalt(8), '$apr1$');
		case 'scrypt': {
			const salt = customSalt ? enc.encode(customSalt) : randomBytes(16);
			const out = await scrypt({ password, salt, costFactor: 2 ** p.ln, blockSize: p.r, parallelism: p.parallelism, hashLength: 32, outputType: 'binary' });
			return `$scrypt$ln=${p.ln},r=${p.r},p=${p.parallelism}$${b64NoPad(salt)}$${b64NoPad(out)}`;
		}
		case 'pbkdf2-django': {
			const salt = customSalt || randomAlnum(22);
			const out = await pbkdf2({ password, salt, iterations: p.pbkdf2Iterations, hashLength: 32, hashFunction: createSHA256(), outputType: 'binary' });
			return `pbkdf2_sha256$${p.pbkdf2Iterations}$${salt}$${bytesToBase64(out)}`;
		}
		case 'sha1-htpasswd': {
			const h = await createSHA1();
			return `{SHA}${bytesToBase64(digest(h, password))}`;
		}
	}
}

function randomAlnum(n: number) {
	const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	return Array.from(randomBytes(n), (x) => chars[x % 62]).join(''); // 62는 256의 약수가 아니지만 salt 용도로는 충분
}

// ── 검증 ─────────────────────────────────────

export type Detected = { algo: Algo; info: Record<string, string> } | null;

export function detect(hash: string): Detected {
	const h = hash.trim();
	let m: RegExpExecArray | null;
	if ((m = /^\$(2[abxy]?)\$(\d{2})\$([./A-Za-z0-9]{22})([./A-Za-z0-9]{31})$/.exec(h)))
		return { algo: 'bcrypt', info: { 버전: `$${m[1]}$`, cost: m[2], salt: m[3] } };
	if ((m = /^\$(argon2(?:id|i|d))\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(h)))
		return { algo: m[1] as Algo, info: { 버전: m[2], 'memory (KiB)': m[3], iterations: m[4], parallelism: m[5] } };
	if ((m = /^\$([56])\$(?:rounds=(\d+)\$)?([^$]{0,16})\$([./A-Za-z0-9]+)$/.exec(h)))
		return { algo: m[1] === '6' ? 'sha512crypt' : 'sha256crypt', info: { rounds: m[2] ?? `${SHA_CRYPT_DEFAULT_ROUNDS} (기본)`, salt: m[3] } };
	if ((m = /^\$(1|apr1)\$([^$]{0,8})\$([./A-Za-z0-9]{22})$/.exec(h)))
		return { algo: m[1] === '1' ? 'md5crypt' : 'apr1', info: { salt: m[2] } };
	if ((m = /^\$scrypt\$ln=(\d+),r=(\d+),p=(\d+)\$([^$]*)\$([^$]+)$/.exec(h)))
		return { algo: 'scrypt', info: { N: `2^${m[1]}`, r: m[2], p: m[3] } };
	if ((m = /^pbkdf2_sha256\$(\d+)\$([^$]+)\$([^$]+)$/.exec(h)))
		return { algo: 'pbkdf2-django', info: { iterations: m[1], salt: m[2] } };
	if (/^\{SHA\}[A-Za-z0-9+/]{27}=$/.test(h)) return { algo: 'sha1-htpasswd', info: {} };
	return null;
}

/** 길이 고정 비교 */
function safeEqual(a: string, b: string) {
	if (a.length !== b.length) return false;
	let r = 0;
	for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return r === 0;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
	const h = hash.trim();
	const d = detect(h);
	if (!d) throw new Error('지원하지 않거나 형식이 잘못된 해시입니다');
	switch (d.algo) {
		case 'bcrypt':
			// $2y$(PHP)와 $2x$도 알고리즘은 $2b$와 동일하게 취급
			return bcrypt.compare(password, h.replace(/^\$2[xy]\$/, '$2b$'));
		case 'argon2id':
		case 'argon2i':
		case 'argon2d':
			if (!password) throw new Error(ARGON2_EMPTY);
			return argon2Verify({ password, hash: h });
		case 'sha512crypt':
		case 'sha256crypt': {
			const m = /^\$[56]\$(?:rounds=(\d+)\$)?([^$]{0,16})\$/.exec(h)!;
			const rounds = m[1] ? Number(m[1]) : SHA_CRYPT_DEFAULT_ROUNDS;
			const out = await shaCrypt(password, m[2], rounds, d.algo === 'sha512crypt' ? 512 : 256);
			// rounds=5000을 명시한 해시도 같은 값으로 비교되도록 정규화
			return safeEqual(out.replace(/rounds=\d+\$/, ''), h.replace(/rounds=\d+\$/, ''));
		}
		case 'md5crypt':
		case 'apr1': {
			const m = /^\$(?:1|apr1)\$([^$]{0,8})\$/.exec(h)!;
			return safeEqual(await md5Crypt(password, m[1], d.algo === 'md5crypt' ? '$1$' : '$apr1$'), h);
		}
		case 'scrypt': {
			const m = /^\$scrypt\$ln=(\d+),r=(\d+),p=(\d+)\$([^$]*)\$([^$]+)$/.exec(h)!;
			const expected = base64ToBytes(m[5]);
			const out = await scrypt({
				password,
				salt: base64ToBytes(m[4]),
				costFactor: 2 ** Number(m[1]),
				blockSize: Number(m[2]),
				parallelism: Number(m[3]),
				hashLength: expected.length,
				outputType: 'binary'
			});
			return safeEqual(b64NoPad(out), b64NoPad(expected));
		}
		case 'pbkdf2-django': {
			const m = /^pbkdf2_sha256\$(\d+)\$([^$]+)\$([^$]+)$/.exec(h)!;
			const expected = base64ToBytes(m[3]);
			const out = await pbkdf2({ password, salt: m[2], iterations: Number(m[1]), hashLength: expected.length, hashFunction: createSHA256(), outputType: 'binary' });
			return safeEqual(bytesToBase64(out), bytesToBase64(expected));
		}
		case 'sha1-htpasswd':
			return safeEqual(await hashPassword('sha1-htpasswd', password, DEFAULT_PARAMS), h);
	}
}
