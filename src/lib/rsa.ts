// RSA 서명·검증 (RFC 8017): PKCS#1 v1.5 와 PSS. WebCrypto 는 https 에서만 되므로 BigInt 로 직접 계산한다.
// jwt.ts(JWS RS·PS 서명·검증)와 x509.ts(인증서·CSR 서명 검증)가 함께 쓴다. 해시는 @noble/hashes 를 받는다.
// 키를 지키는 용도(서버 서명)가 아니라 브라우저 안 도구용: 상수 시간·블라인딩은 하지 않는다.

export type HashFn = (b: Uint8Array) => Uint8Array;
export type HashName = 'MD5' | 'SHA-1' | 'SHA-224' | 'SHA-256' | 'SHA-384' | 'SHA-512';

/** EMSA-PKCS1-v1_5 의 DigestInfo 머리 (해시 OID 를 담은 DER) */
export const DIGEST_INFO: Record<HashName, string> = {
	MD5: '3020300c06082a864886f70d020505000410',
	'SHA-1': '3021300906052b0e03021a05000414',
	'SHA-224': '302d300d06096086480165030402040500041c',
	'SHA-256': '3031300d060960864801650304020105000420',
	'SHA-384': '3041300d060960864801650304020205000430',
	'SHA-512': '3051300d060960864801650304020305000440'
};

export type RsaPrivate = { n: bigint; e: bigint; d?: bigint; p?: bigint; q?: bigint; dp?: bigint; dq?: bigint; qi?: bigint };

const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

export const os2ip = (b: Uint8Array) => (b.length ? BigInt('0x' + hexOf(b)) : 0n);
/** 정수 → 길이 len 바이트 (넘치면 null) */
export function i2osp(x: bigint, len: number): Uint8Array | null {
	const h = x.toString(16).padStart(len * 2, '0');
	return h.length > len * 2 ? null : fromHex(h);
}
export const bitLen = (n: bigint) => n.toString(2).length;
export const byteLen = (n: bigint) => Math.ceil(bitLen(n) / 8);

export function modPow(b: bigint, e: bigint, m: bigint): bigint {
	let r = 1n;
	b %= m;
	while (e > 0n) {
		if (e & 1n) r = (r * b) % m;
		b = (b * b) % m;
		e >>= 1n;
	}
	return r;
}

/** RSASP1: 개인 키 연산 (p·q·dp·dq·qi 가 있으면 CRT) */
export function rsaPrivate(k: RsaPrivate, m: bigint): bigint {
	if (k.d === undefined) throw new Error('RSA 개인 키가 필요합니다');
	if (m >= k.n) throw new Error('메시지가 모듈러스보다 큽니다');
	if (k.p && k.q && k.dp && k.dq && k.qi) {
		const m1 = modPow(m, k.dp, k.p);
		const m2 = modPow(m, k.dq, k.q);
		const h = (k.qi * (((m1 - m2) % k.p) + k.p)) % k.p;
		return m2 + h * k.q;
	}
	return modPow(m, k.d, k.n);
}

/** EMSA-PKCS1-v1_5 인코딩 (emLen = 모듈러스 바이트 수) */
export function emsaPkcs1(hash: HashName, digest: Uint8Array, emLen: number): Uint8Array {
	const t = new Uint8Array([...fromHex(DIGEST_INFO[hash]), ...digest]);
	if (emLen < t.length + 11) throw new Error('RSA 키가 너무 작습니다');
	const em = new Uint8Array(emLen);
	em[1] = 1;
	em.fill(0xff, 2, emLen - t.length - 1);
	em.set(t, emLen - t.length);
	return em;
}

export function mgf1(seed: Uint8Array, len: number, H: HashFn): Uint8Array {
	const out = new Uint8Array(len);
	for (let c = 0, off = 0; off < len; c++) {
		const blk = H(new Uint8Array([...seed, c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255, c & 255]));
		out.set(blk.subarray(0, Math.min(blk.length, len - off)), off);
		off += blk.length;
	}
	return out;
}

