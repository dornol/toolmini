// JWT 서명·검증 (HS·RS·PS·ES·EdDSA). WebCrypto는 https에서만 되므로 @noble과 BigInt로 직접 계산한다.
import { hmac } from '@noble/hashes/hmac.js';
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { p256, p384, p521 } from '@noble/curves/nist.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { ed448 } from '@noble/curves/ed448.js';
import * as A from './asn1.js';
import { sequence, tlv, oid as derOid, bitString } from './der.js';

export class JwtError extends Error {}

export const ALGS = ['HS256', 'HS384', 'HS512', 'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA'] as const;
export type Alg = (typeof ALGS)[number];

const HASH = { '256': sha256, '384': sha384, '512': sha512 } as const;
type Bits = keyof typeof HASH;
const bitsOf = (alg: string) => alg.slice(2) as Bits;

// ── base64url ──

export function b64url(b: Uint8Array): string {
	let s = '';
	for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64url(s: string): Uint8Array {
	const t = s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '').replace(/=+$/, '');
	if (!/^[A-Za-z0-9+/]*$/.test(t) || t.length % 4 === 1) throw new JwtError('base64url이 아닙니다');
	const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const utf8 = (s: string) => new TextEncoder().encode(s);

// ── BigInt 도우미 ──

const toBig = (b: Uint8Array) => (b.length ? BigInt('0x' + A.hex(b)) : 0n);
function toBytes(n: bigint, len: number): Uint8Array {
	const h = n.toString(16).padStart(len * 2, '0');
	if (h.length > len * 2) throw new JwtError('수가 너무 큽니다');
	return Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16));
}
function modPow(b: bigint, e: bigint, m: bigint): bigint {
	let r = 1n;
	b %= m;
	while (e > 0n) {
		if (e & 1n) r = (r * b) % m;
		b = (b * b) % m;
		e >>= 1n;
	}
	return r;
}
const byteLen = (n: bigint) => Math.ceil(n.toString(16).length / 2);

// ── 키 모델 ──

export type Key =
	| { kty: 'oct'; k: Uint8Array }
	| { kty: 'RSA'; n: bigint; e: bigint; d?: bigint; p?: bigint; q?: bigint; dp?: bigint; dq?: bigint; qi?: bigint }
	| { kty: 'EC'; crv: 'P-256' | 'P-384' | 'P-521'; pub: Uint8Array; d?: Uint8Array }
	| { kty: 'OKP'; crv: 'Ed25519' | 'Ed448'; pub: Uint8Array; d?: Uint8Array };

export const isPrivate = (k: Key) => (k.kty === 'oct' ? true : k.kty === 'RSA' ? k.d !== undefined : k.d !== undefined);

const CURVES = { 'P-256': p256, 'P-384': p384, 'P-521': p521 } as const;
const CURVE_OID: Record<string, 'P-256' | 'P-384' | 'P-521'> = { '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521' };
const CRV_LEN = { 'P-256': 32, 'P-384': 48, 'P-521': 66 } as const;
const OID = { rsa: '1.2.840.113549.1.1.1', rsaPss: '1.2.840.113549.1.1.10', ec: '1.2.840.10045.2.1', ed25519: '1.3.101.112', ed448: '1.3.101.113' };

export function describeKey(k: Key): string {
	if (k.kty === 'oct') return `대칭 키 (${k.k.length}바이트)`;
	if (k.kty === 'RSA') return `RSA ${k.n.toString(2).length}비트 ${k.d !== undefined ? '개인 키' : '공개 키'}`;
	return `${k.crv} ${k.d ? '개인 키' : '공개 키'}`;
}

/** 이 키로 쓸 수 있는 알고리즘 */
export function algsFor(k: Key): Alg[] {
	if (k.kty === 'oct') return ['HS256', 'HS384', 'HS512'];
	if (k.kty === 'RSA') return ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512'];
	if (k.kty === 'EC') return [({ 'P-256': 'ES256', 'P-384': 'ES384', 'P-521': 'ES512' } as const)[k.crv]];
	return ['EdDSA'];
}

// ── 키 읽기: PEM(PKCS#8·PKCS#1·SEC1·SPKI·인증서) · JWK · JWKS ──

