/**
 * WebCrypto로 만든 키를 PEM / OpenSSH / JWK 형식으로 내보내는 유틸.
 * OpenSSH 형식은 JWK 필드(n, e, d, p, q, qi / x, y, d)로부터 직접 조립한다.
 */
import { base64ToBytes, bytesToBase64, toUrlSafe } from './utils.js';

export type KeyAlg = 'RSA' | 'ECDSA' | 'Ed25519' | 'X25519';
export type Curve = 'P-256' | 'P-384' | 'P-521';

export type KeyOptions = {
	alg: KeyAlg;
	rsaBits?: 2048 | 3072 | 4096;
	curve?: Curve;
	comment?: string;
};

export type GeneratedKey = {
	pem: { public: string; private: string };
	jwk: { public: JsonWebKey; private: JsonWebKey };
	ssh: { public: string; private: string; fingerprint: string } | null;
	sshName: string;
};

// ── 바이트 유틸 ──────────────────────────────

const enc = new TextEncoder();

function concat(...parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

function u32(n: number): Uint8Array {
	const b = new Uint8Array(4);
	new DataView(b.buffer).setUint32(0, n);
	return b;
}

/** SSH wire format: uint32 길이 + 바이트 */
function sshString(data: Uint8Array | string): Uint8Array {
	const b = typeof data === 'string' ? enc.encode(data) : data;
	return concat(u32(b.length), b);
}

/** SSH mpint: 부호 있는 big-endian 정수 (앞의 0 제거, 최상위 비트가 1이면 0x00 추가) */
function sshMpint(bytes: Uint8Array): Uint8Array {
	let i = 0;
	while (i < bytes.length - 1 && bytes[i] === 0) i++;
	let b = bytes.subarray(i);
	if (b[0] & 0x80) b = concat(new Uint8Array([0]), b);
	return sshString(b);
}

function wrap(b64: string, width: number): string {
	return b64.match(new RegExp(`.{1,${width}}`, 'g'))!.join('\n');
}

function pem(label: string, der: ArrayBuffer | Uint8Array, width = 64): string {
	const b64 = bytesToBase64(der instanceof Uint8Array ? der : new Uint8Array(der));
	return `-----BEGIN ${label}-----\n${wrap(b64, width)}\n-----END ${label}-----\n`;
}

const b64u = (s: string | undefined) => base64ToBytes(s ?? '');

// ── OpenSSH ──────────────────────────────────

const SSH_CURVE: Record<string, string> = { 'P-256': 'nistp256', 'P-384': 'nistp384', 'P-521': 'nistp521' };

function sshKeyType(jwk: JsonWebKey): string {
	if (jwk.kty === 'RSA') return 'ssh-rsa';
	if (jwk.kty === 'EC') return `ecdsa-sha2-${SSH_CURVE[jwk.crv!]}`;
	return 'ssh-ed25519';
}

function sshPublicBlob(jwk: JsonWebKey): Uint8Array {
	const type = sshKeyType(jwk);
	if (jwk.kty === 'RSA') return concat(sshString(type), sshMpint(b64u(jwk.e)), sshMpint(b64u(jwk.n)));
	if (jwk.kty === 'EC') {
		const q = concat(new Uint8Array([4]), b64u(jwk.x), b64u(jwk.y));
		return concat(sshString(type), sshString(SSH_CURVE[jwk.crv!]), sshString(q));
	}
	return concat(sshString(type), sshString(b64u(jwk.x)));
}

function sshPrivateFields(jwk: JsonWebKey): Uint8Array {
	const type = sshKeyType(jwk);
	if (jwk.kty === 'RSA') {
		return concat(
			sshString(type),
			sshMpint(b64u(jwk.n)),
			sshMpint(b64u(jwk.e)),
			sshMpint(b64u(jwk.d)),
			sshMpint(b64u(jwk.qi)),
			sshMpint(b64u(jwk.p)),
			sshMpint(b64u(jwk.q))
		);
	}
	if (jwk.kty === 'EC') {
		const q = concat(new Uint8Array([4]), b64u(jwk.x), b64u(jwk.y));
		return concat(sshString(type), sshString(SSH_CURVE[jwk.crv!]), sshString(q), sshMpint(b64u(jwk.d)));
	}
	const pub = b64u(jwk.x);
	return concat(sshString(type), sshString(pub), sshString(concat(b64u(jwk.d), pub)));
}

/** 암호화되지 않은 openssh-key-v1 개인키 (check: 복호화 확인용 임의 4바이트, 시험에서만 고정) */
function sshPrivateKey(jwk: JsonWebKey, comment: string, check: Uint8Array = crypto.getRandomValues(new Uint8Array(4))): string {
	let priv = concat(check, check, sshPrivateFields(jwk), sshString(comment));
	const pad = (8 - (priv.length % 8)) % 8;
	priv = concat(priv, Uint8Array.from({ length: pad }, (_, i) => i + 1));
	const blob = concat(
		enc.encode('openssh-key-v1\0'),
		sshString('none'),
		sshString('none'),
		sshString(''),
		u32(1),
		sshString(sshPublicBlob(jwk)),
		sshString(priv)
	);
	return pem('OPENSSH PRIVATE KEY', blob, 70);
}

async function sshFingerprint(blob: Uint8Array): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', blob as BufferSource));
	return `SHA256:${bytesToBase64(digest).replace(/=+$/, '')}`;
}

