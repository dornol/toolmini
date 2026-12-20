/** 값 ↔ 바이트 변환 (문자열 인코딩, 정수, 실수, 타임스탬프, 바이트 표기법) */
import { bytesToBase64, base64ToBytes } from './utils.js';

export type Endian = 'BE' | 'LE';

// ── 문자열 ─────────────────────────────────────

export type Charset = 'utf-8' | 'utf-16be' | 'utf-16le' | 'iso-8859-1';
export const CHARSETS: { id: Charset; label: string }[] = [
	{ id: 'utf-8', label: 'UTF-8' },
	{ id: 'utf-16be', label: 'UTF-16BE (Java char)' },
	{ id: 'utf-16le', label: 'UTF-16LE (Windows)' },
	{ id: 'iso-8859-1', label: 'ISO-8859-1 (Latin-1)' }
];

export function encodeText(s: string, cs: Charset): Uint8Array {
	if (cs === 'utf-8') return new TextEncoder().encode(s);
	if (cs === 'iso-8859-1') {
		const out = new Uint8Array(s.length);
		for (let i = 0; i < s.length; i++) {
			const c = s.charCodeAt(i);
			if (c > 0xff) throw new Error(`'${s[i]}'(U+${c.toString(16).toUpperCase().padStart(4, '0')})는 ISO-8859-1로 표현할 수 없습니다`);
			out[i] = c;
		}
		return out;
	}
	const out = new Uint8Array(s.length * 2);
	const dv = new DataView(out.buffer);
	for (let i = 0; i < s.length; i++) dv.setUint16(i * 2, s.charCodeAt(i), cs === 'utf-16le');
	return out;
}

/** 엄격 디코딩: 잘못된 바이트가 있으면 null */
export function decodeText(b: Uint8Array, label: string): string | null {
	try {
		return new TextDecoder(label, { fatal: true }).decode(b);
	} catch {
		return null;
	}
}

// ── 정수 ───────────────────────────────────────

export type IntType = 'int8' | 'uint8' | 'int16' | 'uint16' | 'int32' | 'uint32' | 'int64' | 'uint64';
export const INT_TYPES: { id: IntType; bits: number; signed: boolean; java?: string }[] = [
	{ id: 'int8', bits: 8, signed: true, java: 'byte' },
	{ id: 'uint8', bits: 8, signed: false },
	{ id: 'int16', bits: 16, signed: true, java: 'short' },
	{ id: 'uint16', bits: 16, signed: false, java: 'char' },
	{ id: 'int32', bits: 32, signed: true, java: 'int' },
	{ id: 'uint32', bits: 32, signed: false },
	{ id: 'int64', bits: 64, signed: true, java: 'long' },
	{ id: 'uint64', bits: 64, signed: false }
];

export function intRange(bits: number, signed: boolean): [bigint, bigint] {
	const b = BigInt(bits);
	return signed ? [-(1n << (b - 1n)), (1n << (b - 1n)) - 1n] : [0n, (1n << b) - 1n];
}

/** 10진, 0x 16진, 0b 2진, 0o 8진, 밑줄·쉼표 구분자, 음수, 접미사 L 허용 */
export function parseBigInt(input: string): bigint {
	let s = input.trim().replace(/[_,\s]/g, '').replace(/[lL]$/, '');
	let neg = false;
	if (s.startsWith('-')) {
		neg = true;
		s = s.slice(1);
	} else if (s.startsWith('+')) s = s.slice(1);
	if (!/^(0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|\d+)$/.test(s)) throw new Error('정수가 아닙니다');
	const v = BigInt(s);
	return neg ? -v : v;
}

export function encodeInt(v: bigint, type: IntType, endian: Endian): Uint8Array {
	const t = INT_TYPES.find((x) => x.id === type)!;
	const [min, max] = intRange(t.bits, t.signed);
	if (v < min || v > max) throw new Error(`${type} 범위(${min} ~ ${max})를 벗어났습니다`);
	const n = t.bits / 8;
	let u = BigInt.asUintN(t.bits, v); // 2의 보수
	const out = new Uint8Array(n);
	for (let i = n - 1; i >= 0; i--) {
		out[i] = Number(u & 0xffn);
		u >>= 8n;
	}
	return endian === 'LE' ? out.reverse() : out;
}