function pemBlocks(text: string): { label: string; der: Uint8Array }[] {
	const out: { label: string; der: Uint8Array }[] = [];
	const re = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		const body = m[2].replace(/^[A-Za-z-]+:.*$/gm, '').replace(/\s+/g, '');
		out.push({ label: m[1], der: Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) });
	}
	return out;
}

function rsaFromPkcs1Private(n: A.Node): Key {
	const k = A.kids(n).map((x) => A.bigint(x));
	return { kty: 'RSA', n: k[1], e: k[2], d: k[3], p: k[4], q: k[5], dp: k[6], dq: k[7], qi: k[8] };
}
function rsaFromPkcs1Public(n: A.Node): Key {
	const k = A.kids(n);
	return { kty: 'RSA', n: A.bigint(k[0]), e: A.bigint(k[1]) };
}
function ecPublicFromPrivate(crv: 'P-256' | 'P-384' | 'P-521', d: Uint8Array) {
	return CURVES[crv].getPublicKey(d, false);
}
function fromSec1(n: A.Node, crvHint?: 'P-256' | 'P-384' | 'P-521'): Key {
	const k = A.kids(n);
	const d = A.content(k[1]);
	let crv = crvHint;
	let pub: Uint8Array | undefined;
	for (const x of k.slice(2)) {
		if (A.isCtx(x, 0)) crv = CURVE_OID[A.oid(A.kids(x)[0])] ?? crv;
		if (A.isCtx(x, 1)) pub = A.bitString(A.kids(x)[0]).bytes;
	}
	if (!crv) throw new JwtError('지원하지 않는 EC 곡선입니다 (P-256·P-384·P-521만)');
	const len = CRV_LEN[crv];
	const dd = d.length < len ? new Uint8Array([...new Uint8Array(len - d.length), ...d]) : d;
	return { kty: 'EC', crv, d: dd, pub: pub ?? ecPublicFromPrivate(crv, dd) };
}
function fromSpki(n: A.Node): Key {
	const [algId, bits] = A.kids(n);
	const o = A.oid(A.kids(algId)[0]);
	const pub = A.bitString(bits).bytes;
	if (o === OID.rsa || o === OID.rsaPss) return rsaFromPkcs1Public(A.parseAll(pub));
	if (o === OID.ec) {
		const crv = CURVE_OID[A.oid(A.kids(algId)[1])];
		if (!crv) throw new JwtError('지원하지 않는 EC 곡선입니다 (P-256·P-384·P-521만)');
		return { kty: 'EC', crv, pub: CURVES[crv].Point.fromBytes(pub).toBytes(false) };
	}
	if (o === OID.ed25519) return { kty: 'OKP', crv: 'Ed25519', pub };
	if (o === OID.ed448) return { kty: 'OKP', crv: 'Ed448', pub };
	throw new JwtError(`지원하지 않는 공개 키 종류입니다 (${o})`);
}
function fromPkcs8(n: A.Node): Key {
	const k = A.kids(n);
	const algId = k[1];
	const o = A.oid(A.kids(algId)[0]);
	const inner = A.content(k[2]);
	if (o === OID.rsa || o === OID.rsaPss) return rsaFromPkcs1Private(A.parseAll(inner));
	if (o === OID.ec) return fromSec1(A.parseAll(inner), CURVE_OID[A.oid(A.kids(algId)[1])]);
	if (o === OID.ed25519 || o === OID.ed448) {
		const d = A.content(A.parseAll(inner));
		const curve = o === OID.ed25519 ? ed25519 : ed448;
		return { kty: 'OKP', crv: o === OID.ed25519 ? 'Ed25519' : 'Ed448', d, pub: curve.getPublicKey(d) };
	}
	throw new JwtError(`지원하지 않는 개인 키 종류입니다 (${o})`);
}
function fromCert(n: A.Node): Key {
	const tbs = A.kids(A.kids(n)[0]);
	// 버전([0])이 있으면 한 칸 밀린다
	const off = A.isCtx(tbs[0], 0) ? 1 : 0;
	return fromSpki(tbs[off + 5]);
}

