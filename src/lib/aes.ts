/**
 * 대칭키 암호화 (AES-GCM/CBC/CTR/ECB, ChaCha20-Poly1305) + OpenSSL `enc` 호환 포맷.
 * WebCrypto(crypto.subtle)는 http에서 막히므로 @noble/ciphers(순수 JS)를 쓴다.
 */
import { gcm, cbc, ctr, ecb } from '@noble/ciphers/aes.js';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { md5 } from '@noble/hashes/legacy.js';

export type Mode = 'gcm' | 'cbc' | 'ctr' | 'ecb' | 'chacha20-poly1305';

export const MODES: {
	id: Mode;
	label: string;
	ivLen: number; // 0이면 IV 없음
	aead: boolean;
	padding: boolean; // PKCS#7 패딩을 쓰는 블록 모드인지
	keyLens: number[];
	java: (padding: boolean) => string;
	note: string;
}[] = [
	{ id: 'gcm', label: 'AES-GCM', ivLen: 12, aead: true, padding: false, keyLens: [16, 24, 32], java: () => 'AES/GCM/NoPadding', note: '인증 암호화(AEAD) — 변조를 감지합니다. 같은 키로 nonce를 재사용하면 안 됩니다.' },
	{ id: 'cbc', label: 'AES-CBC', ivLen: 16, aead: false, padding: true, keyLens: [16, 24, 32], java: (p) => `AES/CBC/${p ? 'PKCS5Padding' : 'NoPadding'}`, note: '무결성 보호가 없습니다. 필요하면 HMAC을 따로 붙이세요 (Encrypt-then-MAC).' },
	{ id: 'ctr', label: 'AES-CTR', ivLen: 16, aead: false, padding: false, keyLens: [16, 24, 32], java: () => 'AES/CTR/NoPadding', note: '스트림 모드 — 길이가 그대로 유지됩니다. 무결성 보호 없음, nonce 재사용 금지.' },
	{ id: 'ecb', label: 'AES-ECB', ivLen: 0, aead: false, padding: true, keyLens: [16, 24, 32], java: (p) => `AES/ECB/${p ? 'PKCS5Padding' : 'NoPadding'}`, note: '⚠ 같은 평문 블록이 같은 암호문이 되어 패턴이 드러납니다. 레거시 호환용으로만 쓰세요. (Java "AES"의 기본값이 ECB입니다)' },
	{ id: 'chacha20-poly1305', label: 'ChaCha20-Poly1305', ivLen: 12, aead: true, padding: false, keyLens: [32], java: () => 'ChaCha20-Poly1305', note: 'RFC 8439 AEAD. AES 하드웨어 가속이 없는 환경에서 빠르고, TLS 1.3·WireGuard에서 씁니다.' }
];

export const TAG_LEN = 16;

export function modeInfo(mode: Mode) {
	return MODES.find((m) => m.id === mode)!;
}

function checkParams(mode: Mode, key: Uint8Array, iv: Uint8Array) {
	const m = modeInfo(mode);
	if (!m.keyLens.includes(key.length))
		throw new Error(`키 길이가 ${key.length}바이트입니다. ${m.label}은(는) ${m.keyLens.map((n) => `${n}바이트(${n * 8}bit)`).join(' / ')}가 필요합니다`);
	if (m.ivLen && iv.length !== m.ivLen && !(mode === 'gcm' && iv.length >= 8))
		throw new Error(`IV/nonce 길이가 ${iv.length}바이트입니다. ${m.label}은(는) ${m.ivLen}바이트가 필요합니다`);
}

function cipher(mode: Mode, key: Uint8Array, iv: Uint8Array, aad: Uint8Array | undefined, padding: boolean) {
	checkParams(mode, key, iv);
	const opts = { disablePadding: !padding };
	switch (mode) {
		case 'gcm':
			return gcm(key, iv, aad?.length ? aad : undefined);
		case 'chacha20-poly1305':
			return chacha20poly1305(key, iv, aad?.length ? aad : undefined);
		case 'cbc':
			return cbc(key, iv, opts);
		case 'ctr':
			return ctr(key, iv);
		case 'ecb':
			return ecb(key, opts);
	}
}

/** AEAD 모드는 결과 끝에 16바이트 태그가 붙는다 (Java Cipher와 동일) */
export function encrypt(mode: Mode, key: Uint8Array, iv: Uint8Array, plaintext: Uint8Array, aad?: Uint8Array, padding = true): Uint8Array {
	if (!padding && modeInfo(mode).padding && plaintext.length % 16)
		throw new Error(`패딩 없이 쓰려면 평문 길이가 16바이트의 배수여야 합니다 (현재 ${plaintext.length}바이트)`);
	return cipher(mode, key, iv, aad, padding).encrypt(plaintext);
}

export function decrypt(mode: Mode, key: Uint8Array, iv: Uint8Array, ciphertext: Uint8Array, aad?: Uint8Array, padding = true): Uint8Array {
	const m = modeInfo(mode);
	if (m.aead && ciphertext.length < TAG_LEN) throw new Error('암호문이 인증 태그(16바이트)보다 짧습니다');
	if (m.padding && ciphertext.length % 16) throw new Error(`암호문 길이(${ciphertext.length})가 16바이트의 배수가 아닙니다`);
	try {
		return cipher(mode, key, iv, aad, padding).decrypt(ciphertext);
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		if (m.aead) throw new Error('인증 실패 — 키, nonce, AAD가 다르거나 암호문이 변조되었습니다');
		if (m.padding && padding) throw new Error('패딩이 올바르지 않습니다 — 키나 IV가 틀렸을 가능성이 큽니다');
		throw new Error(msg);
	}
}

