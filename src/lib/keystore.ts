/**
 * Java 키스토어: JKS·JCEKS·PKCS#12 읽기와 쓰기 (keytool 과 같은 형식).
 *
 * - JKS·JCEKS: Sun 독자 형식. 무결성은 SHA-1(비밀번호 + "Mighty Aphrodite" + 데이터), 개인키는 JKS KeyProtector(SHA-1 XOR)·
 *   JCEKS 는 PBEWithMD5AndTripleDES. JCEKS 비밀 키는 직렬화된 SealedObject 라 최소한의 Java 역직렬화로 읽는다
 * - PKCS#12: RFC 7292. 최신(PBES2 AES-256 + HMAC-SHA256, Java 8u301·11.0.12·12+ 기본)과 옛 형식(3DES·RC2-40 + HMAC-SHA1),
 *   PBMAC1(RFC 9579). OpenSSL 이 만드는 BER(부정 길이)도 읽는다
 */
import { sha1, md5 } from '@noble/hashes/legacy.js';
import { sha224, sha256, sha384, sha512, sha512_224, sha512_256 } from '@noble/hashes/sha2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { scrypt } from '@noble/hashes/scrypt.js';
import { cbc } from '@noble/ciphers/aes.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { p256, p384, p521 } from '@noble/curves/nist.js';
import { des3CbcDecrypt, des3CbcEncrypt, rc2CbcDecrypt, rc2CbcEncrypt, BadDecrypt } from './legacy-ciphers.js';
import { parseCertificate, type Certificate } from './x509.js';

import type { CHash } from '@noble/hashes/utils.js';

export class KeystoreError extends Error {}
/** 비밀번호가 틀림 (무결성·MAC·복호화 실패) */
export class BadPassword extends KeystoreError {}

// ── 바이트 ──

import { concatBytes as concat, bytesToHex as hex } from './utils.js';
import { NEED_KEY_PW, WRONG_KEY_PW } from './key-messages.js';
export { concat };
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
const utf8 = (s: string) => new TextEncoder().encode(s);
let randomSource: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n));
/** 테스트에서 결정적인 출력을 얻기 위해 */
export function setRandomSource(f: (n: number) => Uint8Array) {
	randomSource = f;
}
const random = (n: number) => randomSource(n);

/** PKCS#12 KDF 용 비밀번호: BMPString + 00 00 (빈 비밀번호는 Java 처럼 빈 바이트) */
function bmpPassword(pw: string, nullTerminated = true): Uint8Array {
	if (!pw && nullTerminated) return new Uint8Array(0);
	const out = new Uint8Array(pw.length * 2 + (nullTerminated ? 2 : 0));
	for (let i = 0; i < pw.length; i++) {
		out[2 * i] = pw.charCodeAt(i) >> 8;
		out[2 * i + 1] = pw.charCodeAt(i) & 0xff;
	}
	return out;
}
const utf16be = (pw: string) => bmpPassword(pw, false);

// ── BER 읽기 (부정 길이·조각난 OCTET STRING 포함) ──

export type Ber = { cls: number; cons: boolean; tag: number; /** 원시값 내용, 조각난 OCTET STRING 은 이어 붙인 값 */ value: Uint8Array; kids: Ber[]; raw: Uint8Array };

function readBer(buf: Uint8Array, pos: number, end: number, depth = 0): Ber {
	if (depth > 40) throw new KeystoreError('ASN.1 중첩이 너무 깊습니다');
	const start = pos;
	if (pos + 2 > end) throw new KeystoreError('ASN.1 데이터가 잘렸습니다');
	const b0 = buf[pos++];
	const cls = b0 >> 6, cons = !!(b0 & 0x20);
	let tag = b0 & 0x1f;
	if (tag === 0x1f) {
		tag = 0;
		let b: number;
		do {
			b = buf[pos++];
			tag = tag * 128 + (b & 0x7f);
		} while (b & 0x80 && pos < end);
	}
	let len = buf[pos++];
	let indefinite = false;
	if (len === 0x80) indefinite = true;
	else if (len & 0x80) {
		const n = len & 0x7f;
		if (n > 4) throw new KeystoreError('ASN.1 길이가 너무 깁니다');
		len = 0;
		for (let i = 0; i < n; i++) len = len * 256 + buf[pos++];
	}
	const kids: Ber[] = [];
	let value: Uint8Array;
	let next: number;
	if (indefinite) {
		if (!cons) throw new KeystoreError('잘못된 BER: 원시값에 부정 길이');
		while (true) {
			if (pos + 2 > end) throw new KeystoreError('ASN.1 데이터가 잘렸습니다 (끝 표시 없음)');
			if (buf[pos] === 0 && buf[pos + 1] === 0) {
				pos += 2;
				break;
			}
			const k = readBer(buf, pos, end, depth + 1);
			kids.push(k);
			pos = k.raw.byteOffset - buf.byteOffset + k.raw.length;
		}
		next = pos;
	} else {
		if (pos + len > end) throw new KeystoreError('ASN.1 데이터가 잘렸습니다');
		if (cons) {
			let q = pos;
			while (q < pos + len) {
				const k = readBer(buf, q, pos + len, depth + 1);
				kids.push(k);
				q += k.raw.length;
			}
		}
		next = pos + len;
	}
	if (cons) value = cls === 0 && tag === 4 ? concat(...kids.map((k) => k.value)) : new Uint8Array(0);
	else value = buf.subarray(pos, next);
	return { cls, cons, tag, value, kids, raw: buf.subarray(start, next) };
}
export function parseBer(buf: Uint8Array): Ber {
	return readBer(buf, 0, buf.length);
}
function berOid(n: Ber): string {
	if (n.tag !== 6) throw new KeystoreError('OID 가 와야 할 자리에 다른 값이 있습니다');
	const b = n.value;
	const out = [Math.min(2, Math.floor(b[0] / 40)), b[0] - Math.min(2, Math.floor(b[0] / 40)) * 40];
	let v = 0;
	for (let i = 1; i < b.length; i++) {
		v = v * 128 + (b[i] & 0x7f);
		if (!(b[i] & 0x80)) {
			out.push(v);
			v = 0;
		}
	}
	return out.join('.');
}
function berInt(n: Ber): number {
	let v = 0;
	for (const x of n.value) v = v * 256 + x;
	return v;
}
/** [0] EXPLICIT 안쪽, 또는 IMPLICIT OCTET STRING 내용 */
const ctxInner = (n: Ber) => n.kids[0];
function bmpString(n: Ber): string {
	let s = '';
	for (let i = 0; i + 1 < n.value.length; i += 2) s += String.fromCharCode((n.value[i] << 8) | n.value[i + 1]);
	return s;
}

// ── DER 쓰기 ──

function derLen(n: number): Uint8Array {
	if (n < 0x80) return new Uint8Array([n]);
	const b: number[] = [];
	for (let v = n; v > 0; v = Math.floor(v / 256)) b.unshift(v & 0xff);
	return new Uint8Array([0x80 | b.length, ...b]);
}
export const tlv = (tag: number, ...c: Uint8Array[]) => {
	const body = concat(...c);
	return concat(new Uint8Array([tag]), derLen(body.length), body);
};
export const seq = (...c: Uint8Array[]) => tlv(0x30, ...c);
export const set = (...c: Uint8Array[]) => {
	// DER SET OF 은 인코딩 순으로 정렬
	const s = [...c].sort((a, b) => {
		for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
		return a.length - b.length;
	});
	return tlv(0x31, ...s);
};
export const octet = (b: Uint8Array) => tlv(0x04, b);
export const ctx = (n: number, ...c: Uint8Array[]) => tlv(0xa0 + n, ...c);
export const NULL = new Uint8Array([5, 0]);
export function derInt(v: number | Uint8Array): Uint8Array {
	let b: Uint8Array;
	if (typeof v === 'number') {
		const a: number[] = [];
		let x = v;
		do {
			a.unshift(x & 0xff);
			x = Math.floor(x / 256);
		} while (x > 0);
		b = Uint8Array.from(a);
	} else {
		let i = 0;
		while (i < v.length - 1 && v[i] === 0) i++;
		b = v.subarray(i);
	}
	if (b[0] & 0x80) b = concat(new Uint8Array([0]), b);
	return tlv(0x02, b);
}
export function derOid(dotted: string): Uint8Array {
	const [a, b, ...rest] = dotted.split('.').map(Number);
	const out = [a * 40 + b];
	for (const n of rest) {
		const chunk: number[] = [];
		let v = n;
		do {
			chunk.unshift(v & 0x7f);
			v = Math.floor(v / 128);
		} while (v > 0);
		for (let i = 0; i < chunk.length - 1; i++) chunk[i] |= 0x80;
		out.push(...chunk);
	}
	return tlv(0x06, Uint8Array.from(out));
}
const bmp = (s: string) => tlv(0x1e, bmpPassword(s, false));

// ── OID ──