function fromJwk(j: Record<string, unknown>): Key {
	const big = (x: unknown) => toBig(unb64url(String(x)));
	const bytes = (x: unknown) => unb64url(String(x));
	switch (j.kty) {
		case 'oct':
			return { kty: 'oct', k: bytes(j.k) };
		case 'RSA':
			return {
				kty: 'RSA',
				n: big(j.n),
				e: big(j.e),
				...(j.d ? { d: big(j.d), p: j.p ? big(j.p) : undefined, q: j.q ? big(j.q) : undefined, dp: j.dp ? big(j.dp) : undefined, dq: j.dq ? big(j.dq) : undefined, qi: j.qi ? big(j.qi) : undefined } : {})
			};
		case 'EC': {
			const crv = j.crv as 'P-256' | 'P-384' | 'P-521';
			if (!(crv in CRV_LEN)) throw new JwtError(`지원하지 않는 곡선: ${String(j.crv)}`);
			const pub = new Uint8Array([4, ...bytes(j.x), ...bytes(j.y)]);
			CURVES[crv].Point.fromBytes(pub);
			return { kty: 'EC', crv, pub, ...(j.d ? { d: bytes(j.d) } : {}) };
		}
		case 'OKP': {
			if (j.crv !== 'Ed25519' && j.crv !== 'Ed448') throw new JwtError(`EdDSA 서명용이 아닌 곡선입니다: ${String(j.crv)}`);
			return { kty: 'OKP', crv: j.crv, pub: bytes(j.x), ...(j.d ? { d: bytes(j.d) } : {}) };
		}
	}
	throw new JwtError(`지원하지 않는 JWK kty: ${String(j.kty)}`);
}

export interface ParsedKey {
	key: Key;
	/** JWK의 kid (JWKS에서 고른 경우 포함) */
	kid?: string;
	source: string;
}

/** 키 텍스트 읽기. kid를 주면 JWKS에서 그 키를 고른다 */
export function parseKey(text: string, kid?: string): ParsedKey {
	const t = text.trim();
	if (!t) throw new JwtError('키가 비어 있습니다');
	if (t.startsWith('{')) {
		let j: Record<string, unknown>;
		try {
			j = JSON.parse(t);
		} catch {
			throw new JwtError('JSON 형식이 아닙니다');
		}
		if (Array.isArray(j.keys)) {
			const keys = j.keys as Record<string, unknown>[];
			const pick = (kid && keys.find((k) => k.kid === kid)) || (keys.length === 1 ? keys[0] : undefined);
			if (!pick) throw new JwtError(kid ? `JWKS에 kid "${kid}"인 키가 없습니다` : `JWKS에 키가 ${keys.length}개 있습니다 — 토큰 헤더의 kid로 고릅니다`);
			return { key: fromJwk(pick), kid: pick.kid as string | undefined, source: 'JWKS' };
		}
		return { key: fromJwk(j), kid: j.kid as string | undefined, source: 'JWK' };
	}
	const blocks = pemBlocks(t);
	if (!blocks.length) throw new JwtError('PEM(-----BEGIN …-----)이나 JWK(JSON)가 아닙니다. HS 알고리즘이면 시크릿 칸에 넣으세요');
	const { label, der } = blocks.find((b) => b.label !== 'EC PARAMETERS') ?? blocks[0];
	let n: A.Node;
	try {
		n = A.parseAll(der);
	} catch {
		throw new JwtError('PEM 내용을 읽지 못했습니다');
	}
	const key =
		label === 'PRIVATE KEY'
			? fromPkcs8(n)
			: label === 'RSA PRIVATE KEY'
				? rsaFromPkcs1Private(n)
				: label === 'EC PRIVATE KEY'
					? fromSec1(n)
					: label === 'PUBLIC KEY'
						? fromSpki(n)
						: label === 'RSA PUBLIC KEY'
							? rsaFromPkcs1Public(n)
							: label === 'CERTIFICATE'
								? fromCert(n)
								: null;
	if (!key) throw new JwtError(label === 'ENCRYPTED PRIVATE KEY' ? '암호화된 개인 키는 읽을 수 없습니다 (openssl pkcs8 -nocrypt로 풀어 주세요)' : `지원하지 않는 PEM 종류: ${label}`);
	return { key, source: label };
}

/** 공개 키 부분만 */
export function publicOf(k: Key): Key {
	if (k.kty === 'RSA') return { kty: 'RSA', n: k.n, e: k.e };
	if (k.kty === 'EC' || k.kty === 'OKP') return { ...k, d: undefined };
	return k;
}