export function decodeInt(b: Uint8Array, signed: boolean, endian: Endian): bigint {
	const bytes = endian === 'LE' ? [...b].reverse() : [...b];
	let u = 0n;
	for (const x of bytes) u = (u << 8n) | BigInt(x);
	return signed ? BigInt.asIntN(b.length * 8, u) : u;
}

// ── 실수 ───────────────────────────────────────

export function encodeFloat(v: number, bits: 32 | 64, endian: Endian): Uint8Array {
	const out = new Uint8Array(bits / 8);
	const dv = new DataView(out.buffer);
	if (bits === 32) dv.setFloat32(0, v, endian === 'LE');
	else dv.setFloat64(0, v, endian === 'LE');
	return out;
}

export function decodeFloat(b: Uint8Array, endian: Endian): number {
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	return b.length === 4 ? dv.getFloat32(0, endian === 'LE') : dv.getFloat64(0, endian === 'LE');
}

/** v(유한, 0 아님)의 정확한 값 = sig · 2^e2 */
function exactBinary(v: number): { sig: bigint; e2: number } {
	const dv = new DataView(new ArrayBuffer(8));
	dv.setFloat64(0, Math.abs(v));
	const bits = dv.getBigUint64(0);
	const be = Number(bits >> 52n);
	const frac = bits & ((1n << 52n) - 1n);
	return be === 0 ? { sig: frac, e2: -1074 } : { sig: frac | (1n << 52n), e2: be - 1075 };
}

/** |c·10^k − sig·2^e2| 를 비교할 수 있게 같은 분모로 맞춘 정수 */
function distance(c: bigint, k: number, x: { sig: bigint; e2: number }): bigint {
	let a = c,
		b = x.sig;
	if (k >= 0) a *= 10n ** BigInt(k);
	else b *= 10n ** BigInt(-k);
	if (x.e2 >= 0) b *= 2n ** BigInt(x.e2);
	else a *= 2n ** BigInt(-x.e2);
	return a > b ? a - b : b - a;
}

/**
 * Java Float.toString / Double.toString (JDK 19+) 형식:
 * 왕복 가능한 최단 자릿수(최소 2자리) 가운데 실제 값에 가장 가까운 것(같으면 끝자리가 짝수), 10^-3 ≤ |v| < 10^7 이면 소수 표기, 아니면 1.0E10 꼴.
 */
export function formatFloat(v: number, bits: 32 | 64): string {
	if (Number.isNaN(v)) return 'NaN';
	if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : '-Infinity';
	if (v === 0) return Object.is(v, -0) ? '-0.0' : '0.0';
	const abs = Math.abs(v);
	const back = (t: number) => (bits === 32 ? Math.fround(t) : t) === abs;
	// p 자리 후보: 가장 가까운 p 자리 수와 그 양옆 (toPrecision 의 반올림은 절반에서 위로 가서 Java 와 다를 수 있다)
	const candidates = (p: number) => {
		const [m, e] = abs.toExponential(p - 1).split('e');
		const c = BigInt(m.replace('.', ''));
		const k = Number(e) - (p - 1);
		return [c - 1n, c, c + 1n].filter((x) => x > 0n && back(Number(`${x}e${k}`))).map((x) => ({ c: x, k }));
	};
	let p = 1;
	while (p < 17 && !candidates(p).length) p++;
	const x = exactBinary(abs);
	let best: { c: bigint; k: number } | null = null;
	let bestD = 0n;
	for (const cand of candidates(Math.max(p, 2))) {
		const d = distance(cand.c, cand.k, x);
		if (!best || d < bestD || (d === bestD && cand.c % 2n === 0n)) (best = cand), (bestD = d);
	}
	const raw = best!.c.toString();
	const exp = best!.k + raw.length - 1;
	const digits = raw.replace(/(?<=.)0+$/, '');
	const sign = v < 0 ? '-' : '';
	if (abs >= 1e-3 && abs < 1e7) {
		let intPart: string;
		let frac: string;
		if (exp >= 0) {
			intPart = digits.slice(0, exp + 1).padEnd(exp + 1, '0');
			frac = digits.slice(exp + 1);
		} else {
			intPart = '0';
			frac = '0'.repeat(-exp - 1) + digits;
		}
		return `${sign}${intPart}.${frac || '0'}`;
	}
	return `${sign}${digits[0]}.${digits.slice(1) || '0'}E${exp}`;
}