const O = {
	data: '1.2.840.113549.1.7.1',
	encryptedData: '1.2.840.113549.1.7.6',
	envelopedData: '1.2.840.113549.1.7.3',
	keyBag: '1.2.840.113549.1.12.10.1.1',
	shroudedKeyBag: '1.2.840.113549.1.12.10.1.2',
	certBag: '1.2.840.113549.1.12.10.1.3',
	crlBag: '1.2.840.113549.1.12.10.1.4',
	secretBag: '1.2.840.113549.1.12.10.1.5',
	safeContentsBag: '1.2.840.113549.1.12.10.1.6',
	x509Cert: '1.2.840.113549.1.9.22.1',
	friendlyName: '1.2.840.113549.1.9.20',
	localKeyId: '1.2.840.113549.1.9.21',
	oracleTrusted: '2.16.840.1.113894.746875.1.1',
	anyEku: '2.5.29.37.0',
	pbes2: '1.2.840.113549.1.5.13',
	pbkdf2: '1.2.840.113549.1.5.12',
	scrypt: '1.3.6.1.4.1.11591.4.11',
	pbmac1: '1.2.840.113549.1.5.14',
	aes128: '2.16.840.1.101.3.4.1.2',
	aes192: '2.16.840.1.101.3.4.1.22',
	aes256: '2.16.840.1.101.3.4.1.42',
	desEde3: '1.2.840.113549.3.7',
	sha1As3des: '1.2.840.113549.1.12.1.3',
	sha1As2des: '1.2.840.113549.1.12.1.4',
	sha1Rc2_128: '1.2.840.113549.1.12.1.5',
	sha1Rc2_40: '1.2.840.113549.1.12.1.6',
	md5Des: '1.2.840.113549.1.5.3',
	sha1Des: '1.2.840.113549.1.5.10',
	jksProtector: '1.3.6.1.4.1.42.2.17.1.1',
	jceksProtector: '1.3.6.1.4.1.42.2.19.1',
	rsa: '1.2.840.113549.1.1.1',
	rsaPss: '1.2.840.113549.1.1.10',
	ec: '1.2.840.10045.2.1',
	dsa: '1.2.840.10040.4.1',
	ed25519: '1.3.101.112',
	ed448: '1.3.101.113',
	x25519: '1.3.101.110',
	x448: '1.3.101.111'
};
const HASH_BY_OID: Record<string, [string, CHash]> = {
	'1.3.14.3.2.26': ['SHA-1', sha1],
	'2.16.840.1.101.3.4.2.4': ['SHA-224', sha224],
	'2.16.840.1.101.3.4.2.1': ['SHA-256', sha256],
	'2.16.840.1.101.3.4.2.2': ['SHA-384', sha384],
	'2.16.840.1.101.3.4.2.3': ['SHA-512', sha512],
	'2.16.840.1.101.3.4.2.5': ['SHA-512/224', sha512_224],
	'2.16.840.1.101.3.4.2.6': ['SHA-512/256', sha512_256]
};
const HMAC_BY_OID: Record<string, [string, CHash]> = {
	'1.2.840.113549.2.7': ['HmacSHA1', sha1],
	'1.2.840.113549.2.8': ['HmacSHA224', sha224],
	'1.2.840.113549.2.9': ['HmacSHA256', sha256],
	'1.2.840.113549.2.10': ['HmacSHA384', sha384],
	'1.2.840.113549.2.11': ['HmacSHA512', sha512],
	'1.2.840.113549.2.12': ['HmacSHA512/224', sha512_224],
	'1.2.840.113549.2.13': ['HmacSHA512/256', sha512_256]
};
/** Java 비밀 키 알고리즘 이름 ↔ OID (PKCS#12 secretBag) */
const SECRET_ALGS: Record<string, string> = {
	'2.16.840.1.101.3.4.1': 'AES',
	'1.2.840.113549.3.7': 'DESede',
	'1.3.14.3.2.7': 'DES',
	'1.2.840.113549.2.7': 'HmacSHA1',
	'1.2.840.113549.2.8': 'HmacSHA224',
	'1.2.840.113549.2.9': 'HmacSHA256',
	'1.2.840.113549.2.10': 'HmacSHA384',
	'1.2.840.113549.2.11': 'HmacSHA512',
	'1.2.840.113549.1.5.12': 'PBKDF2WithHmacSHA1',
	'1.2.840.113549.1.5.13': 'PBES2',
	// keytool -importpass 가 쓰는 PBE 키 (값은 비밀번호 문자열)
	'1.2.840.113549.1.5.3': 'PBEWithMD5AndDES',
	'1.2.840.113549.1.5.10': 'PBEWithSHA1AndDES',
	'1.2.840.113549.1.12.1.3': 'PBEWithSHA1AndDESede',
	'1.2.840.113549.1.12.1.6': 'PBEWithSHA1AndRC2_40'
};
const SECRET_OIDS = Object.fromEntries(Object.entries(SECRET_ALGS).map(([o, n]) => [n.toUpperCase(), o]));
const CURVES: Record<string, string> = { '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521', '1.3.132.0.10': 'secp256k1', '1.3.36.3.3.2.8.1.1.7': 'brainpoolP256r1' };

// ── 암호 알고리즘 ──

/** RFC 7292 부록 B: PKCS#12 키 유도 (id 1 키, 2 IV, 3 MAC) */
export function p12kdf(hash: CHash, password: Uint8Array, salt: Uint8Array, id: number, iterations: number, n: number): Uint8Array {
	const u = hash.outputLen, v = hash.blockLen;
	const D = new Uint8Array(v).fill(id);
	const fill = (src: Uint8Array) => {
		if (!src.length) return new Uint8Array(0);
		const out = new Uint8Array(v * Math.ceil(src.length / v));
		for (let i = 0; i < out.length; i++) out[i] = src[i % src.length];
		return out;
	};
	const I = concat(fill(salt), fill(password));
	const out = new Uint8Array(n);
	for (let off = 0; off < n; off += u) {
		let A = hash(concat(D, I));
		for (let j = 1; j < iterations; j++) A = hash(A);
		out.set(A.subarray(0, Math.min(u, n - off)), off);
		const B = new Uint8Array(v);
		for (let i = 0; i < v; i++) B[i] = A[i % u];
		for (let j = 0; j < I.length; j += v) {
			let carry = 1;
			for (let k = v - 1; k >= 0; k--) {
				const x = I[j + k] + B[k] + carry;
				I[j + k] = x & 0xff;
				carry = x >> 8;
			}
		}
	}
	return out;
}

type PbeInfo = { name: string; iterations: number };

function hmacPrf(alg: Ber | undefined): [string, CHash] {
	if (!alg) return ['HmacSHA1', sha1];
	const id = berOid(alg.kids[0]);
	const h = HMAC_BY_OID[id];
	if (!h) throw new KeystoreError(`지원하지 않는 PRF: ${id}`);
	return h;
}

function pbkdf2Params(p: Ber, password: string, defaultLen?: number): { key: Uint8Array; prf: string; iterations: number } {
	const [saltN, iterN, ...rest] = p.kids;
	const lenN = rest.find((k) => k.tag === 2);
	const prfN = rest.find((k) => k.tag === 16);
	const [prf, h] = hmacPrf(prfN);
	const iterations = berInt(iterN);
	const dkLen = lenN ? berInt(lenN) : defaultLen;
	if (!dkLen) throw new KeystoreError('PBKDF2 키 길이가 없습니다');
	if (iterations > 10_000_000) throw new KeystoreError(`반복 횟수가 너무 큽니다: ${iterations}`);
	return { key: pbkdf2(h, utf8(password), saltN.value, { c: iterations, dkLen }), prf, iterations };
}

const AES_LEN: Record<string, number> = { [O.aes128]: 16, [O.aes192]: 24, [O.aes256]: 32 };

/** scrypt 가 쓸 메모리 상한 (바이트) */
export const SCRYPT_MAX_BYTES = 256 * 2 ** 20;

/** PBES2 의 키 유도: PBKDF2(HMAC-SHA*) 또는 scrypt (RFC 7914 §7, openssl pkcs8 -scrypt). 반복·메모리가 터무니없으면 거부 */
function pbes2Key(kdf: Ber, password: string, dkLen: number): { key: Uint8Array; kdf: string; iterations: number } {
	const id = berOid(kdf.kids[0]);
	if (id === O.pbkdf2) {
		const { key, prf, iterations } = pbkdf2Params(kdf.kids[1], password, dkLen);
		return { key, kdf: `PBKDF2-${prf}`, iterations };
	}
	if (id === O.scrypt) {
		const [saltN, nN, rN, pN, lenN] = kdf.kids[1].kids;
		const [N, r, p] = [berInt(nN), berInt(rN), berInt(pN)];
		// 메모리 128 × N × r 바이트: openssl 기본(N=16384, r=8)은 16MB (openssl 자신도 기본 32MB 까지만 쓴다).
		// 256MB 넘는 값은 브라우저 탭을 멈추거나 죽일 수 있어 거부 (.ppk 의 Argon2 상한 MAX_ARGON2_KIB 와 같은 크기)
		if (128 * N * r > SCRYPT_MAX_BYTES || p > 16) throw new KeystoreError(`scrypt 값이 너무 큽니다: N=${N} r=${r} p=${p} (메모리 ${Math.round((128 * N * r) / 2 ** 20)}MB, 이 화면은 ${SCRYPT_MAX_BYTES / 2 ** 20}MB 까지)`);
		return { key: scrypt(utf8(password), saltN.value, { N, r, p, dkLen: lenN ? berInt(lenN) : dkLen }), kdf: `scrypt N=${N} r=${r} p=${p}`, iterations: N };
	}
	throw new KeystoreError(`지원하지 않는 키 유도: ${id}`);
}