// ── OpenSSL enc 호환 ──────────────────────────────

export type OsslMode = 'cbc' | 'ctr' | 'ecb';
export type Kdf = 'pbkdf2-sha256' | 'pbkdf2-sha512' | 'evp-md5' | 'evp-sha256';
export const KDFS: { id: Kdf; label: string; note: string }[] = [
	{ id: 'pbkdf2-sha256', label: 'PBKDF2-SHA256', note: 'openssl enc -pbkdf2 (권장, OpenSSL 1.1.1+)' },
	{ id: 'pbkdf2-sha512', label: 'PBKDF2-SHA512', note: 'openssl enc -pbkdf2 -md sha512' },
	{ id: 'evp-md5', label: 'EVP_BytesToKey · MD5', note: '⚠ 레거시. CryptoJS AES.encrypt(msg, "password")와 OpenSSL 1.0 기본값' },
	{ id: 'evp-sha256', label: 'EVP_BytesToKey · SHA-256', note: '⚠ 레거시. OpenSSL 1.1+에서 -pbkdf2 없이 쓴 경우' }
];
export const OPENSSL_DEFAULT_ITER = 10000;
const MAGIC = new TextEncoder().encode('Salted__');

/** OpenSSL EVP_BytesToKey (count=1): D_i = H(D_{i-1} || pw || salt) */
export function evpBytesToKey(password: Uint8Array, salt: Uint8Array, len: number, hash: typeof md5) {
	const out = new Uint8Array(len);
	let prev = new Uint8Array();
	let off = 0;
	while (off < len) {
		const buf = new Uint8Array(prev.length + password.length + salt.length);
		buf.set(prev);
		buf.set(password, prev.length);
		buf.set(salt, prev.length + password.length);
		prev = hash(buf);
		out.set(prev.subarray(0, Math.min(prev.length, len - off)), off);
		off += prev.length;
	}
	return out;
}

export function deriveKeyIv(password: Uint8Array, salt: Uint8Array, keyLen: number, ivLen: number, kdf: Kdf, iter: number) {
	const n = keyLen + ivLen;
	let km: Uint8Array;
	if (kdf === 'evp-md5') km = evpBytesToKey(password, salt, n, md5);
	else if (kdf === 'evp-sha256') km = evpBytesToKey(password, salt, n, sha256);
	else {
		if (!(iter >= 1)) throw new Error('반복 횟수는 1 이상이어야 합니다');
		km = pbkdf2(kdf === 'pbkdf2-sha512' ? sha512 : sha256, password, salt, { c: iter, dkLen: n });
	}
	return { key: km.slice(0, keyLen), iv: km.slice(keyLen) };
}

export type OsslParams = { mode: OsslMode; keyBits: 128 | 192 | 256; kdf: Kdf; iter: number };

export function opensslEncrypt(p: OsslParams, password: string, plaintext: Uint8Array, salt?: Uint8Array) {
	const s = salt ?? crypto.getRandomValues(new Uint8Array(8));
	if (s.length !== 8) throw new Error('salt는 8바이트여야 합니다');
	const ivLen = p.mode === 'ecb' ? 0 : 16;
	const { key, iv } = deriveKeyIv(new TextEncoder().encode(password), s, p.keyBits / 8, ivLen, p.kdf, p.iter);
	const ct = encrypt(p.mode, key, iv, plaintext);
	const out = new Uint8Array(16 + ct.length);
	out.set(MAGIC);
	out.set(s, 8);
	out.set(ct, 16);
	return { data: out, key, iv, salt: s };
}

export function opensslDecrypt(p: OsslParams, password: string, data: Uint8Array) {
	if (data.length < 16 || !MAGIC.every((b, i) => data[i] === b)) throw new Error('"Salted__" 헤더가 없습니다 — salt 가 들어 있지 않아 비밀번호만으로는 풀 수 없습니다. -nosalt 로 만들었거나, OpenSSL 3 에서 -S 로 salt 를 직접 주면 헤더 없이 씁니다 (그때는 openssl 이 -P 로 보여 주는 key·iv 를 키 직접 지정 탭에 넣으세요)');
	const salt = data.slice(8, 16);
	const ivLen = p.mode === 'ecb' ? 0 : 16;
	const { key, iv } = deriveKeyIv(new TextEncoder().encode(password), salt, p.keyBits / 8, ivLen, p.kdf, p.iter);
	try {
		return { plaintext: decrypt(p.mode, key, iv, data.subarray(16)), key, iv, salt };
	} catch (e) {
		if (p.mode === 'ctr') throw e;
		throw new Error('복호화 실패 — 비밀번호, 키 길이, 모드, KDF 설정 중 하나가 다릅니다');
	}
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function opensslCommand(p: OsslParams, decrypt: boolean, password: string) {
	const parts = ['openssl enc', `-aes-${p.keyBits}-${p.mode}`];
	if (decrypt) parts.push('-d');
	if (p.kdf.startsWith('pbkdf2')) {
		parts.push('-pbkdf2');
		if (p.iter !== OPENSSL_DEFAULT_ITER) parts.push(`-iter ${p.iter}`);
		if (p.kdf === 'pbkdf2-sha512') parts.push('-md sha512');
	} else parts.push(`-md ${p.kdf === 'evp-md5' ? 'md5' : 'sha256'}`);
	parts.push('-a -A', `-pass ${shq('pass:' + password)}`);
	return parts.join(' ');
}
