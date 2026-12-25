// JWT 서명·검증 (HS·RS·PS·ES·EdDSA). WebCrypto는 https에서만 되므로 @noble과 BigInt로 직접 계산한다.
import { openSshHeader } from './openssh-header.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { p256, p384, p521 } from '@noble/curves/nist.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { ed448 } from '@noble/curves/ed448.js';
import * as A from './asn1.js';
import { sequence, tlv, oid as derOid, bitString } from './der.js';
import * as R from './rsa.js';
import { NEED_KEY_PW } from './key-messages.js';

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

const toBig = R.os2ip;
function toBytes(n: bigint, len: number): Uint8Array {
	const b = R.i2osp(n, len);
	if (!b) throw new JwtError('수가 너무 큽니다');
	return b;
}
const byteLen = R.byteLen;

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
	const ssh = /^(ssh-ed25519|ecdsa-sha2-nistp(?:256|384|521)|ssh-rsa)\s+([A-Za-z0-9+/]+={0,2})(?:\s+(.*))?$/.exec(t);
	if (ssh) return { key: fromJwk(openSshPublicJwk(ssh[1], ssh[2])), source: `OpenSSH 공개 키${ssh[3] ? ` (${ssh[3].trim()})` : ''}` };
	if (PPK_HEAD.test(t)) throw new JwtError('PuTTY .ppk 개인 키는 서명 탭에서 바로 쓸 수 있습니다. 검증에는 공개 키(puttygen -L 이 내는 .pub 한 줄)를 넣으세요');
	const blocks = pemBlocks(t);
	if (!blocks.length) throw new JwtError('PEM(-----BEGIN …-----)이나 JWK(JSON), OpenSSH 공개 키(ssh-ed25519 AAAA…)가 아닙니다. HS 알고리즘이면 시크릿 칸에 넣으세요');
	if (blocks.some((b) => b.label === 'OPENSSH PRIVATE KEY'))
		throw new JwtError('OpenSSH 개인 키(id_ed25519·id_ecdsa·id_rsa)는 서명 탭에서 바로 쓸 수 있습니다. 검증에는 공개 키(.pub 한 줄, 또는 서명 탭이 함께 보여 주는 PEM·JWKS)를 넣으세요');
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
	if (!key) throw new JwtError(label === 'ENCRYPTED PRIVATE KEY' ? NEED_KEY_PW : `지원하지 않는 PEM 종류: ${label}`);
	return { key, source: label };
}