/** EncryptedPrivateKeyInfo·EncryptedContentInfo 의 알고리즘으로 복호화 */
export function pbeDecrypt(alg: Ber, data: Uint8Array, password: string): { plain: Uint8Array; info: PbeInfo } {
	const id = berOid(alg.kids[0]);
	const params = alg.kids[1];
	try {
		if (id === O.pbes2) {
			const [kdf, enc] = params.kids;
			const encId = berOid(enc.kids[0]);
			const iv = enc.kids[1]?.value;
			if (AES_LEN[encId]) {
				const { key, kdf: prf, iterations } = pbes2Key(kdf, password, AES_LEN[encId]);
				let plain: Uint8Array;
				try {
					plain = cbc(key, iv).decrypt(data);
				} catch {
					throw new BadDecrypt('패딩이 맞지 않습니다');
				}
				return { plain, info: { name: `PBES2 (${prf}, AES-${AES_LEN[encId] * 8}-CBC)`, iterations } };
			}
			if (encId === O.desEde3) {
				const { key, kdf: prf, iterations } = pbes2Key(kdf, password, 24);
				return { plain: des3CbcDecrypt(key, iv, data), info: { name: `PBES2 (${prf}, 3DES-CBC)`, iterations } };
			}
			throw new KeystoreError(`지원하지 않는 암호: ${encId}`);
		}
		const legacy: Record<string, [string, number, 'des3' | 'rc2', number]> = {
			[O.sha1As3des]: ['PBEWithSHA1AndDESede (3DES)', 24, 'des3', 0],
			[O.sha1As2des]: ['PBEWithSHA1AndDESede (2-key 3DES)', 16, 'des3', 0],
			[O.sha1Rc2_128]: ['PBEWithSHA1AndRC2_128', 16, 'rc2', 128],
			[O.sha1Rc2_40]: ['PBEWithSHA1AndRC2_40', 5, 'rc2', 40]
		};
		if (legacy[id]) {
			const [name, keyLen, kind, bits] = legacy[id];
			const salt = params.kids[0].value, iterations = berInt(params.kids[1]);
			const pw = bmpPassword(password);
			const key = p12kdf(sha1, pw, salt, 1, iterations, keyLen);
			const iv = p12kdf(sha1, pw, salt, 2, iterations, 8);
			const plain = kind === 'des3' ? des3CbcDecrypt(key, iv, data) : rc2CbcDecrypt(key, bits, iv, data);
			return { plain, info: { name, iterations } };
		}
		if (id === O.jceksProtector) {
			const salt = params.kids[0].value, iterations = berInt(params.kids[1]);
			const [key, iv] = md5TripleDesKey(password, salt, iterations);
			return { plain: des3CbcDecrypt(key, iv, data), info: { name: 'PBEWithMD5AndTripleDES (JCEKS)', iterations } };
		}
		if (id === O.md5Des || id === O.sha1Des) {
			const salt = params.kids[0].value, iterations = berInt(params.kids[1]);
			const h = id === O.md5Des ? md5 : sha1;
			let d = h(concat(utf8(password), salt));
			for (let i = 1; i < iterations; i++) d = h(d);
			const k = d.subarray(0, 8);
			return { plain: des3CbcDecrypt(concat(k, k, k), d.subarray(8, 16), data), info: { name: id === O.md5Des ? 'PBEWithMD5AndDES' : 'PBEWithSHA1AndDES', iterations } };
		}
	} catch (e) {
		if (e instanceof BadDecrypt) throw new BadPassword('비밀번호가 틀렸습니다');
		throw e;
	}
	throw new KeystoreError(`지원하지 않는 암호화 방식: ${id}`);
}

/** Sun PBEWithMD5AndTripleDES (com.sun.crypto.provider.PBES1Core) */
export function md5TripleDesKey(password: string, saltIn: Uint8Array, iterations: number): [Uint8Array, Uint8Array] {
	const salt = Uint8Array.from(saltIn);
	if (salt.subarray(0, 4).every((v, i) => v === salt[i + 4])) {
		for (let i = 0; i < 2; i++) {
			const t = salt[i];
			salt[i] = salt[3 - i];
			salt[3 - i] = t;
		}
	}
	// PBEKey 는 각 문자의 하위 7비트만 쓴다
	const pw = Uint8Array.from(password, (c) => c.charCodeAt(0) & 0x7f);
	const out = new Uint8Array(32);
	for (let i = 0; i < 2; i++) {
		let t: Uint8Array = salt.subarray(i * 4, i * 4 + 4);
		for (let j = 0; j < iterations; j++) t = md5(concat(t, pw));
		out.set(t, i * 16);
	}
	return [out.subarray(0, 24), out.subarray(24, 32)];
}

export type Profile = 'modern' | 'legacy';

/** 쓰기: 최신은 Java 기본과 같은 PBES2(PBKDF2-HmacSHA256, AES-256-CBC), 옛 형식은 3DES(키)·RC2-40(인증서) */
function pbeEncrypt(profile: Profile, forCerts: boolean, plain: Uint8Array, password: string): { alg: Uint8Array; data: Uint8Array } {
	if (profile === 'modern') {
		const salt = random(20), iv = random(16), iterations = 10000;
		const key = pbkdf2(sha256, utf8(password), salt, { c: iterations, dkLen: 32 });
		const alg = seq(derOid(O.pbes2), seq(seq(derOid(O.pbkdf2), seq(octet(salt), derInt(iterations), derInt(32), seq(derOid('1.2.840.113549.2.9'), NULL))), seq(derOid(O.aes256), octet(iv))));
		return { alg, data: cbc(key, iv).encrypt(plain) };
	}
	const salt = random(20), iterations = 50000;
	const pw = bmpPassword(password);
	const alg = seq(derOid(forCerts ? O.sha1Rc2_40 : O.sha1As3des), seq(octet(salt), derInt(iterations)));
	const iv = p12kdf(sha1, pw, salt, 2, iterations, 8);
	if (forCerts) return { alg, data: rc2CbcEncrypt(p12kdf(sha1, pw, salt, 1, iterations, 5), 40, iv, plain) };
	return { alg, data: des3CbcEncrypt(p12kdf(sha1, pw, salt, 1, iterations, 24), iv, plain) };
}

// ── 키 정보 ──

export type KeyInfo = { algorithm: string; bits: number | null; curve?: string; oid: string };

export function keyInfo(pkcs8: Uint8Array): KeyInfo {
	const n = parseBer(pkcs8);
	const algId = n.kids[1];
	const oid = berOid(algId.kids[0]);
	const inner = n.kids[2].value;
	switch (oid) {
		case O.rsa:
		case O.rsaPss: {
			const mod = parseBer(inner).kids[1].value;
			let i = 0;
			while (mod[i] === 0) i++;
			const bits = (mod.length - i) * 8 - Math.clz32(mod[i]) + 24;
			return { algorithm: oid === O.rsa ? 'RSA' : 'RSASSA-PSS', bits, oid };
		}
		case O.ec: {
			const curve = algId.kids[1]?.tag === 6 ? CURVES[berOid(algId.kids[1])] ?? berOid(algId.kids[1]) : undefined;
			const bits = curve === 'P-256' || curve === 'secp256k1' || curve === 'brainpoolP256r1' ? 256 : curve === 'P-384' ? 384 : curve === 'P-521' ? 521 : null;
			return { algorithm: 'EC', bits, curve, oid };
		}
		case O.ed25519:
			return { algorithm: 'Ed25519', bits: 255, oid };
		case O.ed448:
			return { algorithm: 'Ed448', bits: 448, oid };
		case O.x25519:
			return { algorithm: 'X25519', bits: 255, oid };
		case O.x448:
			return { algorithm: 'X448', bits: 448, oid };
		case O.dsa:
			return { algorithm: 'DSA', bits: null, oid };
		default:
			return { algorithm: oid, bits: null, oid };
	}
}