// ── JWK ──────────────────────────────────────

/** 개인키 JWK(RSA·EC·Ed25519) → OpenSSH 공개키 한 줄·개인키(openssh-key-v1)·SHA256 지문 */
export async function opensshFromJwk(jwk: JsonWebKey, comment = '', check?: Uint8Array) {
	const blob = sshPublicBlob(jwk);
	return {
		public: `${sshKeyType(jwk)} ${bytesToBase64(blob)}${comment ? ' ' + comment : ''}\n`,
		private: sshPrivateKey(jwk, comment, check),
		fingerprint: await sshFingerprint(blob)
	};
}

/** RFC 7638 JWK Thumbprint (kid로 사용) */
export async function jwkThumbprint(jwk: JsonWebKey): Promise<string> {
	const required: Record<string, string[]> = { RSA: ['e', 'kty', 'n'], EC: ['crv', 'kty', 'x', 'y'], OKP: ['crv', 'kty', 'x'] };
	const obj = Object.fromEntries(required[jwk.kty!].map((k) => [k, (jwk as Record<string, unknown>)[k]]));
	const digest = await crypto.subtle.digest('SHA-256', enc.encode(JSON.stringify(obj)));
	return toUrlSafe(bytesToBase64(new Uint8Array(digest)));
}

function cleanJwk(jwk: JsonWebKey, kid: string, isPrivate: boolean): JsonWebKey {
	const { key_ops: _ops, ext: _ext, ...rest } = jwk;
	const out: JsonWebKey & { kid?: string; use?: string } = { kid, ...rest };
	if (!isPrivate) {
		for (const k of ['d', 'p', 'q', 'dp', 'dq', 'qi'] as const) delete out[k];
	}
	return out;
}

// ── 생성 ─────────────────────────────────────

export function isSupported(): boolean {
	return typeof crypto !== 'undefined' && !!crypto.subtle;
}

export async function generateKey(opts: KeyOptions): Promise<GeneratedKey> {
	let params: RsaHashedKeyGenParams | EcKeyGenParams | Algorithm;
	let usages: KeyUsage[] = ['sign', 'verify'];
	switch (opts.alg) {
		case 'RSA':
			params = {
				name: 'RSASSA-PKCS1-v1_5',
				modulusLength: opts.rsaBits ?? 3072,
				publicExponent: new Uint8Array([1, 0, 1]),
				hash: 'SHA-256'
			};
			break;
		case 'ECDSA':
			params = { name: 'ECDSA', namedCurve: opts.curve ?? 'P-256' };
			break;
		case 'Ed25519':
			params = { name: 'Ed25519' };
			break;
		case 'X25519':
			params = { name: 'X25519' };
			usages = ['deriveBits'];
			break;
	}

	const pair = (await crypto.subtle.generateKey(params, true, usages)) as CryptoKeyPair;
	const [spki, pkcs8, pubJwk, privJwk] = await Promise.all([
		crypto.subtle.exportKey('spki', pair.publicKey),
		crypto.subtle.exportKey('pkcs8', pair.privateKey),
		crypto.subtle.exportKey('jwk', pair.publicKey),
		crypto.subtle.exportKey('jwk', pair.privateKey)
	]);

	const kid = await jwkThumbprint(pubJwk);
	const comment = opts.comment ?? '';

	const ssh: GeneratedKey['ssh'] = opts.alg === 'X25519' ? null : await opensshFromJwk(privJwk, comment);

	return {
		pem: { public: pem('PUBLIC KEY', spki), private: pem('PRIVATE KEY', pkcs8) },
		jwk: { public: cleanJwk(pubJwk, kid, false), private: cleanJwk(privJwk, kid, true) },
		ssh,
		sshName: { RSA: 'id_rsa', ECDSA: 'id_ecdsa', Ed25519: 'id_ed25519', X25519: 'x25519' }[opts.alg]
	};
}