export function toJwk(k: Key, kid?: string): Record<string, string> {
	const out: Record<string, string> = {};
	if (k.kty === 'oct') Object.assign(out, { kty: 'oct', k: b64url(k.k) });
	else if (k.kty === 'RSA') {
		Object.assign(out, { kty: 'RSA', n: b64url(toBytes(k.n, byteLen(k.n))), e: b64url(toBytes(k.e, byteLen(k.e))) });
	} else if (k.kty === 'EC') {
		const len = CRV_LEN[k.crv];
		Object.assign(out, { kty: 'EC', crv: k.crv, x: b64url(k.pub.subarray(1, 1 + len)), y: b64url(k.pub.subarray(1 + len)) });
	} else Object.assign(out, { kty: 'OKP', crv: k.crv, x: b64url(k.pub) });
	if (kid) out.kid = kid;
	return out;
}

const pem = (label: string, der: Uint8Array) => `-----BEGIN ${label}-----\n${b64std(der).match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----`;
const b64std = (b: Uint8Array) => b64url(b).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url(b).length % 4)) % 4);
const derUint = (n: bigint) => {
	let h = n.toString(16);
	if (h.length % 2) h = '0' + h;
	if (parseInt(h.slice(0, 2), 16) & 0x80) h = '00' + h;
	return tlv(0x02, Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16)));
};

/** 공개 키 PEM (SPKI) */
export function publicPem(k: Key): string {
	if (k.kty === 'oct') throw new JwtError('대칭 키에는 공개 키가 없습니다');
	let spki: Uint8Array;
	if (k.kty === 'RSA') spki = sequence(sequence(derOid(OID.rsa), new Uint8Array([5, 0])), bitString(sequence(derUint(k.n), derUint(k.e))));
	else if (k.kty === 'EC') spki = sequence(sequence(derOid(OID.ec), derOid(Object.keys(CURVE_OID).find((o) => CURVE_OID[o] === k.crv)!)), bitString(k.pub));
	else spki = sequence(sequence(derOid(k.crv === 'Ed25519' ? OID.ed25519 : OID.ed448)), bitString(k.pub));
	return pem('PUBLIC KEY', spki);
}

// ── RSA ──

const DIGEST_INFO: Record<Bits, string> = {
	'256': '3031300d060960864801650304020105000420',
	'384': '3041300d060960864801650304020205000430',
	'512': '3051300d060960864801650304020305000440'
};
const fromHex = (h: string) => Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16));

function rsaPrivate(k: Extract<Key, { kty: 'RSA' }>, m: bigint): bigint {
	if (k.d === undefined) throw new JwtError('RSA 개인 키가 필요합니다');
	if (k.p && k.q && k.dp && k.dq && k.qi) {
		// CRT
		const m1 = modPow(m, k.dp, k.p);
		const m2 = modPow(m, k.dq, k.q);
		const h = (k.qi * (((m1 - m2) % k.p) + k.p)) % k.p;
		return m2 + h * k.q;
	}
	return modPow(m, k.d, k.n);
}

function emsaPkcs1(hash: Uint8Array, bits: Bits, emLen: number): Uint8Array {
	const t = new Uint8Array([...fromHex(DIGEST_INFO[bits]), ...hash]);
	if (emLen < t.length + 11) throw new JwtError('RSA 키가 너무 작습니다');
	const em = new Uint8Array(emLen);
	em[1] = 1;
	em.fill(0xff, 2, emLen - t.length - 1);
	em.set(t, emLen - t.length);
	return em;
}

function mgf1(seed: Uint8Array, len: number, H: (b: Uint8Array) => Uint8Array): Uint8Array {
	const out = new Uint8Array(len);
	let off = 0;
	for (let c = 0; off < len; c++) {
		const h = H(new Uint8Array([...seed, c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255, c & 255]));
		out.set(h.subarray(0, Math.min(h.length, len - off)), off);
		off += h.length;
	}
	return out;
}

