/**
 * Jasypt (StandardPBEStringEncryptor) 호환 암호화·복호화.
 *
 * 결과 = salt + (IV) + 암호문 을 Base64 또는 대문자 16진수로. salt 길이는 암호의 블록 크기(DES 8, AES 16).
 * - jasypt-spring-boot 6.x 기본: PBEWITHHMACSHA512ANDAES_256 · 반복 210,000 (SHA-512 가 아닌 알고리즘은 600,000)
 * - jasypt-spring-boot 3.x ~ 5.x 기본: PBEWITHHMACSHA512ANDAES_256 · 반복 1,000 · RandomIvGenerator
 * - jasypt 1.9 · jasypt-spring-boot 2.x 이하 기본: PBEWithMD5AndDES · 반복 1,000 · NoIvGenerator
 * 6.x 의 SecureRandom salt·IV 생성기도 결과 형식은 같다. 알고리즘 자체는 모두 jasypt 1.9.3 이다.
 * Java 의 PBEKey 는 출력 가능한 ASCII 비밀번호만 받으므로 같은 제한을 둔다. 평문은 UTF-8.
 * PBKDF2 는 WebCrypto 가 있으면 그것으로 (6.x 의 반복 수에서 6~8배 빠름), 없으면(http) @noble/hashes 로.
 */
import { md5, sha1 } from '@noble/hashes/legacy.js';
import type { CHash } from '@noble/hashes/utils.js';
import { sha224, sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { cbc } from '@noble/ciphers/aes.js';
import { des3CbcDecrypt, des3CbcEncrypt, rc2CbcDecrypt, rc2CbcEncrypt } from './legacy-ciphers.js';
import { p12kdf, md5TripleDesKey, concat } from './keystore.js';

export class JasyptError extends Error {}

type Kind = 'md5-des' | 'md5-3des' | 'p12-3des' | 'p12-rc2' | 'pbes2';
export type Algorithm = { id: string; kind: Kind; block: 8 | 16; hash?: CHash; hashName?: string; keyLen?: number; rc2Bits?: number };

const pbes2 = (h: 'SHA1' | 'SHA224' | 'SHA256' | 'SHA384' | 'SHA512', hash: CHash, bits: 128 | 256): Algorithm => ({
	id: `PBEWITHHMAC${h}ANDAES_${bits}`,
	kind: 'pbes2',
	block: 16,
	hash,
	hashName: h.replace('SHA', 'SHA-'),
	keyLen: bits / 8
});

export const ALGORITHMS: Algorithm[] = [
	pbes2('SHA512', sha512, 256),
	{ id: 'PBEWithMD5AndDES', kind: 'md5-des', block: 8 },
	pbes2('SHA256', sha256, 256),
	pbes2('SHA256', sha256, 128),
	pbes2('SHA512', sha512, 128),
	pbes2('SHA384', sha384, 256),
	pbes2('SHA384', sha384, 128),
	pbes2('SHA224', sha224, 256),
	pbes2('SHA224', sha224, 128),
	pbes2('SHA1', sha1, 256),
	pbes2('SHA1', sha1, 128),
	{ id: 'PBEWithMD5AndTripleDES', kind: 'md5-3des', block: 8 },
	{ id: 'PBEWithSHA1AndDESede', kind: 'p12-3des', block: 8 },
	{ id: 'PBEWithSHA1AndRC2_128', kind: 'p12-rc2', block: 8, rc2Bits: 128 },
	{ id: 'PBEWithSHA1AndRC2_40', kind: 'p12-rc2', block: 8, rc2Bits: 40 }
];
const BY_ID = new Map(ALGORITHMS.map((a) => [a.id.toUpperCase(), a]));
export const findAlgorithm = (id: string) => BY_ID.get(id.trim().toUpperCase());

export type IvMode = 'random' | 'none';
export type Output = 'base64' | 'hexadecimal';
export type Options = { algorithm: string; password: string; iterations: number; iv: IvMode; output: Output };

/** jasypt-spring-boot 6.x 가 반복 수를 따로 정하지 않았을 때 쓰는 값 (KeyDerivationDefaults.iterationsFor) */
export const boot6Iterations = (algorithm: string) => (algorithm.toUpperCase().replace(/[^A-Z0-9]/g, '').includes('SHA512') ? 210_000 : 600_000);

export const PRESETS: { id: string; label: string; desc: string; options: Omit<Options, 'password'> }[] = [
	{ id: 'boot3', label: 'jasypt-spring-boot 3.x ~ 5.x', desc: 'Spring Boot 2.7 ~ 4.x · AES-256 · 반복 1,000', options: { algorithm: 'PBEWITHHMACSHA512ANDAES_256', iterations: 1000, iv: 'random', output: 'base64' } },
	{ id: 'boot6', label: 'jasypt-spring-boot 6.x', desc: 'Spring Boot 4.x · AES-256 · 반복 210,000', options: { algorithm: 'PBEWITHHMACSHA512ANDAES_256', iterations: 210_000, iv: 'random', output: 'base64' } },
	{ id: 'boot2', label: 'jasypt-spring-boot 2.x 이하 · jasypt 1.9', desc: 'PBEWithMD5AndDES · 반복 1,000', options: { algorithm: 'PBEWithMD5AndDES', iterations: 1000, iv: 'none', output: 'base64' } }
];

/** AES(PBES2) 는 IV 를 결과에 넣지 않으면 Java 가 무작위 IV 를 써서 다시 풀 수 없다 */
export const needsIv = (a: Algorithm) => a.kind === 'pbes2';

let randomSource: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n));
export function setRandomSource(f: (n: number) => Uint8Array) {
	randomSource = f;
}
let useWebCrypto = true;
/** 테스트용: WebCrypto 를 끄고 @noble 경로를 쓴다 */
export function setWebCrypto(on: boolean) {
	useWebCrypto = on;
}