/** 개인키와 인증서 공개키가 짝인지. 알 수 없으면 null */
/** 개인 키(PKCS#8)가 인증서·CSR 의 공개 키와 짝인지 (공개 키만 보므로 CSR 도 된다). 판단 못 하면 null */
export function keyMatchesCert(pkcs8: Uint8Array, cert: Pick<Certificate, 'publicKey'>): boolean | null {
	try {
		const n = parseBer(pkcs8);
		const oid = berOid(n.kids[1].kids[0]);
		const inner = n.kids[2].value;
		const pub = cert.publicKey.keyBytes;
		// 알고리즘부터 다르면 짝이 아니다 (RSA-PSS 키에 RSA 인증서는 허용)
		const certOid = cert.publicKey.algOid;
		const family = (o: string) => (o === O.rsaPss ? O.rsa : o);
		if (family(certOid) !== family(oid)) return false;
		if (oid === O.rsa || oid === O.rsaPss) {
			const mod = parseBer(inner).kids[1].value;
			const certMod = parseBer(pub).kids[0].value;
			const strip = (b: Uint8Array) => b.subarray(b.findIndex((x) => x !== 0));
			return eq(strip(mod), strip(certMod));
		}
		if (oid === O.ec) {
			const sec1 = parseBer(inner);
			const pubN = sec1.kids.find((k) => k.cls === 2 && k.tag === 1);
			if (pubN) return eq(pubN.kids[0].value.subarray(1), pub);
			const d = sec1.kids[1].value;
			const curve = CURVES[berOid(n.kids[1].kids[1])];
			const c = curve === 'P-256' ? p256 : curve === 'P-384' ? p384 : curve === 'P-521' ? p521 : null;
			if (!c) return null;
			const derived = c.getPublicKey(d, pub.length < 60 || pub[0] !== 4 ? true : false);
			return eq(derived, pub);
		}
		if (oid === O.ed25519) return eq(ed25519.getPublicKey(parseBer(inner).value), pub);
		return null;
	} catch {
		return null;
	}
}

// ── 모델 ──

export type Format = 'jks' | 'jceks' | 'pkcs12';

export type KeyEntry = {
	kind: 'key';
	alias: string;
	date?: Date;
	/** PKCS#8 DER. 키 비밀번호가 달라 아직 못 풀었으면 null */
	key: Uint8Array | null;
	/** 못 푼 키 (JKS·JCEKS 에서 키 비밀번호가 저장소 비밀번호와 다를 때) */
	sealed?: { scheme: 'jks' | 'jceks' | 'pkcs12'; data: Uint8Array };
	chain: Uint8Array[];
};
export type CertEntry = { kind: 'cert'; alias: string; date?: Date; cert: Uint8Array };
export type SecretEntry = { kind: 'secret'; alias: string; date?: Date; algorithm: string; key: Uint8Array | null; sealed?: { scheme: 'jceks' | 'pkcs12'; data: Uint8Array } };
export type Entry = KeyEntry | CertEntry | SecretEntry;

export type Keystore = {
	format: Format;
	entries: Entry[];
	/** ok: 비밀번호로 무결성 확인, none: 무결성 정보 없음, unchecked: 비밀번호 없이 열어 확인 안 함 */
	integrity: 'ok' | 'none' | 'unchecked';
	/** 형식 세부 (화면 표시용) */
	details: string[];
	notes: string[];
};

export function detectFormat(b: Uint8Array): Format | 'bks' | 'pem' | null {
	if (b.length >= 4 && b[0] === 0xfe && b[1] === 0xed && b[2] === 0xfe && b[3] === 0xed) return 'jks';
	if (b.length >= 4 && b[0] === 0xce && b[1] === 0xce && b[2] === 0xce && b[3] === 0xce) return 'jceks';
	if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 0 && (b[3] === 1 || b[3] === 2)) return 'bks';
	if (b[0] === 0x30) return 'pkcs12';
	const head = new TextDecoder().decode(b.subarray(0, 200));
	if (head.includes('-----BEGIN')) return 'pem';
	return null;
}

export function load(bytes: Uint8Array, password: string): Keystore {
	const f = detectFormat(bytes);
	if (f === 'jks' || f === 'jceks') return loadJks(bytes, password, f);
	if (f === 'pkcs12') return loadP12(bytes, password);
	if (f === 'bks') throw new KeystoreError('BKS(Bouncy Castle) 키스토어는 지원하지 않습니다. keytool -importkeystore -srcstoretype BKS 로 PKCS12 로 바꿔 여세요.');
	if (f === 'pem') throw new KeystoreError('PEM 파일입니다. 아래 "PEM 에서 항목 추가" 에 붙여 넣으세요.');
	throw new KeystoreError('JKS·JCEKS·PKCS12 키스토어가 아닙니다');
}

// ── JKS·JCEKS ──

class Reader {
	p = 0;
	b: Uint8Array;
	constructor(b: Uint8Array) {
		this.b = b;
	}
	need(n: number) {
		if (this.p + n > this.b.length) throw new KeystoreError('키스토어가 잘렸습니다');
	}
	u8() {
		this.need(1);
		return this.b[this.p++];
	}
	u16() {
		this.need(2);
		const v = (this.b[this.p] << 8) | this.b[this.p + 1];
		this.p += 2;
		return v;
	}
	u32() {
		this.need(4);
		const v = ((this.b[this.p] << 24) | (this.b[this.p + 1] << 16) | (this.b[this.p + 2] << 8) | this.b[this.p + 3]) >>> 0;
		this.p += 4;
		return v;
	}
	i64() {
		const hi = this.u32(), lo = this.u32();
		return (hi | 0) * 4294967296 + lo;
	}
	bytes(n: number) {
		this.need(n);
		const v = this.b.subarray(this.p, this.p + n);
		this.p += n;
		return v;
	}
	/** Java modified UTF-8 (DataInput.readUTF) */
	utf() {
		return decodeModifiedUtf8(this.bytes(this.u16()));
	}
}

function decodeModifiedUtf8(b: Uint8Array): string {
	let s = '';
	for (let i = 0; i < b.length; ) {
		const c = b[i++];
		if (c < 0x80) s += String.fromCharCode(c);
		else if ((c & 0xe0) === 0xc0) s += String.fromCharCode(((c & 0x1f) << 6) | (b[i++] & 0x3f));
		else s += String.fromCharCode(((c & 0x0f) << 12) | ((b[i++] & 0x3f) << 6) | (b[i++] & 0x3f));
	}
	return s;
}
function encodeModifiedUtf8(s: string): Uint8Array {
	const out: number[] = [];
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		if (c >= 1 && c < 0x80) out.push(c);
		else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
		else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
	}
	return Uint8Array.from(out);
}

const WHITENER = utf8('Mighty Aphrodite');
const jksDigest = (password: string, data: Uint8Array) => sha1(concat(utf16be(password), WHITENER, data));

/** JKS KeyProtector: SHA-1 키스트림 XOR, 끝에 SHA-1(비밀번호 + 평문) 확인값 */
export function jksUnprotect(epki: Uint8Array, password: string): Uint8Array {
	const n = parseBer(epki);
	const oid = berOid(n.kids[0].kids[0]);
	if (oid !== O.jksProtector) throw new KeystoreError(`JKS 키 보호 방식이 아닙니다: ${oid}`);
	const prot = n.kids[1].value;
	const salt = prot.subarray(0, 20), enc = prot.subarray(20, prot.length - 20), check = prot.subarray(prot.length - 20);
	const pw = utf16be(password);
	const plain = new Uint8Array(enc.length);
	let d: Uint8Array = salt;
	for (let i = 0; i < enc.length; i += 20) {
		d = sha1(concat(pw, d));
		for (let k = 0; k < 20 && i + k < enc.length; k++) plain[i + k] = enc[i + k] ^ d[k];
	}
	if (!eq(sha1(concat(pw, plain)), check)) throw new BadPassword(WRONG_KEY_PW);
	return plain;
}
function jksProtect(pkcs8: Uint8Array, password: string): Uint8Array {
	const pw = utf16be(password);
	const salt = random(20);
	const enc = new Uint8Array(pkcs8.length);
	let d: Uint8Array = salt;
	for (let i = 0; i < pkcs8.length; i += 20) {
		d = sha1(concat(pw, d));
		for (let k = 0; k < 20 && i + k < pkcs8.length; k++) enc[i + k] = pkcs8[i + k] ^ d[k];
	}
	return seq(seq(derOid(O.jksProtector), NULL), octet(concat(salt, enc, sha1(concat(pw, pkcs8)))));
}

function loadJks(bytes: Uint8Array, password: string, format: 'jks' | 'jceks'): Keystore {
	const r = new Reader(bytes);
	r.u32();
	const version = r.u32();
	if (version !== 1 && version !== 2) throw new KeystoreError(`모르는 ${format.toUpperCase()} 버전: ${version}`);
	const count = r.u32();
	const entries: Entry[] = [];
	const notes: string[] = [];
	const readCert = () => {
		if (version === 2) {
			const type = r.utf();
			if (type !== 'X.509') notes.push(`X.509 가 아닌 인증서(${type})는 건너뜁니다`);
		}
		return r.bytes(r.u32());
	};
	for (let i = 0; i < count; i++) {
		const tag = r.u32();
		const alias = r.utf();
		const date = new Date(r.i64());
		if (tag === 1) {
			const prot = r.bytes(r.u32());
			const chain = Array.from({ length: r.u32() }, readCert);
			entries.push({ kind: 'key', alias, date, key: null, sealed: { scheme: format, data: Uint8Array.from(prot) }, chain: chain.map((c) => Uint8Array.from(c)) });
		} else if (tag === 2) entries.push({ kind: 'cert', alias, date, cert: Uint8Array.from(readCert()) });
		else if (tag === 3 && format === 'jceks') {
			const start = r.p;
			const obj = new JavaReader(bytes, r.p).readStream();
			const sealed = Uint8Array.from(bytes.subarray(start, obj.end));
			r.p = obj.end;
			entries.push({ kind: 'secret', alias, date, algorithm: '?', key: null, sealed: { scheme: 'jceks', data: sealed } });
		} else throw new KeystoreError(`모르는 항목 종류 ${tag} (${alias})`);
	}
	const body = bytes.subarray(0, r.p);
	const digest = r.bytes(20);
	if (r.p !== bytes.length) notes.push(`끝에 ${bytes.length - r.p}바이트가 더 있습니다`);
	let integrity: Keystore['integrity'] = 'unchecked';
	if (password) {
		if (!eq(jksDigest(password, body), digest)) throw new BadPassword('저장소 비밀번호가 틀렸거나 파일이 손상되었습니다 (무결성 확인 실패)');
		integrity = 'ok';
		for (const e of entries) if (e.kind !== 'cert') tryUnseal(e, password);
	}
	return { format, entries, integrity, details: [`${format.toUpperCase()} v${version}`, format === 'jks' ? '키 보호: JKS KeyProtector (SHA-1)' : '키 보호: PBEWithMD5AndTripleDES'], notes };
}