function pssEncode(mHash: Uint8Array, emBits: number, H: (b: Uint8Array) => Uint8Array, salt: Uint8Array): Uint8Array {
	const hLen = mHash.length;
	const emLen = Math.ceil(emBits / 8);
	if (emLen < hLen + salt.length + 2) throw new JwtError('RSA 키가 너무 작습니다');
	const h = H(new Uint8Array([...new Uint8Array(8), ...mHash, ...salt]));
	const db = new Uint8Array(emLen - hLen - 1);
	db[emLen - salt.length - hLen - 2] = 1;
	db.set(salt, emLen - salt.length - hLen - 1);
	const mask = mgf1(h, db.length, H);
	for (let i = 0; i < db.length; i++) db[i] ^= mask[i];
	db[0] &= 0xff >> (8 * emLen - emBits);
	return new Uint8Array([...db, ...h, 0xbc]);
}

function pssVerify(mHash: Uint8Array, em: Uint8Array, emBits: number, H: (b: Uint8Array) => Uint8Array): boolean {
	const hLen = mHash.length;
	const emLen = Math.ceil(emBits / 8);
	if (em.length !== emLen || em[emLen - 1] !== 0xbc) return false;
	const db = em.slice(0, emLen - hLen - 1);
	const h = em.subarray(emLen - hLen - 1, emLen - 1);
	if (db[0] & ~(0xff >> (8 * emLen - emBits)) & 0xff) return false;
	const mask = mgf1(h, db.length, H);
	for (let i = 0; i < db.length; i++) db[i] ^= mask[i];
	db[0] &= 0xff >> (8 * emLen - emBits);
	// JWS는 salt 길이 = 해시 길이로 정해져 있다
	const sLen = hLen;
	const ps = db.subarray(0, emLen - hLen - sLen - 2);
	if (ps.some((x) => x !== 0) || db[emLen - hLen - sLen - 2] !== 1) return false;
	const salt = db.subarray(db.length - sLen);
	return eq(H(new Uint8Array([...new Uint8Array(8), ...mHash, ...salt])), h);
}

const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

// ── 서명 · 검증 ──

export function sign(alg: Alg, key: Key, input: Uint8Array): Uint8Array {
	const bits = bitsOf(alg);
	if (alg.startsWith('HS')) {
		if (key.kty !== 'oct') throw new JwtError(`${alg}는 시크릿(대칭 키)이 필요합니다`);
		return hmac(HASH[bits], key.k, input);
	}
	if (alg.startsWith('RS') || alg.startsWith('PS')) {
		if (key.kty !== 'RSA') throw new JwtError(`${alg}는 RSA 키가 필요합니다`);
		const k = byteLen(key.n);
		const H = HASH[bits];
		const em = alg.startsWith('RS')
			? emsaPkcs1(H(input), bits, k)
			: pssEncode(H(input), key.n.toString(2).length - 1, H, crypto.getRandomValues(new Uint8Array(H.outputLen)));
		return toBytes(rsaPrivate(key, toBig(em)), k);
	}
	if (alg.startsWith('ES')) {
		const crv = ({ '256': 'P-256', '384': 'P-384', '512': 'P-521' } as const)[bits];
		if (key.kty !== 'EC' || key.crv !== crv) throw new JwtError(`${alg}는 ${crv} 키가 필요합니다`);
		if (!key.d) throw new JwtError('EC 개인 키가 필요합니다');
		return CURVES[crv].sign(input, key.d, { lowS: false });
	}
	if (alg === 'EdDSA') {
		if (key.kty !== 'OKP') throw new JwtError('EdDSA는 Ed25519·Ed448 키가 필요합니다');
		if (!key.d) throw new JwtError('Ed25519·Ed448 개인 키가 필요합니다');
		return (key.crv === 'Ed25519' ? ed25519 : ed448).sign(input, key.d);
	}
	throw new JwtError(`지원하지 않는 알고리즘: ${alg}`);
}