/** 암호 걸린 개인 키: /ssh 와 같이 쓰는 pkcs8-decrypt.ts 에. 오류는 JwtError 로 바꿔 준다 */
export { isEncryptedPem } from './pkcs8-decrypt.js';
export async function decryptPrivatePem(text: string, password: string): Promise<string> {
	const { decryptPrivatePem: dec } = await import('./pkcs8-decrypt.js');
	try {
		return await dec(text, password);
	} catch (e) {
		throw new JwtError((e as Error).message);
	}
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

// ── RSA (rsa.ts) ──

const HASH_NAME = { '256': 'SHA-256', '384': 'SHA-384', '512': 'SHA-512' } as const;
const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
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
		if (key.d === undefined) throw new JwtError('RSA 개인 키가 필요합니다');
		const H = HASH[bits];
		try {
			// JWS PS 는 솔트 길이 = 해시 길이, MGF1 도 같은 해시 (RFC 7518 3.5)
			return alg.startsWith('RS') ? R.pkcs1Sign(key, HASH_NAME[bits], H(input)) : R.pssSign(key, H, H(input), crypto.getRandomValues(new Uint8Array(H.outputLen)));
		} catch (e) {
			throw new JwtError((e as Error).message);
		}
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
		const H = HASH[bits];
		// JWS 서명은 모듈러스 바이트 수와 정확히 같은 길이 (RFC 7518 3.3)
		return alg.startsWith('RS') ? R.pkcs1Verify(key.n, key.e, HASH_NAME[bits], H(input), sig, true) : R.pssVerify(key.n, key.e, H, H(input), sig, H(input).length, H, true);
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


// ── 헤더 점검: 토큰이 스스로 키를 가리키는 헤더 (RFC 7515 §4.1.2~6, jwk·x5c·jku·x5u·kid) ──

export type HeaderFinding = { level: 'error' | 'warning' | 'info'; title: string; detail: string };

const derPem = (b64: string) => `-----BEGIN CERTIFICATE-----\n${b64.replace(/\s/g, '').match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END CERTIFICATE-----`;

/**
 * 헤더가 담은·가리키는 키를 짚는다. 서명 검증에 쓸 키는 서버가 미리 정해 둔 것이어야 하는데,
 * 토큰이 직접 넣은 jwk·x5c 로 맞춰 보면 위조 토큰도 통과한다 (CVE-2018-0114 node-jose, 2018 년 여러 라이브러리).
 * 그래서 넣은 키로 서명이 맞는지까지 확인해 "스스로 보증한 토큰" 임을 알린다. jku·x5u 는 주소만 알린다 (이 화면은 받으러 가지 않는다)
 */
// RFC 7515·7516·7519 와 IANA 에 등록된 JOSE 헤더 이름: crit 에 넣을 수 없다
const REGISTERED_HEADERS = new Set(['alg', 'jku', 'jwk', 'kid', 'x5u', 'x5c', 'x5t', 'x5t#S256', 'typ', 'cty', 'crit', 'enc', 'zip', 'epk', 'apu', 'apv', 'iv', 'tag', 'p2s', 'p2c']);

/**
 * 서명 탭에 넘겨받은 키에 맞는 알고리즘 (모르면 null). 기본값 HS256 그대로면 키 글자 전체를 HMAC 비밀로 써서 서명해 버린다.
 * OpenSSH 개인키는 암호가 걸려도 공개 부분(키 종류)은 평문이라 머리말만 읽는다. 암호 걸린 PKCS#8 은 풀기 전엔 모른다
 */
export function signAlgFor(text: string): Alg | null {
	const oh = openSshHeader(text);
	if (oh) return SSH_ALG[(oh.keyType ?? '') as keyof typeof SSH_ALG] ?? null;
	const ppk = PPK_HEAD.exec(text);
	if (ppk) return SSH_ALG[ppk[2] as keyof typeof SSH_ALG] ?? null;
	if (/-----BEGIN OPENSSH PRIVATE KEY-----/.test(text)) return null;
	if (/-----BEGIN ENCRYPTED PRIVATE KEY-----/.test(text)) return null;
	try {
		const k = parseKey(text).key;
		return k.kty === 'oct' ? null : algsFor(k)[0];
	} catch {
		return null;
	}
}

/** OpenSSH 공개 키 한 줄(id_*.pub)의 blob → 공개 JWK. 줄 앞의 종류와 blob 안의 종류가 같아야 한다 */
export function openSshPublicJwk(type: string, b64: string): Record<string, string> {
	let blob: Uint8Array;
	try {
		blob = unb64url(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
	} catch {
		throw new JwtError('OpenSSH 공개 키의 base64 가 깨졌습니다');
	}
	let o = 0;
	const next = () => {
		if (o + 4 > blob.length) throw new JwtError('OpenSSH 공개 키가 중간에 끊겼습니다');
		const n = ((blob[o] << 24) | (blob[o + 1] << 16) | (blob[o + 2] << 8) | blob[o + 3]) >>> 0;
		if (o + 4 + n > blob.length) throw new JwtError('OpenSSH 공개 키가 중간에 끊겼습니다');
		const v = blob.subarray(o + 4, o + 4 + n);
		o += 4 + n;
		return v;
	};
	const txt = (b: Uint8Array) => new TextDecoder().decode(b);
	const uint = (b: Uint8Array) => {
		let i = 0;
		while (i < b.length - 1 && b[i] === 0) i++;
		return b64url(b.subarray(i));
	};
	const inner = txt(next());
	if (inner !== type) throw new JwtError(`줄 앞의 종류(${type})와 키 안의 종류(${inner})가 다릅니다`);
	if (type === 'ssh-ed25519') {
		const x = next();
		if (x.length !== 32) throw new JwtError('Ed25519 공개 키 길이가 맞지 않습니다');
		return { kty: 'OKP', crv: 'Ed25519', x: b64url(x) };
	}
	if (type === 'ssh-rsa') {
		const e = next();
		return { kty: 'RSA', n: uint(next()), e: uint(e) };
	}
	const curve = txt(next());
	const size = { nistp256: 32, nistp384: 48, nistp521: 66 }[curve];
	if (!size || type !== `ecdsa-sha2-${curve}`) throw new JwtError(`곡선 이름이 맞지 않습니다: ${curve}`);
	const q = next();
	if (q.length !== 1 + 2 * size || q[0] !== 4) throw new JwtError('공개 점이 압축되지 않은 형식(04‖x‖y)이 아닙니다');
	return { kty: 'EC', crv: { nistp256: 'P-256', nistp384: 'P-384', nistp521: 'P-521' }[curve]!, x: b64url(q.subarray(1, 1 + size)), y: b64url(q.subarray(1 + size)) };
}

/** OpenSSH 개인키(openssh-key-v1)에 암호가 걸렸는지: 머리말의 암호 이름만 읽는다 (푸는 모듈을 불러오지 않고). 읽지 못하면 null */
const PPK_HEAD = /^PuTTY-User-Key-File-([23]):\s*(\S+)/m;
const SSH_ALG = { 'ssh-ed25519': 'EdDSA', 'ssh-rsa': 'RS256', 'ecdsa-sha2-nistp256': 'ES256', 'ecdsa-sha2-nistp384': 'ES384', 'ecdsa-sha2-nistp521': 'ES512' } as const;

/** PuTTY .ppk(v2·v3)에 암호가 걸렸는지: Encryption 줄만 읽는다 (푸는 모듈을 불러오지 않고). .ppk 가 아니면 null */
export function ppkEncrypted(text: string): boolean | null {
	if (!PPK_HEAD.test(text)) return null;
	const e = /^Encryption:\s*(\S+)/m.exec(text);
	return e ? e[1] !== 'none' : null;
}

export function openSshEncrypted(text: string): boolean | null {
	const h = openSshHeader(text);
	return h ? h.cipher !== 'none' : null;
}

export function headerFindings(token: string, verifyKeyText = ''): HeaderFinding[] {
	const out: HeaderFinding[] = [];
	const parts = token.trim().replace(/^Bearer\s+/i, '').split('.');
	let h: Record<string, unknown>;
	try {
		h = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
	} catch {
		return out;
	}
	const alg = String(h.alg ?? '');
	const selfCheck = (keyText: string, what: string, cve: string) => {
		try {
			const k = parseKey(keyText).key;
			let ok = false;
			try {
				ok = verifyToken(parts.join('.'), k);
			} catch {
				/* 알고리즘이 맞지 않음 */
			}
			out.push(
				ok
					? { level: 'error', title: `헤더 키(${what})로 서명이 맞음: 토큰이 스스로 보증함`, detail: `이 토큰은 자기가 넣은 키로 서명했습니다. 누구나 키를 새로 만들어 이렇게 할 수 있으므로, 서버가 헤더의 키를 믿고 검증하면 위조 토큰을 받아들입니다 (${cve}). 서버는 미리 정해 둔 키(JWKS 주소·공개 키)로만 검증하세요.` }
					: { level: 'warning', title: `헤더에 키(${what})가 있음 (그 키로는 서명이 맞지 않음)`, detail: `서버가 헤더의 키를 검증에 쓰지 않는지 확인하세요 (${cve}). 이 값은 아무나 넣을 수 있습니다.` }
			);
			return k;
		} catch (e) {
			out.push({ level: 'warning', title: `헤더 키(${what})를 읽지 못함`, detail: (e as Error).message });
		}
	};
	if (h.jwk && typeof h.jwk === 'object') selfCheck(JSON.stringify(h.jwk), 'jwk', 'CVE-2018-0114 같은 "jwk 헤더 주입"');
	if (Array.isArray(h.x5c) && typeof h.x5c[0] === 'string') {
		selfCheck(derPem(h.x5c[0]), 'x5c 첫 인증서', '인증서 사슬을 신뢰 루트까지 검증하지 않으면 자체 서명 인증서로 위조 가능');
		out.push({ level: 'info', title: `x5c 인증서 ${h.x5c.length}개`, detail: '사슬·만료·발급자는 X.509 디코더(/x509)에서 확인하세요. 서버는 이 사슬이 믿는 CA 로 이어지는지 확인해야 합니다.' });
	}
	for (const k of ['jku', 'x5u'] as const)
		if (typeof h[k] === 'string')
			out.push({ level: 'warning', title: `헤더 ${k}: ${h[k] as string}`, detail: `서버가 이 주소에서 키를 받아 검증하면, 공격자가 자기 서버 주소를 넣어 위조할 수 있습니다. 허용한 주소 목록과 정확히 같을 때만 쓰게 하세요.` });
	if (typeof h.kid === 'string' && /\.\.|[/\\'";\0]|\s(or|union|select)\s/i.test(h.kid))
		out.push({ level: 'warning', title: `kid 에 경로·SQL 로 보이는 글자: ${JSON.stringify(h.kid)}`, detail: 'kid 로 파일을 열거나 DB 를 찾는 서버라면 경로 조작(../../dev/null 로 빈 키)·SQL 주입이 됩니다. kid 는 정해 둔 목록에서만 찾으세요.' });
	if (alg === 'none' || /^none$/i.test(alg)) out.push({ level: 'error', title: `alg: ${alg}`, detail: '서명이 없는 토큰입니다. 대소문자를 바꾼 "None"·"NONE" 도 받아들이는 서버가 있었습니다 (CVE-2015-9235 등). 서버는 허용 알고리즘을 정해 두어야 합니다.' });
	// crit (RFC 7515 4.1.11): 받는 쪽이 모르는 확장이 있으면 토큰을 거절해야 한다. 빈 배열·등록된 헤더 이름·헤더에 없는 이름은 규칙 위반
	if ('crit' in h) {
		const crit = h.crit;
		const bad = !Array.isArray(crit) || !crit.length || crit.some((c) => typeof c !== 'string' || !c)
			? 'crit 은 비어 있지 않은 문자열 배열이어야 합니다'
			: (crit as string[]).filter((c) => REGISTERED_HEADERS.has(c)).map((c) => `${c} 는 등록된 헤더라 crit 에 넣을 수 없습니다`)[0] ??
				(crit as string[]).filter((c) => !(c in h)).map((c) => `crit 의 ${c} 가 헤더에 없습니다`)[0];
		if (bad) out.push({ level: 'error', title: `crit 이 규칙에 맞지 않음: ${JSON.stringify(crit)}`, detail: `${bad} (RFC 7515 4.1.11). 규칙을 따르는 서버는 이 토큰을 거절합니다.` });
		else out.push({ level: 'warning', title: `crit: ${(crit as string[]).join(', ')}`, detail: '받는 쪽이 이 확장을 모르면 토큰을 거절해야 합니다 (RFC 7515 4.1.11). crit 을 무시하고 서명만 보는 라이브러리라면 확장의 뜻이 빠진 채로 받아들입니다.' });
	}
	// b64: false (RFC 7797): 내용을 base64url 로 바꾸지 않고 "헤더.내용" 그대로를 서명한다. 가운데에 내용이 있으면 verifyToken 이 그대로 검증하고,
	// 떼어 낸(detached) 토큰은 내용이 없어 검증할 수 없다
	if (h.b64 === false)
		out.push({ level: 'info', title: 'b64: false (서명 입력에 내용을 그대로 씀)', detail: `RFC 7797 의 인코딩하지 않은 내용입니다. ${parts[1] ? '가운데의 내용 그대로를 서명 입력으로 검증합니다' : '내용을 떼어 낸 토큰이라 내용 없이는 서명을 검증할 수 없습니다'}${Array.isArray(h.crit) && h.crit.includes('b64') ? '' : '. 또 b64 를 crit 에 넣어야 하는데 빠져 있습니다'}.` });
	// RS→HS 알고리즘 혼동: HS 토큰을 공개 키 글자를 비밀로 검증하려 함
	if (/^HS/.test(alg) && /-----BEGIN (RSA )?PUBLIC KEY-----|-----BEGIN CERTIFICATE-----|"kty"\s*:\s*"(RSA|EC|OKP)"|^\s*(ssh-ed25519|ecdsa-sha2-nistp\d+|ssh-rsa) AAAA/.test(verifyKeyText))
		out.push({ level: 'error', title: 'HS 토큰을 공개 키로 검증하려 함 (알고리즘 혼동)', detail: '공개 키 글자를 HMAC 비밀로 쓰면, 공개 키를 아는 누구나 토큰을 만들 수 있습니다 (CVE-2016-10555 등). 서버가 토큰의 alg 를 따르지 말고, 키마다 알고리즘을 정해 두게 하세요.' });
	return out;
}