function checkPassword(pw: string) {
	if (!pw) throw new JasyptError('비밀번호를 넣으세요');
	if (!/^[\x20-\x7e]+$/.test(pw)) throw new JasyptError('Java(jasypt)는 영문·숫자·기호(출력 가능한 ASCII) 비밀번호만 받습니다. 한글·이모지는 Java 쪽에서 "Password is not ASCII" 오류가 납니다.');
}
function checkIterations(n: number) {
	if (!Number.isInteger(n) || n < 1 || n > 10_000_000) throw new JasyptError('반복 횟수는 1 ~ 10,000,000 사이의 정수');
}
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const bmp = (s: string) => {
	const out = new Uint8Array(s.length * 2 + 2);
	for (let i = 0; i < s.length; i++) out[2 * i + 1] = s.charCodeAt(i);
	return out;
};

async function pbkdf2Key(a: Algorithm, password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
	// WebCrypto PBKDF2 는 SHA-1·256·384·512 만 된다 (SHA-224 는 @noble)
	const subtle = useWebCrypto && a.hashName !== 'SHA-224' && typeof crypto !== 'undefined' ? crypto.subtle : undefined;
	if (subtle) {
		const k = await subtle.importKey('raw', ascii(password) as BufferSource, 'PBKDF2', false, ['deriveBits']);
		return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: a.hashName!, salt: salt as BufferSource, iterations }, k, a.keyLen! * 8));
	}
	return pbkdf2(a.hash!, ascii(password), salt, { c: iterations, dkLen: a.keyLen! });
}

type Material = { key: Uint8Array; iv?: Uint8Array };

/** 키(와 PBES1 의 IV)를 만든다. 알고리즘·비밀번호·salt·반복이 같으면 같은 결과라 추정할 때 재사용한다 */
async function material(a: Algorithm, password: string, salt: Uint8Array, iterations: number): Promise<Material> {
	switch (a.kind) {
		case 'pbes2':
			return { key: await pbkdf2Key(a, password, salt, iterations) };
		case 'md5-des': {
			// PBES1: MD5(비밀번호 + salt) 를 반복, 앞 8바이트 DES 키 · 뒤 8바이트 IV (결과에 넣은 IV 는 쓰지 않는다)
			let d = md5(concat(ascii(password), salt));
			for (let i = 1; i < iterations; i++) d = md5(d);
			const k = d.subarray(0, 8);
			return { key: concat(k, k, k), iv: d.subarray(8, 16) };
		}
		case 'md5-3des': {
			const [key, iv] = md5TripleDesKey(password, salt, iterations);
			return { key, iv };
		}
		case 'p12-3des':
		case 'p12-rc2': {
			const pw = bmp(password);
			const keyLen = a.kind === 'p12-3des' ? 24 : a.rc2Bits! / 8;
			return { key: p12kdf(sha1, pw, salt, 1, iterations, keyLen), iv: p12kdf(sha1, pw, salt, 2, iterations, 8) };
		}
	}
}