// ── 바이트 표기법 ──────────────────────────────

export type ByteFormat = 'hex' | 'base64' | 'array';

/** 붙여 넣은 바이트 표기 추정: 배열(byte[]·리스트) / 16진수(0x·\\x 여러 번 포함) / 그 밖은 Base64 */
export function detectByteFormat(s: string): ByteFormat {
	const t = s.trim();
	if (/^(new\s+byte|[[{(])/.test(t) || JAVA_DECL.test(t) || (/-\d|\d,\s*\d/.test(t) && !/[a-fA-F]/.test(t.replace(/0x/gi, '')))) return 'array';
	if (/^[0-9a-fA-F\s:,]*$/.test(t.replace(/0x|\\x/gi, ''))) return 'hex';
	return 'base64';
}

/** "48 65 6c", "0x48,0x65", "48:65:6C", "\\x48\\x65" 모두 허용 */
export function parseHex(s: string): Uint8Array {
	const clean = s.replace(/0[xX]|\\x/g, '').replace(/[\s:,;-]/g, '');
	if (!/^[0-9a-fA-F]*$/.test(clean)) throw new Error('16진수가 아닌 문자가 있습니다');
	if (clean.length % 2) throw new Error('16진수 자릿수가 홀수입니다');
	const out = new Uint8Array(clean.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
	return out;
}

/** `private static final byte[] KEY = ` 같은 Java 선언 앞부분 */
const JAVA_DECL = /^((private|public|protected|static|final)\s+)*byte\s*\[\s*\]\s*\w+\s*=\s*/;

/** Java byte[] / C 배열 / Python 리스트: {-1, 0x7f, 12} [72, 101] — 부호 있는 값 허용 */
export function parseByteArray(s: string): Uint8Array {
	const body = s
		.trim()
		.replace(JAVA_DECL, '')
		.replace(/^new\s+byte\s*\[\s*\]\s*/, '')
		.replace(/^[[{(]|[\]})];?$/g, '')
		.replace(/\(byte\)\s*/g, '');
	if (!body.trim()) return new Uint8Array();
	const out = body.split(/[\s,]+/).filter(Boolean).map((tok, i) => {
		const v = Number(parseBigInt(tok));
		if (v < -128 || v > 255) throw new Error(`${i + 1}번째 값 ${tok}이(가) 바이트 범위(-128~255)를 벗어났습니다`);
		return v & 0xff;
	});
	return Uint8Array.from(out);
}

export function parseBytes(s: string, fmt: ByteFormat): Uint8Array {
	if (fmt === 'hex') return parseHex(s);
	if (fmt === 'array') return parseByteArray(s);
	const clean = s.replace(/\s/g, '');
	if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(clean)) throw new Error('Base64가 아닌 문자가 있습니다');
	return base64ToBytes(clean);
}

export const toHex = (b: Uint8Array, sep = ' ') => [...b].map((x) => x.toString(16).padStart(2, '0')).join(sep);
export const toBinary = (b: Uint8Array) => [...b].map((x) => x.toString(2).padStart(8, '0')).join(' ');
export const toUnsigned = (b: Uint8Array) => [...b].join(', ');
export const toJavaArray = (b: Uint8Array) => `new byte[] {${[...b].map((x) => (x << 24) >> 24).join(', ')}}`;
export const toCArray = (b: Uint8Array) => `{${[...b].map((x) => '0x' + x.toString(16).padStart(2, '0')).join(', ')}}`;
export const toBase64 = bytesToBase64;
export function toPythonBytes(b: Uint8Array): string {
	let s = "b'";
	for (const x of b) {
		if (x === 0x5c) s += '\\\\';
		else if (x === 0x27) s += "\\'";
		else if (x === 0x0a) s += '\\n';
		else if (x === 0x0d) s += '\\r';
		else if (x === 0x09) s += '\\t';
		else if (x >= 0x20 && x < 0x7f) s += String.fromCharCode(x);
		else s += '\\x' + x.toString(16).padStart(2, '0');
	}
	return s + "'";
}