/** 저장된 비밀번호(또는 따로 받은 키 비밀번호)로 개인키·비밀 키를 푼다. 성공하면 true */
export function tryUnseal(e: KeyEntry | SecretEntry, password: string): boolean {
	if (!e.sealed || e.key) return !!e.key;
	try {
		if (e.kind === 'key') {
			if (e.sealed.scheme === 'jks') e.key = jksUnprotect(e.sealed.data, password);
			else {
				const n = parseBer(e.sealed.data);
				e.key = Uint8Array.from(pbeDecrypt(n.kids[0], n.kids[1].value, password).plain);
				parseBer(e.key); // 잘못 풀렸으면 여기서 실패
			}
		} else if (e.sealed.scheme === 'jceks') {
			const s = unsealJceksSecret(e.sealed.data, password);
			e.key = s.key;
			e.algorithm = s.algorithm;
		}
		delete e.sealed;
		return true;
	} catch (err) {
		if (err instanceof BadPassword || err instanceof KeystoreError) return false;
		return false;
	}
}

// ── 최소한의 Java 역직렬화 (JCEKS SealedObject 용) ──

type JClass = { name: string; flags: number; fields: { type: string; name: string }[]; super: JClass | null };
type JObject = { cls: string; fields: Record<string, unknown> };

class JavaReader {
	handles: unknown[] = [];
	b: Uint8Array;
	p: number;
	constructor(b: Uint8Array, p: number) {
		this.b = b;
		this.p = p;
	}
	u8() {
		if (this.p >= this.b.length) throw new KeystoreError('직렬화 데이터가 잘렸습니다');
		return this.b[this.p++];
	}
	u16() {
		return (this.u8() << 8) | this.u8();
	}
	i32() {
		return ((this.u8() << 24) | (this.u8() << 16) | (this.u8() << 8) | this.u8()) | 0;
	}
	bytes(n: number) {
		if (this.p + n > this.b.length) throw new KeystoreError('직렬화 데이터가 잘렸습니다');
		const v = this.b.subarray(this.p, this.p + n);
		this.p += n;
		return v;
	}
	utf() {
		return decodeModifiedUtf8(this.bytes(this.u16()));
	}
	readStream(): { obj: unknown; end: number } {
		if (this.u16() !== 0xaced || this.u16() !== 5) throw new KeystoreError('Java 직렬화 데이터가 아닙니다');
		const obj = this.content();
		return { obj, end: this.p };
	}
	content(): unknown {
		const tc = this.u8();
		switch (tc) {
			case 0x70:
				return null;
			case 0x71:
				return this.handles[this.i32() - 0x7e0000];
			case 0x74: {
				const s = this.utf();
				this.handles.push(s);
				return s;
			}
			case 0x73: {
				const desc = this.classDesc();
				const obj: JObject = { cls: desc?.name ?? '?', fields: {} };
				this.handles.push(obj);
				const chain: JClass[] = [];
				for (let c = desc; c; c = c.super) chain.unshift(c);
				for (const c of chain) {
					for (const f of c.fields) obj.fields[f.name] = this.value(f.type);
					if (c.flags & 0x01) this.skipAnnotations();
				}
				return obj;
			}
			case 0x75: {
				const desc = this.classDesc();
				const idx = this.handles.push(null) - 1;
				const n = this.i32();
				const t = desc?.name[1] ?? 'L';
				const v = t === 'B' ? Uint8Array.from(this.bytes(n)) : Array.from({ length: n }, () => this.value(t));
				this.handles[idx] = v;
				return v;
			}
			case 0x7e: {
				this.classDesc();
				const idx = this.handles.push(null) - 1;
				const v = this.content();
				this.handles[idx] = v;
				return v;
			}
			case 0x77:
				this.bytes(this.u8());
				return undefined;
			default:
				throw new KeystoreError(`지원하지 않는 직렬화 항목 0x${tc.toString(16)}`);
		}
	}
	classDesc(): JClass | null {
		const tc = this.u8();
		if (tc === 0x70) return null;
		if (tc === 0x71) return this.handles[this.i32() - 0x7e0000] as JClass;
		if (tc !== 0x72) throw new KeystoreError(`클래스 정보가 와야 할 자리에 0x${tc.toString(16)}`);
		const name = this.utf();
		this.bytes(8);
		const desc: JClass = { name, flags: 0, fields: [], super: null };
		this.handles.push(desc);
		desc.flags = this.u8();
		const n = this.u16();
		for (let i = 0; i < n; i++) {
			const type = String.fromCharCode(this.u8());
			const fname = this.utf();
			if (type === 'L' || type === '[') this.content();
			desc.fields.push({ type, name: fname });
		}
		this.skipAnnotations();
		desc.super = this.classDesc();
		return desc;
	}
	skipAnnotations() {
		while (this.b[this.p] !== 0x78) {
			if (this.b[this.p] === 0x77) {
				this.p++;
				this.bytes(this.u8());
			} else if (this.b[this.p] === 0x7a) {
				this.p++;
				this.bytes(this.i32());
			} else this.content();
		}
		this.p++;
	}
	value(t: string): unknown {
		switch (t) {
			case 'B':
			case 'Z':
				return this.u8();
			case 'C':
			case 'S':
				return this.u16();
			case 'I':
			case 'F':
				return this.i32();
			case 'J':
			case 'D':
				this.bytes(8);
				return 0;
			default:
				return this.content();
		}
	}
}

function unsealJceksSecret(data: Uint8Array, password: string): { algorithm: string; key: Uint8Array } {
	const sealed = new JavaReader(data, 0).readStream().obj as JObject;
	const f = sealed.fields;
	if (f.sealAlg !== 'PBEWithMD5AndTripleDES') throw new KeystoreError(`지원하지 않는 봉인 방식: ${String(f.sealAlg)}`);
	const params = parseBer(f.encodedParams as Uint8Array);
	const [key, iv] = md5TripleDesKey(password, params.kids[0].value, berInt(params.kids[1]));
	let plain: Uint8Array;
	try {
		plain = des3CbcDecrypt(key, iv, f.encryptedContent as Uint8Array);
	} catch {
		throw new BadPassword(WRONG_KEY_PW);
	}
	const obj = new JavaReader(plain, 0).readStream().obj as JObject;
	const keyBytes = (obj.fields.key ?? obj.fields.encoded) as Uint8Array | undefined;
	if (!(keyBytes instanceof Uint8Array)) throw new KeystoreError(`비밀 키 객체(${obj.cls})를 읽지 못했습니다`);
	return { algorithm: String(obj.fields.algorithm ?? '?'), key: keyBytes };
}

// ── PKCS#12 읽기 ──

type Bag = { type: string; value: Ber; attrs: Record<string, Ber[]> };

function parseSafeContents(b: Uint8Array): Bag[] {
	return parseBer(b).kids.map((bag) => {
		const type = berOid(bag.kids[0]);
		const attrs: Record<string, Ber[]> = {};
		for (const a of bag.kids[2]?.kids ?? []) attrs[berOid(a.kids[0])] = a.kids[1].kids;
		return { type, value: ctxInner(bag.kids[1]), attrs };
	});
}