function encryptWith(a: Algorithm, m: Material, iv: Uint8Array | null, plain: Uint8Array): Uint8Array {
	if (a.kind === 'pbes2') return cbc(m.key, iv!).encrypt(plain);
	if (a.kind === 'p12-rc2') return rc2CbcEncrypt(m.key, a.rc2Bits!, m.iv!, plain);
	return des3CbcEncrypt(m.key, m.iv!, plain);
}
function decryptWith(a: Algorithm, m: Material, iv: Uint8Array | null, data: Uint8Array): Uint8Array {
	if (a.kind === 'pbes2') return cbc(m.key, iv!).decrypt(data);
	if (a.kind === 'p12-rc2') return rc2CbcDecrypt(m.key, a.rc2Bits!, m.iv!, data);
	return des3CbcDecrypt(m.key, m.iv!, data);
}

function resolveOptions(o: Options) {
	const a = findAlgorithm(o.algorithm);
	if (!a) throw new JasyptError(`지원하지 않는 알고리즘: ${o.algorithm}`);
	checkPassword(o.password);
	checkIterations(o.iterations);
	if (needsIv(a) && o.iv === 'none') throw new JasyptError(`${a.id} 는 IV 를 결과에 넣어야 다시 풀 수 있습니다 (RandomIvGenerator). NoIvGenerator 로 만든 값은 Java 에서도 풀리지 않습니다.`);
	return a;
}

// ── 인코딩 ──

const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
function fromB64(s: string): Uint8Array {
	try {
		return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
	} catch {
		throw new JasyptError('Base64 가 아닙니다');
	}
}
const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
function fromHex(s: string): Uint8Array {
	if (!/^(?:[0-9a-f]{2})+$/i.test(s)) throw new JasyptError('16진수가 아닙니다');
	return Uint8Array.from(s.match(/../g)!, (h) => parseInt(h, 16));
}

/** ENC(...) 를 벗기고 공백 제거 */
export const unwrap = (s: string) => {
	const t = s.trim();
	const m = /^ENC\(([\s\S]*)\)$/.exec(t);
	return (m ? m[1] : t).replace(/\s+/g, '');
};

const FAIL = '풀지 못했습니다: 비밀번호·알고리즘·반복 횟수·IV 설정 중 하나가 다릅니다';

function decodeUtf8(plain: Uint8Array, strict: boolean): string {
	try {
		const s = new TextDecoder('utf-8', { fatal: true }).decode(plain);
		if (strict && /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s)) throw new Error();
		return s;
	} catch {
		throw new JasyptError(FAIL);
	}
}

/** 값 → salt·IV·암호문 (길이가 맞지 않으면 오류) */
function split(data: Uint8Array, a: Algorithm, iv: IvMode) {
	const head = a.block * (iv === 'random' ? 2 : 1);
	if (data.length <= head || (data.length - head) % a.block) throw new JasyptError(`길이가 맞지 않습니다 (${data.length}바이트). 알고리즘·IV 설정이 다르거나 값이 잘렸습니다.`);
	return { salt: data.subarray(0, a.block), iv: iv === 'random' ? data.subarray(a.block, head) : null, body: data.subarray(head) };
}

// ── 암호화 · 복호화 ──

export async function encrypt(plain: string, o: Options): Promise<string> {
	const a = resolveOptions(o);
	const salt = randomSource(a.block);
	const iv = o.iv === 'random' ? randomSource(a.block) : null;
	const m = await material(a, o.password, salt, o.iterations);
	const out = concat(salt, ...(iv ? [iv] : []), encryptWith(a, m, iv, new TextEncoder().encode(plain)));
	return o.output === 'base64' ? toB64(out) : toHex(out);
}

/** strict: 풀린 값이 올바른 UTF-8 이고 제어 문자가 없어야 성공 (알고리즘 추정용) */
export async function decrypt(text: string, o: Options, strict = false): Promise<string> {
	const a = resolveOptions(o);
	const raw = unwrap(text);
	if (!raw) throw new JasyptError('풀 값이 없습니다');
	const { salt, iv, body } = split(o.output === 'base64' ? fromB64(raw) : fromHex(raw), a, o.iv);
	const m = await material(a, o.password, salt, o.iterations);
	let plain: Uint8Array;
	try {
		plain = decryptWith(a, m, iv, body);
	} catch {
		throw new JasyptError(FAIL);
	}
	return decodeUtf8(plain, strict);
}

export type Guess = { options: Omit<Options, 'password'>; plain: string };

/**
 * 알고리즘·IV·출력 형식·반복 수를 바꿔 가며 풀어 본다 (비밀번호는 알아야 함).
 * 반복 수는 지금 값·1,000(5.x 까지 기본)·6.x 기본(210,000 / 600,000). 같은 salt 로 만든 키는 한 번만 계산한다.
 */