/** EMSA-PSS 인코딩. emBits = 모듈러스 비트 수 - 1 */
export function pssEncode(mHash: Uint8Array, emBits: number, H: HashFn, salt: Uint8Array, MH: HashFn = H): Uint8Array {
	const hLen = mHash.length;
	const emLen = Math.ceil(emBits / 8);
	if (emLen < hLen + salt.length + 2) throw new Error('RSA 키가 너무 작습니다');
	const h = H(new Uint8Array([...new Uint8Array(8), ...mHash, ...salt]));
	const db = new Uint8Array(emLen - hLen - 1);
	db[emLen - salt.length - hLen - 2] = 1;
	db.set(salt, emLen - salt.length - hLen - 1);
	const mask = mgf1(h, db.length, MH);
	for (let i = 0; i < db.length; i++) db[i] ^= mask[i];
	db[0] &= 0xff >> (8 * emLen - emBits);
	return new Uint8Array([...db, ...h, 0xbc]);
}

/** EMSA-PSS 확인. em 은 emLen 바이트, sLen 은 정해진 솔트 길이 */
export function pssCheck(mHash: Uint8Array, em: Uint8Array, emBits: number, H: HashFn, sLen: number, MH: HashFn = H): boolean {
	const hLen = mHash.length;
	const emLen = Math.ceil(emBits / 8);
	if (em.length !== emLen || emLen < hLen + sLen + 2 || em[emLen - 1] !== 0xbc) return false;
	const masked = em.subarray(0, emLen - hLen - 1);
	const h = em.subarray(emLen - hLen - 1, emLen - 1);
	const zeroBits = 8 * emLen - emBits;
	if (masked[0] & ~(0xff >> zeroBits) & 0xff) return false;
	const mask = mgf1(h, masked.length, MH);
	const db = masked.map((x, i) => x ^ mask[i]);
	db[0] &= 0xff >> zeroBits;
	const psLen = emLen - hLen - sLen - 2;
	if (!db.subarray(0, psLen).every((x) => x === 0) || db[psLen] !== 1) return false;
	const salt = db.subarray(db.length - sLen);
	return eq(H(new Uint8Array([...new Uint8Array(8), ...mHash, ...salt])), h);
}

/** RSAVP1: 공개 키 연산. 서명값이 모듈러스 이상이면 null */
function publicOp(n: bigint, e: bigint, sig: Uint8Array): bigint | null {
	const s = os2ip(sig);
	return s >= n ? null : modPow(s, e, n);
}

/**
 * PKCS#1 v1.5 서명 검증. strictLength 면 서명이 모듈러스 바이트 수와 정확히 같아야 한다 (JWS).
 * 인증서는 앞의 0 바이트를 뺀 서명이 드물게 있어 기본은 길이를 따지지 않는다.
 */
export function pkcs1Verify(n: bigint, e: bigint, hash: HashName, digest: Uint8Array, sig: Uint8Array, strictLength = false): boolean {
	const k = byteLen(n);
	if (sig.length > k || (strictLength && sig.length !== k)) return false;
	const m = publicOp(n, e, sig);
	if (m === null) return false;
	const em = i2osp(m, k);
	try {
		return !!em && eq(em, emsaPkcs1(hash, digest, k));
	} catch {
		return false;
	}
}

/** PSS 서명 검증 (해시·MGF 해시·솔트 길이를 받음) */
export function pssVerify(n: bigint, e: bigint, H: HashFn, mHash: Uint8Array, sig: Uint8Array, sLen: number, MH: HashFn = H, strictLength = false): boolean {
	const k = byteLen(n);
	if (sig.length > k || (strictLength && sig.length !== k)) return false;
	const m = publicOp(n, e, sig);
	if (m === null) return false;
	const emBits = bitLen(n) - 1;
	const em = i2osp(m, Math.ceil(emBits / 8));
	return !!em && pssCheck(mHash, em, emBits, H, sLen, MH);
}

/** PKCS#1 v1.5 서명 */
export function pkcs1Sign(k: RsaPrivate, hash: HashName, digest: Uint8Array): Uint8Array {
	const len = byteLen(k.n);
	return i2osp(rsaPrivate(k, os2ip(emsaPkcs1(hash, digest, len))), len)!;
}

/** PSS 서명 (솔트는 호출하는 쪽이 만든다) */
export function pssSign(k: RsaPrivate, H: HashFn, mHash: Uint8Array, salt: Uint8Array, MH: HashFn = H): Uint8Array {
	const em = pssEncode(mHash, bitLen(k.n) - 1, H, salt, MH);
	return i2osp(rsaPrivate(k, os2ip(em)), byteLen(k.n))!;
}