function verifyMac(pfx: Ber, authSafe: Uint8Array, password: string): string {
	const mac = pfx.kids[2];
	const digestInfo = mac.kids[0];
	const algId = digestInfo.kids[0];
	const algOid = berOid(algId.kids[0]);
	const digest = digestInfo.kids[1].value;
	if (algOid === O.pbmac1) {
		// RFC 9579: PBKDF2 로 키를 만들고 HMAC
		const [kdf, scheme] = algId.kids[1].kids;
		const [name, h] = HMAC_BY_OID[berOid(scheme.kids[0])] ?? [];
		if (!h) throw new KeystoreError(`지원하지 않는 PBMAC1 HMAC: ${berOid(scheme.kids[0])}`);
		const { key, iterations } = pbkdf2Params(kdf.kids[1], password);
		if (!eq(hmac(h, key, authSafe), digest)) throw new BadPassword('비밀번호가 틀렸거나 파일이 손상되었습니다 (MAC 확인 실패)');
		return `MAC: PBMAC1 ${name} (반복 ${iterations.toLocaleString()})`;
	}
	const hh = HASH_BY_OID[algOid];
	if (!hh) throw new KeystoreError(`지원하지 않는 MAC 해시: ${algOid}`);
	const [name, h] = hh;
	const salt = mac.kids[1].value;
	const iterations = mac.kids[2] ? berInt(mac.kids[2]) : 1;
	// OpenSSL 은 빈 비밀번호를 00 00 으로, Java 는 빈 바이트로 다룬다
	const pws = password ? [bmpPassword(password)] : [new Uint8Array(0), new Uint8Array(2)];
	for (const pw of pws) {
		const key = p12kdf(h, pw, salt, 3, iterations, h.outputLen);
		if (eq(hmac(h, key, authSafe), digest)) return `MAC: Hmac${name.replace('-', '')} (반복 ${iterations.toLocaleString()})`;
	}
	throw new BadPassword('비밀번호가 틀렸거나 파일이 손상되었습니다 (MAC 확인 실패)');
}

function timeFromLocalKeyId(id: Uint8Array | undefined): Date | undefined {
	if (!id) return undefined;
	const m = /^Time (\d{10,14})$/.exec(new TextDecoder().decode(id));
	return m ? new Date(Number(m[1])) : undefined;
}

function loadP12(bytes: Uint8Array, password: string): Keystore {
	let pfx: Ber;
	try {
		pfx = parseBer(bytes);
	} catch (e) {
		throw new KeystoreError('PKCS12 구조를 읽지 못했습니다: ' + (e as Error).message);
	}
	if (pfx.kids.length < 2 || pfx.kids[0].tag !== 2 || berInt(pfx.kids[0]) !== 3) throw new KeystoreError('PKCS12(PFX v3) 가 아닙니다');
	const authCi = pfx.kids[1];
	if (berOid(authCi.kids[0]) !== O.data) throw new KeystoreError('공개키로 보호된 PKCS12 (signedData) 는 지원하지 않습니다');
	const authSafe = ctxInner(authCi.kids[1]).value;
	const details: string[] = ['PKCS12'];
	const notes: string[] = [];
	let integrity: Keystore['integrity'] = 'none';
	if (pfx.kids[2]) {
		if (!password) integrity = 'unchecked';
		else {
			details.push(verifyMac(pfx, authSafe, password));
			integrity = 'ok';
		}
	} else details.push('MAC 없음');
	const bags: Bag[] = [];
	const encInfo = new Set<string>();
	const addBags = (list: Bag[]) => {
		for (const b of list) {
			if (b.type === O.safeContentsBag) addBags(parseSafeContents(b.value.raw));
			else bags.push(b);
		}
	};
	let lockedCerts = false;
	for (const ci of parseBer(authSafe).kids) {
		const type = berOid(ci.kids[0]);
		if (type === O.data) addBags(parseSafeContents(ctxInner(ci.kids[1]).value));
		else if (type === O.encryptedData) {
			const eci = ctxInner(ci.kids[1]).kids[1];
			const alg = eci.kids[1];
			const encN = eci.kids[2];
			if (!encN) continue;
			const enc = encN.cons ? concat(...encN.kids.map((k) => k.value)) : encN.value;
			if (!password) {
				lockedCerts = true;
				continue;
			}
			const { plain, info } = pbeDecrypt(alg, enc, password);
			encInfo.add(`인증서 암호화: ${info.name} (반복 ${info.iterations.toLocaleString()})`);
			addBags(parseSafeContents(plain));
		} else if (type === O.envelopedData) notes.push('공개키로 암호화된 부분(envelopedData)은 읽지 않습니다');
	}
	if (lockedCerts) notes.push('인증서가 암호화되어 있어 비밀번호를 넣어야 보입니다');

	// 키 · 인증서 모으기
	type C = { der: Uint8Array; id?: string; name?: string; trusted: boolean; used: boolean; cert: Certificate | null };
	const certs: C[] = [];
	const entries: Entry[] = [];
	const keys: { entry: KeyEntry; id?: string }[] = [];
	for (const b of bags) {
		const id = b.attrs[O.localKeyId]?.[0]?.value;
		const name = b.attrs[O.friendlyName]?.[0] ? bmpString(b.attrs[O.friendlyName][0]) : undefined;
		if (b.type === O.certBag) {
			if (berOid(b.value.kids[0]) !== O.x509Cert) {
				notes.push('X.509 가 아닌 인증서는 건너뜁니다');
				continue;
			}
			const der = Uint8Array.from(ctxInner(b.value.kids[1]).value);
			let cert: Certificate | null = null;
			try {
				cert = parseCertificate(der);
			} catch {
				/* 표시 단계에서 오류로 보여 준다 */
			}
			certs.push({ der, id: id && hex(id), name, trusted: !!b.attrs[O.oracleTrusted], used: false, cert });
		} else if (b.type === O.keyBag || b.type === O.shroudedKeyBag) {
			const entry: KeyEntry = { kind: 'key', alias: name ?? '', date: timeFromLocalKeyId(id), key: null, chain: [] };
			if (b.type === O.keyBag) entry.key = Uint8Array.from(b.value.raw);
			else if (password) {
				const { plain, info } = pbeDecrypt(b.value.kids[0], b.value.kids[1].value, password);
				encInfo.add(`키 암호화: ${info.name} (반복 ${info.iterations.toLocaleString()})`);
				entry.key = Uint8Array.from(plain);
			} else entry.sealed = { scheme: 'pkcs12', data: Uint8Array.from(b.value.raw) };
			keys.push({ entry, id: id && hex(id) });
			entries.push(entry);
		} else if (b.type === O.secretBag) {
			const typeId = berOid(b.value.kids[0]);
			// Java 는 값을 OCTET STRING 으로 한 번 더 감싼다
			let inner = ctxInner(b.value.kids[1]);
			if (inner.tag === 4 && !inner.cons) inner = parseBer(inner.value);
			const entry: SecretEntry = { kind: 'secret', alias: name ?? '', date: timeFromLocalKeyId(id), algorithm: '?', key: null };
			if (typeId === O.shroudedKeyBag || typeId === O.keyBag) {
				let p8: Uint8Array | null = null;
				if (typeId === O.keyBag) p8 = inner.raw;
				else if (password) p8 = pbeDecrypt(inner.kids[0], inner.kids[1].value, password).plain;
				else entry.sealed = { scheme: 'pkcs12', data: Uint8Array.from(inner.raw) };
				if (p8) {
					const n = parseBer(p8);
					const algOid = berOid(n.kids[1].kids[0]);
					entry.algorithm = SECRET_ALGS[algOid] ?? algOid;
					entry.key = Uint8Array.from(n.kids[2].value);
				}
			} else notes.push(`모르는 비밀 키 형식 ${typeId}`);
			entries.push(entry);
		} else if (b.type === O.crlBag) notes.push('CRL 은 건너뜁니다');
	}
	// 키마다 인증서 사슬: localKeyId 가 같은 인증서 → 발급자를 따라 올라감
	for (const { entry, id } of keys) {
		let leaf = id ? certs.find((c) => c.id === id) : undefined;
		if (!leaf && keys.length === 1) leaf = certs.find((c) => !c.trusted && entry.key && c.cert && keyMatchesCert(entry.key, c.cert));
		if (!leaf && keys.length === 1 && certs.length && !certs.some((c) => c.id)) leaf = certs[0];
		if (!leaf) continue;
		leaf.used = true;
		const chain = [leaf];
		for (let cur = leaf; chain.length < 10; ) {
			if (!cur.cert || eq(cur.cert.issuerRaw, cur.cert.subjectRaw)) break;
			const next = certs.find((c) => !chain.includes(c) && c.cert && eq(c.cert.subjectRaw, cur.cert!.issuerRaw));
			if (!next) break;
			next.used = true;
			chain.push(next);
			cur = next;
		}
		entry.chain = chain.map((c) => c.der);
		if (!entry.alias) entry.alias = leaf.name ?? '';
	}
	for (const c of certs) {
		if (c.used && !c.trusted) continue;
		entries.push({ kind: 'cert', alias: c.name ?? '', cert: c.der });
		if (!c.trusted && !c.used) notes.push(`"${c.name ?? c.cert?.subject.find((r) => r.name === 'CN')?.value ?? '이름 없음'}" 인증서는 신뢰 표시가 없고 어느 키의 사슬에도 속하지 않습니다. Java 는 이런 인증서를 무시하므로, 이 도구로 저장하면 신뢰 인증서 항목이 됩니다.`);
	}
	// 별칭이 없거나 겹치면 Java 처럼 채운다
	const used = new Set<string>();
	entries.forEach((e, i) => {
		let a = e.alias || String(i + 1);
		if (used.has(a.toLowerCase())) {
			let k = 2;
			while (used.has(`${a}-${k}`.toLowerCase())) k++;
			a = `${a}-${k}`;
		}
		used.add(a.toLowerCase());
		e.alias = a;
	});
	details.push(...encInfo);
	return { format: 'pkcs12', entries, integrity, details, notes };
}