export async function guess(text: string, password: string, iterations: number[] = [1000], onProgress?: (done: number, total: number) => void): Promise<Guess[]> {
	checkPassword(password);
	const raw = unwrap(text);
	const outputs: Output[] = /^(?:[0-9a-f]{2})+$/i.test(raw) && raw.length >= 32 ? ['hexadecimal', 'base64'] : ['base64'];
	type Try = { a: Algorithm; iv: IvMode; output: Output; it: number; data: Uint8Array };
	const tries: Try[] = [];
	for (const output of outputs) {
		let data: Uint8Array;
		try {
			data = output === 'base64' ? fromB64(raw) : fromHex(raw);
		} catch {
			continue;
		}
		for (const a of ALGORITHMS)
			for (const iv of needsIv(a) ? (['random'] as const) : (['none', 'random'] as const))
				for (const it of [...new Set([...iterations, 1000, boot6Iterations(a.id)])]) {
					try {
						split(data, a, iv);
					} catch {
						continue;
					}
					tries.push({ a, iv, output, it, data });
				}
	}
	const cache = new Map<string, Promise<Material>>();
	const found: Guess[] = [];
	let done = 0;
	for (const t of tries) {
		const { salt, iv, body } = split(t.data, t.a, t.iv);
		const key = `${t.a.id}|${t.it}|${toHex(salt)}`;
		if (!cache.has(key)) cache.set(key, material(t.a, password, salt, t.it));
		try {
			const m = await cache.get(key)!;
			const plain = decodeUtf8(decryptWith(t.a, m, iv, body), true);
			found.push({ options: { algorithm: t.a.id, iterations: t.it, iv: t.iv, output: t.output }, plain });
		} catch {
			/* 다음 조합 */
		}
		onProgress?.(++done, tries.length);
	}
	return found;
}

// ── 설정 파일 한꺼번에 ──

export type Converted = { text: string; count: number; failures: { line: number; value: string; error: string }[] };

/** decrypt: ENC(...) → 평문, encrypt: DEC(...) → ENC(...) (jasypt-maven-plugin 과 같은 표시) */
export async function convertConfig(text: string, o: Options, mode: 'decrypt' | 'encrypt'): Promise<Converted> {
	resolveOptions(o);
	const failures: Converted['failures'] = [];
	let count = 0;
	const re = mode === 'decrypt' ? /ENC\(([A-Za-z0-9+/=\s]*?)\)/g : /DEC\((.*?)\)(?=["']?\s*(?:#.*)?$|["']?\s*,)/g;
	const out: string[] = [];
	const lines = text.split('\n');
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const parts: string[] = [];
		let last = 0;
		for (const m of line.matchAll(re)) {
			parts.push(line.slice(last, m.index));
			try {
				parts.push(mode === 'decrypt' ? await decrypt(m[1], o) : `ENC(${await encrypt(m[1], o)})`);
				count++;
			} catch (e) {
				failures.push({ line: i + 1, value: m[0], error: (e as Error).message });
				parts.push(m[0]);
			}
			last = m.index! + m[0].length;
		}
		parts.push(line.slice(last));
		out.push(parts.join(''));
	}
	return { text: out.join('\n'), count, failures };
}

// ── 설정 예시 ──

export function springSnippet(o: Omit<Options, 'password'>): string {
	const a = findAlgorithm(o.algorithm);
	return `jasypt:
  encryptor:
    password: \${JASYPT_ENCRYPTOR_PASSWORD}
    algorithm: ${a?.id ?? o.algorithm}
    # 생략 시 6.x ${boot6Iterations(o.algorithm)}, 5.x 까지 1000
    key-obtention-iterations: ${o.iterations}
    iv-generator-classname: org.jasypt.iv.${o.iv === 'random' ? 'RandomIvGenerator' : 'NoIvGenerator'}
    string-output-type: ${o.output}`;
}

export function cliCommand(o: Omit<Options, 'password'>, mode: 'encrypt' | 'decrypt', input: string): string {
	const a = findAlgorithm(o.algorithm);
	const cls = mode === 'encrypt' ? 'JasyptPBEStringEncryptionCLI' : 'JasyptPBEStringDecryptionCLI';
	const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
	return `java -cp jasypt-1.9.3.jar org.jasypt.intf.cli.${cls} input=${q(mode === 'decrypt' ? unwrap(input) : input)} password="$JASYPT_ENCRYPTOR_PASSWORD" algorithm=${a?.id ?? o.algorithm} keyObtentionIterations=${o.iterations} ivGeneratorClassName=org.jasypt.iv.${o.iv === 'random' ? 'RandomIvGenerator' : 'NoIvGenerator'} stringOutputType=${o.output}`;
}
