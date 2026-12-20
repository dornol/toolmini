// 해시 생성기 (/hash): hash-wasm 으로 여러 알고리즘·HMAC 을 계산하고, 붙여 넣은 해시와 비교한다
import { md5, sha1, sha224, sha256, sha384, sha512, sha3, keccak, blake2b, blake2s, blake3, ripemd160, sm3, whirlpool, crc32, xxhash64, createHMAC, createMD5, createSHA1, createSHA256, createSHA384, createSHA512, createSHA3, type IDataType } from 'hash-wasm';
import { bytesToBase64, hexToBytes } from './utils';

export const ALGOS: { name: string; fn: (d: IDataType) => Promise<string> }[] = [
	{ name: 'MD5', fn: (d) => md5(d) },
	{ name: 'SHA-1', fn: (d) => sha1(d) },
	{ name: 'SHA-224', fn: (d) => sha224(d) },
	{ name: 'SHA-256', fn: (d) => sha256(d) },
	{ name: 'SHA-384', fn: (d) => sha384(d) },
	{ name: 'SHA-512', fn: (d) => sha512(d) },
	{ name: 'SHA3-256', fn: (d) => sha3(d, 256) },
	{ name: 'SHA3-512', fn: (d) => sha3(d, 512) },
	{ name: 'Keccak-256', fn: (d) => keccak(d, 256) },
	{ name: 'BLAKE2b-512', fn: (d) => blake2b(d, 512) },
	{ name: 'BLAKE2s-256', fn: (d) => blake2s(d, 256) },
	{ name: 'BLAKE3', fn: (d) => blake3(d) },
	{ name: 'RIPEMD-160', fn: (d) => ripemd160(d) },
	{ name: 'SM3', fn: (d) => sm3(d) },
	{ name: 'Whirlpool', fn: (d) => whirlpool(d) },
	{ name: 'CRC32', fn: (d) => crc32(d) },
	{ name: 'xxHash64', fn: (d) => xxhash64(d) }
];

export const HMAC_ALGOS = {
	'HMAC-MD5': createMD5,
	'HMAC-SHA1': createSHA1,
	'HMAC-SHA256': createSHA256,
	'HMAC-SHA384': createSHA384,
	'HMAC-SHA512': createSHA512,
	'HMAC-SHA3-256': () => createSHA3(256)
} as const;
export type HmacName = keyof typeof HMAC_ALGOS;

export async function hashAll(data: IDataType): Promise<{ name: string; hex: string }[]> {
	return Promise.all(ALGOS.map(async (a) => ({ name: a.name, hex: await a.fn(data) })));
}

/** 키는 UTF-8 글자 또는 바이트 */
export async function hmac(algo: HmacName, key: IDataType, data: IDataType): Promise<string> {
	const h = await createHMAC(HMAC_ALGOS[algo](), key);
	h.init();
	h.update(data);
	return h.digest('hex');
}

export type HashFormat = 'hex' | 'HEX' | 'base64';
export function formatHash(hex: string, format: HashFormat): string {
	if (!hex) return '';
	if (format === 'HEX') return hex.toUpperCase();
	if (format === 'base64') return bytesToBase64(hexToBytes(hex));
	return hex;
}

/**
 * 붙여 넣은 해시가 이 값(hex)과 같은가. 받는 꼴: hex(대소문자, AB:CD·공백으로 나눈 것), Base64(표준·URL-safe, = 없어도),
 * sha256sum 줄(`<hex>  파일`·`<hex> *파일`), openssl·BSD 줄(`SHA2-256(파일)= <hex>`·`SHA256 (파일) = <hex>`), SRI(`sha256-<base64>`)
 */
export function hashMatches(pasted: string, hex: string): boolean {
	let c = pasted.trim();
	if (!c || !hex) return false;
	const tail = /\)\s*=\s*(\S+)$/.exec(c);
	const sum = /^\\?([0-9a-fA-F]{8,})\s+\*?\S/.exec(c);
	const sri = /^sha(?:256|384|512)-(\S+)$/i.exec(c);
	if (tail) c = tail[1];
	else if (sum) c = sum[1];
	else if (sri) c = sri[1];
	if (/^[0-9a-fA-F]{2}([:\s-]?[0-9a-fA-F]{2})*$/.test(c) && c.replace(/[:\s-]/g, '').toLowerCase() === hex) return true;
	const b64 = formatHash(hex, 'base64');
	const bare = c.replace(/\s/g, '');
	return bare === b64 || bare === b64.replace(/=+$/, '') || bare === b64.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}