// ── 쓰기 ──

export type SaveFormat = 'pkcs12' | 'pkcs12-legacy' | 'jks' | 'pkcs12-nopass';
export const SAVE_FORMATS: { id: SaveFormat; label: string; desc: string }[] = [
	{ id: 'pkcs12', label: 'PKCS12 (.p12)', desc: 'Java 9+ 기본. AES-256 + HMAC-SHA256 (Java 8u301·11.0.12 이상, OpenSSL 1.1.1 이상)' },
	{ id: 'pkcs12-legacy', label: 'PKCS12 옛 형식', desc: '3DES·RC2-40 + HMAC-SHA1. 오래된 Java 8·OpenSSL 1.0·Windows 7 등에서 열어야 할 때' },
	{ id: 'jks', label: 'JKS (.jks)', desc: 'Java 8 이전 기본 형식. 오래된 서버 설정이 JKS 를 요구할 때 (비밀 키는 못 담음)' },
	{ id: 'pkcs12-nopass', label: 'PKCS12 비밀번호 없음', desc: '인증서만 든 truststore 용. 무결성 검사 없음 (Java 18+ 에서 비밀번호 없이 읽힘)' }
];

export type SaveOptions = { format: SaveFormat; password: string; now?: number };

export function save(entries: Entry[], o: SaveOptions): Uint8Array {
	const pending = entries.filter((e) => e.kind !== 'cert' && !e.key);
	if (pending.length) throw new KeystoreError(`풀지 못한 키가 있습니다: ${pending.map((e) => e.alias).join(', ')}. 키 비밀번호를 넣어 풀거나 그 항목을 지우세요.`);
	const aliases = entries.map((e) => e.alias.trim().toLowerCase());
	const dup = aliases.filter((a, i) => aliases.indexOf(a) !== i);
	if (aliases.some((a) => !a)) throw new KeystoreError('별칭이 빈 항목이 있습니다');
	if (dup.length) throw new KeystoreError(`별칭이 겹칩니다 (대소문자 무시): ${[...new Set(dup)].join(', ')}`);
	if (o.format === 'pkcs12-nopass') {
		if (entries.some((e) => e.kind !== 'cert')) throw new KeystoreError('비밀번호 없는 PKCS12 에는 인증서만 담을 수 있습니다');
		return saveP12(entries, '', 'modern', true, o.now);
	}
	if (!o.password) throw new KeystoreError('저장소 비밀번호를 넣으세요');
	if (o.password.length < 6) throw new KeystoreError('keytool 은 6자 이상인 비밀번호만 받습니다');
	if (o.format === 'jks') return saveJks(entries, o.password, o.now);
	return saveP12(entries, o.password, o.format === 'pkcs12' ? 'modern' : 'legacy', false, o.now);
}

function saveJks(entries: Entry[], password: string, now = Date.now()): Uint8Array {
	if (entries.some((e) => e.kind === 'secret')) throw new KeystoreError('JKS 에는 비밀 키를 담을 수 없습니다. PKCS12 로 저장하세요.');
	const parts: Uint8Array[] = [];
	const u32 = (v: number) => Uint8Array.from([v >>> 24, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
	const i64 = (v: number) => concat(u32(Math.floor(v / 4294967296)), u32(v >>> 0));
	const utf = (s: string) => {
		const b = encodeModifiedUtf8(s);
		return concat(Uint8Array.from([b.length >> 8, b.length & 0xff]), b);
	};
	const cert = (der: Uint8Array) => concat(utf('X.509'), u32(der.length), der);
	parts.push(Uint8Array.from([0xfe, 0xed, 0xfe, 0xed]), u32(2), u32(entries.length));
	for (const e of entries) {
		const head = concat(utf(e.alias.trim().toLowerCase()), i64(e.date?.getTime() ?? now));
		if (e.kind === 'key') {
			const prot = jksProtect(e.key!, password);
			parts.push(u32(1), head, u32(prot.length), prot, u32(e.chain.length), ...e.chain.map(cert));
		} else if (e.kind === 'cert') parts.push(u32(2), head, cert(e.cert));
	}
	const body = concat(...parts);
	return concat(body, jksDigest(password, body));
}

const attr = (oid: string, ...v: Uint8Array[]) => seq(derOid(oid), set(...v));
const safeBag = (type: string, value: Uint8Array, attrs: Uint8Array[]) => seq(derOid(type), ctx(0, value), ...(attrs.length ? [set(...attrs)] : []));
const certBag = (der: Uint8Array, attrs: Uint8Array[]) => safeBag(O.certBag, seq(derOid(O.x509Cert), ctx(0, octet(der))), attrs);
const dataCi = (content: Uint8Array) => seq(derOid(O.data), ctx(0, octet(content)));

function saveP12(entries: Entry[], password: string, profile: Profile, nopass: boolean, now = Date.now()): Uint8Array {
	const keyBags: Uint8Array[] = [];
	const certBags: Uint8Array[] = [];
	let t = now;
	for (const e of entries) {
		const alias = e.alias.trim();
		const name = attr(O.friendlyName, bmp(alias));
		if (e.kind === 'key') {
			// Java 처럼 localKeyId = "Time <ms>" (keytool 이 만든 날짜로 보여 준다)
			const id = attr(O.localKeyId, octet(utf8(`Time ${e.date?.getTime() ?? t++}`)));
			const { alg, data } = pbeEncrypt(profile, false, e.key!, password);
			keyBags.push(safeBag(O.shroudedKeyBag, seq(alg, octet(data)), [id, name]));
			e.chain.forEach((c, i) => certBags.push(certBag(c, i === 0 ? [id, name] : [])));
		} else if (e.kind === 'cert') {
			certBags.push(certBag(e.cert, [name, attr(O.oracleTrusted, derOid(O.anyEku))]));
		} else {
			const algOid = SECRET_OIDS[e.algorithm.toUpperCase()];
			if (!algOid) throw new KeystoreError(`PKCS12 에 담을 수 없는 비밀 키 알고리즘: ${e.algorithm}`);
			const p8 = seq(derInt(0), seq(derOid(algOid)), octet(e.key!));
			const { alg, data } = pbeEncrypt(profile, false, p8, password);
			const id = attr(O.localKeyId, octet(utf8(`Time ${e.date?.getTime() ?? t++}`)));
			keyBags.push(safeBag(O.secretBag, seq(derOid(O.shroudedKeyBag), ctx(0, octet(seq(alg, octet(data))))), [id, name]));
		}
	}
	const cis: Uint8Array[] = [];
	if (certBags.length) {
		const sc = seq(...certBags);
		if (nopass) cis.push(dataCi(sc));
		else {
			const { alg, data } = pbeEncrypt(profile, true, sc, password);
			cis.push(seq(derOid(O.encryptedData), ctx(0, seq(derInt(0), seq(derOid(O.data), alg, tlv(0x80, data))))));
		}
	}
	if (keyBags.length) cis.push(dataCi(seq(...keyBags)));
	const authSafe = seq(...cis);
	const parts = [derInt(3), dataCi(authSafe)];
	if (!nopass) {
		const [hashOid, h, iterations] = profile === 'modern' ? ['2.16.840.1.101.3.4.2.1', sha256, 10000] as const : ['1.3.14.3.2.26', sha1, 100000] as const;
		const salt = random(20);
		const key = p12kdf(h, bmpPassword(password), salt, 3, iterations, h.outputLen);
		parts.push(seq(seq(seq(derOid(hashOid), NULL), octet(hmac(h, key, authSafe))), octet(salt), derInt(iterations)));
	}
	return seq(...parts);
}

// ── PEM ──

const b64 = (b: Uint8Array) => {
	let s = '';
	for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
	return btoa(s);
};
export const pem = (der: Uint8Array, label: string) => `-----BEGIN ${label}-----\n${b64(der).match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----\n`;

export type PemItem = { label: string; der: Uint8Array };
export function pemBlocks(text: string): PemItem[] {
	const out: PemItem[] = [];
	const re = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g;
	for (let m: RegExpExecArray | null; (m = re.exec(text)); ) {
		const body = m[2].replace(/^[A-Za-z-]+:.*$/gm, '').replace(/\s+/g, '');
		try {
			out.push({ label: m[1], der: Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) });
		} catch {
			throw new KeystoreError(`${m[1]} 블록의 Base64 가 잘못되었습니다`);
		}
	}
	return out;
}

/** PEM·DER 개인키 → PKCS#8 (PKCS#1 RSA, SEC1 EC, 암호화된 PKCS#8 도) */
export function toPkcs8(item: PemItem, password = ''): Uint8Array {
	switch (item.label) {
		case 'PRIVATE KEY':
			parseBer(item.der);
			return item.der;
		case 'RSA PRIVATE KEY':
			return seq(derInt(0), seq(derOid(O.rsa), NULL), octet(item.der));
		case 'EC PRIVATE KEY': {
			const n = parseBer(item.der);
			const params = n.kids.find((k) => k.cls === 2 && k.tag === 0);
			if (!params) throw new KeystoreError('EC 개인키에 곡선 정보가 없습니다');
			return seq(derInt(0), seq(derOid(O.ec), params.kids[0].raw), octet(item.der));
		}
		case 'ENCRYPTED PRIVATE KEY': {
			if (!password) throw new BadPassword(NEED_KEY_PW);
			const n = parseBer(item.der);
			// 키스토어 비밀번호와 헷갈리지 않게 "키" 비밀번호라고 밝힌다 (패딩이 틀린 경우와 우연히 맞았지만 DER 이 아닌 경우 모두)
			let plain: Uint8Array;
			try {
				plain = pbeDecrypt(n.kids[0], n.kids[1].value, password).plain;
			} catch (e) {
				// 지원하지 않는 암호 같은 다른 오류는 그대로
				throw e instanceof BadPassword ? new BadPassword(WRONG_KEY_PW) : e;
			}
			try {
				parseBer(plain);
			} catch {
				throw new BadPassword(WRONG_KEY_PW);
			}
			return Uint8Array.from(plain);
		}
		default:
			throw new KeystoreError(`개인키가 아닙니다: ${item.label}`);
	}
}

/** 인증서를 잎 → 루트 순서로 (발급자를 따라감). 남는 것은 뒤에 */
export function orderChain(ders: Uint8Array[], leafFor?: Uint8Array): Uint8Array[] {
	const certs = ders.map((der) => {
		try {
			return { der, c: parseCertificate(der) };
		} catch {
			throw new KeystoreError('인증서를 읽지 못했습니다');
		}
	});
	if (!certs.length) return [];
	let leaf = leafFor ? certs.find((x) => keyMatchesCert(leafFor, x.c)) : undefined;
	if (!leaf) leaf = certs.find((x) => !certs.some((y) => y !== x && eq(y.c.issuerRaw, x.c.subjectRaw) && !eq(y.c.subjectRaw, y.c.issuerRaw))) ?? certs[0];
	const chain = [leaf];
	for (let cur = leaf; ; ) {
		if (eq(cur.c.issuerRaw, cur.c.subjectRaw)) break;
		const next = certs.find((x) => !chain.includes(x) && eq(x.c.subjectRaw, cur.c.issuerRaw));
		if (!next) break;
		chain.push(next);
		cur = next;
	}
	return [...chain, ...certs.filter((x) => !chain.includes(x))].map((x) => x.der);
}

// ── 자체 서명 인증서 ──

export type SelfSignedOptions = {
	cn: string;
	org?: string;
	unit?: string;
	country?: string;
	san: string[];
	days: number;
	alg: 'RSA-2048' | 'RSA-3072' | 'RSA-4096' | 'EC-P256' | 'EC-P384';
	now?: number;
};

const utf8Str = (s: string) => tlv(0x0c, utf8(s));
function derTime(d: Date): Uint8Array {
	const p = (n: number, w = 2) => String(n).padStart(w, '0');
	const y = d.getUTCFullYear();
	const body = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
	return y < 2050 && y >= 1950 ? tlv(0x17, utf8(String(y).slice(2) + body)) : tlv(0x18, utf8(p(y, 4) + body));
}
export function ipBytes(s: string): Uint8Array | null {
	const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
	if (v4) {
		const b = v4.slice(1).map(Number);
		return b.every((x) => x <= 255) ? Uint8Array.from(b) : null;
	}
	if (!s.includes(':') || !/^[0-9a-f:.]+$/i.test(s)) return null;
	const [head, tail] = s.split('::');
	if (s.split('::').length > 2) return null;
	const part = (x: string | undefined) => (x ? x.split(':').map((h) => parseInt(h, 16)) : []);
	const h = part(head), t = part(tail);
	const words = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill(0), ...t];
	if (words.length !== 8 || words.some((w) => !(w >= 0 && w <= 0xffff))) return null;
	return Uint8Array.from(words.flatMap((w) => [w >> 8, w & 0xff]));
}