export function verify(alg: string, key: Key, input: Uint8Array, sig: Uint8Array): boolean {
	const bits = bitsOf(alg);
	if (/^HS(256|384|512)$/.test(alg)) {
		if (key.kty !== 'oct') throw new JwtError(`${alg}는 시크릿으로 검증합니다`);
		return eq(hmac(HASH[bits], key.k, input), sig);
	}
	if (/^(RS|PS)(256|384|512)$/.test(alg)) {
		if (key.kty !== 'RSA') throw new JwtError(`${alg}는 RSA 공개 키로 검증합니다`);
		const k = byteLen(key.n);
		if (sig.length !== k) return false;
		const s = toBig(sig);
		if (s >= key.n) return false;
		const em = toBytes(modPow(s, key.e, key.n), k);
		const H = HASH[bits];
		if (alg.startsWith('RS')) return eq(em, emsaPkcs1(H(input), bits, k));
		const emBits = key.n.toString(2).length - 1;
		return pssVerify(H(input), Math.ceil(emBits / 8) < k ? em.subarray(1) : em, emBits, H);
	}
	if (/^ES(256|384|512)$/.test(alg)) {
		const crv = ({ '256': 'P-256', '384': 'P-384', '512': 'P-521' } as const)[bits];
		if (key.kty !== 'EC' || key.crv !== crv) throw new JwtError(`${alg}는 ${crv} 공개 키로 검증합니다`);
		// JWS는 r||s 고정 길이. DER로 잘못 만든 토큰을 흔히 보므로 따로 알린다
		if (sig.length !== CRV_LEN[crv] * 2) {
			if (sig[0] === 0x30) throw new JwtError(`서명이 DER 형식입니다 — JWS ${alg}는 r||s ${CRV_LEN[crv] * 2}바이트여야 합니다 (Java Signature 결과를 그대로 넣은 경우)`);
			return false;
		}
		return CURVES[crv].verify(sig, input, key.pub, { lowS: false });
	}
	if (alg === 'EdDSA' || alg === 'Ed25519' || alg === 'Ed448') {
		if (key.kty !== 'OKP') throw new JwtError('EdDSA는 Ed25519·Ed448 공개 키로 검증합니다');
		return (key.crv === 'Ed25519' ? ed25519 : ed448).verify(sig, input, key.pub);
	}
	if (alg === 'none') throw new JwtError('alg가 none인 토큰은 서명이 없습니다 — 받아들이면 안 됩니다');
	throw new JwtError(`지원하지 않는 알고리즘: ${alg}`);
}

// ── 토큰 ──

export function encode(header: Record<string, unknown>, payload: Record<string, unknown> | string, key: Key): string {
	const alg = String(header.alg) as Alg;
	if (!ALGS.includes(alg)) throw new JwtError(`지원하지 않는 alg: ${String(header.alg)}`);
	const h = b64url(utf8(JSON.stringify(header)));
	const p = b64url(utf8(typeof payload === 'string' ? payload : JSON.stringify(payload)));
	const input = `${h}.${p}`;
	return `${input}.${b64url(sign(alg, key, utf8(input)))}`;
}

export function verifyToken(token: string, key: Key): boolean {
	const parts = token.trim().split('.');
	if (parts.length !== 3) throw new JwtError('JWT는 점(.)으로 구분된 3개 부분이어야 합니다');
	const header = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
	return verify(String(header.alg), key, utf8(`${parts[0]}.${parts[1]}`), unb64url(parts[2]));
}

/** HS 시크릿: 그대로(UTF-8) 또는 Base64로 디코딩 */
export function secretKey(secret: string, encoding: 'utf8' | 'base64' | 'hex'): Key {
	if (encoding === 'utf8') return { kty: 'oct', k: utf8(secret) };
	if (encoding === 'hex') {
		const h = secret.replace(/\s+/g, '');
		if (!/^([0-9a-fA-F]{2})*$/.test(h)) throw new JwtError('16진수 시크릿이 아닙니다');
		return { kty: 'oct', k: fromHex(h || '') };
	}
	return { kty: 'oct', k: unb64url(secret.trim().replace(/=+$/, '')) };
}

/** RFC 7518: HS 키는 해시 길이 이상이어야 한다 (jjwt·Nimbus는 짧으면 거부) */
export function weakSecret(alg: string, k: Key): string | null {
	if (k.kty !== 'oct' || !/^HS/.test(alg)) return null;
	const need = Number(alg.slice(2)) / 8;
	return k.k.length < need ? `시크릿이 ${k.k.length}바이트입니다. ${alg}는 ${need}바이트(${need * 8}비트) 이상이어야 하며, jjwt·Spring Security(Nimbus)는 짧은 키를 거부합니다` : null;
}