/** ECDSA 서명: WebCrypto 의 r||s → DER SEQUENCE{r, s} */
function ecdsaDer(raw: Uint8Array): Uint8Array {
	const n = raw.length / 2;
	return seq(derInt(raw.subarray(0, n)), derInt(raw.subarray(n)));
}

export async function selfSigned(o: SelfSignedOptions): Promise<{ key: Uint8Array; cert: Uint8Array }> {
	if (!o.cn.trim()) throw new KeystoreError('CN(이름)을 넣으세요');
	if (!(o.days >= 1 && o.days <= 36500)) throw new KeystoreError('유효 기간은 1~36500일');
	const rsa = o.alg.startsWith('RSA');
	let spki: Uint8Array, key: Uint8Array;
	let sign: (tbs: Uint8Array) => Promise<Uint8Array>;
	if (rsa) {
		// RSA 키 생성은 WebCrypto 로 (https·localhost 에서만 있음)
		if (typeof crypto === 'undefined' || !crypto.subtle) throw new KeystoreError('RSA 키는 https 또는 localhost 에서만 만들 수 있습니다 (브라우저가 http 에서는 WebCrypto 를 막습니다). EC 를 고르세요.');
		const params: RsaHashedKeyGenParams = { name: 'RSASSA-PKCS1-v1_5', modulusLength: Number(o.alg.slice(4)), publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
		const kp = (await crypto.subtle.generateKey(params, true, ['sign', 'verify'])) as CryptoKeyPair;
		spki = new Uint8Array(await crypto.subtle.exportKey('spki', kp.publicKey));
		key = new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey));
		sign = async (tbs) => new Uint8Array(await crypto.subtle.sign({ name: 'RSASSA-PKCS1-v1_5' }, kp.privateKey, tbs as BufferSource));
	} else {
		// EC 는 @noble/curves 로: http 에서도 동작한다. P-256 은 SHA-256, P-384 는 SHA-384 로 서명
		const [c, curveOid] = o.alg === 'EC-P256' ? [p256, '1.2.840.10045.3.1.7'] : [p384, '1.3.132.0.34'];
		const sk = c.utils.randomSecretKey(random(c === p256 ? 48 : 72));
		const pub = c.getPublicKey(sk, false);
		const algId = seq(derOid(O.ec), derOid(curveOid));
		spki = seq(algId, tlv(0x03, new Uint8Array([0]), pub));
		key = seq(derInt(0), algId, octet(seq(derInt(1), octet(sk), ctx(1, tlv(0x03, new Uint8Array([0]), pub)))));
		sign = async (tbs) => ecdsaDer(c.sign(tbs, sk));
	}
	const sigAlg = rsa ? seq(derOid('1.2.840.113549.1.1.11'), NULL) : seq(derOid(o.alg === 'EC-P256' ? '1.2.840.10045.4.3.2' : '1.2.840.10045.4.3.3'));
	const rdn = (oid: string, v: Uint8Array) => set(seq(derOid(oid), v));
	const name = seq(
		...(o.country?.trim() ? [rdn('2.5.4.6', tlv(0x13, utf8(o.country.trim().toUpperCase())))] : []),
		...(o.org?.trim() ? [rdn('2.5.4.10', utf8Str(o.org.trim()))] : []),
		...(o.unit?.trim() ? [rdn('2.5.4.11', utf8Str(o.unit.trim()))] : []),
		rdn('2.5.4.3', utf8Str(o.cn.trim()))
	);
	const now = o.now ?? Date.now();
	const nb = new Date(Math.floor(now / 1000) * 1000 - 60000);
	const na = new Date(nb.getTime() + o.days * 86400000);
	const serial = random(16);
	serial[0] &= 0x7f;
	if (!serial[0]) serial[0] = 1;
	const spkiN = parseBer(spki);
	const ski = sha1(spkiN.kids[1].value.subarray(1));
	const sanNames = o.san
		.map((s) => s.trim())
		.filter(Boolean)
		.map((s) => {
			const ip = ipBytes(s);
			return ip ? tlv(0x87, ip) : tlv(0x82, utf8(s));
		});
	const ext = (oid: string, critical: boolean, value: Uint8Array) => seq(derOid(oid), ...(critical ? [tlv(0x01, Uint8Array.of(0xff))] : []), octet(value));
	const exts = [
		ext('2.5.29.14', false, octet(ski)),
		ext('2.5.29.19', true, seq()),
		// digitalSignature(+keyEncipherment RSA)
		ext('2.5.29.15', true, rsa ? tlv(0x03, Uint8Array.of(5, 0xa0)) : tlv(0x03, Uint8Array.of(7, 0x80))),
		ext('2.5.29.37', false, seq(derOid('1.3.6.1.5.5.7.3.1'), derOid('1.3.6.1.5.5.7.3.2'))),
		...(sanNames.length ? [ext('2.5.29.17', false, seq(...sanNames))] : [])
	];
	const tbs = seq(ctx(0, derInt(2)), derInt(serial), sigAlg, name, seq(derTime(nb), derTime(na)), name, spki, ctx(3, seq(...exts)));
	const sig = await sign(tbs);
	const cert = seq(tbs, sigAlg, tlv(0x03, new Uint8Array([0]), sig));
	return { key, cert };
}
