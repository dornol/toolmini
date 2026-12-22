// 진법 변환 (/bytes): 크기 제한 없는 정수(BigInt)를 2~36진법 사이에서, 2의 보수(8·16·32·64비트) 보기.
// Python int(s, base)·format() 과 Java BigInteger.toString(radix)·Long.toHexString 으로 맞춘다 (tests/fixtures/radix).

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const PREFIX: Record<string, number> = { '0x': 16, '0o': 8, '0b': 2 };

export type Parsed = { value: bigint; base: number; notes: string[] };

/** "0xFF", "-0b1010", "1_000_000", "ff" (base 16) → BigInt. base 를 주지 않으면 접두어로, 없으면 10진 */
export function parseRadix(input: string, base?: number): Parsed {
	let s = input.trim().replace(/[_\s,']/g, '');
	const notes: string[] = [];
	let neg = false;
	if (/^[+-]/.test(s)) {
		neg = s[0] === '-';
		s = s.slice(1);
	}
	const p = PREFIX[s.slice(0, 2).toLowerCase()];
	if (p && (base === undefined || base === p)) {
		base = p;
		s = s.slice(2);
	} else if (base === undefined && /^0[0-7]+$/.test(s)) {
		notes.push('0 으로 시작하지만 10진수로 읽었습니다 (Java·C 의 017 은 8진수 15)');
	}
	base ??= 10;
	if (base < 2 || base > 36) throw new Error('진법은 2~36 이어야 합니다');
	if (!s) throw new Error('숫자가 없습니다');
	let v = 0n;
	const B = BigInt(base);
	for (const ch of s.toLowerCase()) {
		const d = DIGITS.indexOf(ch);
		if (d < 0 || d >= base) throw new Error(`${base}진수에 없는 글자 "${ch}"`);
		v = v * B + BigInt(d);
	}
	return { value: neg ? -v : v, base, notes };
}

export function toRadix(v: bigint, base: number): string {
	if (base < 2 || base > 36) throw new Error('진법은 2~36 이어야 합니다');
	return v.toString(base);
}

/** 2의 보수 bits 비트로 본 부호 없는 값 (음수가 들어가는지 검사) */
export function twosComplement(v: bigint, bits: number): { unsigned: bigint; signed: bigint; fits: boolean } {
	const mod = 1n << BigInt(bits);
	const min = -(mod >> 1n), max = mod - 1n;
	const fits = v >= min && v <= max;
	const unsigned = ((v % mod) + mod) % mod;
	const signed = unsigned >= mod >> 1n ? unsigned - mod : unsigned;
	return { unsigned, signed, fits };
}

/** 4자리(16진)·4자리(2진) 마다 _ 로 나눠 읽기 쉽게 */
export function group(s: string, n: number, sep = '_'): string {
	const neg = s.startsWith('-');
	const body = neg ? s.slice(1) : s;
	const out: string[] = [];
	for (let i = body.length; i > 0; i -= n) out.unshift(body.slice(Math.max(0, i - n), i));
	return (neg ? '-' : '') + out.join(sep);
}

/** Java·Python·JS·C 에서 이 값을 쓰는 법 */
export function literals(v: bigint): { lang: string; code: string }[] {
	const abs = v < 0n ? -v : v;
	const sign = v < 0n ? '-' : '';
	const hex = abs.toString(16).toUpperCase();
	const out = [
		{ lang: 'Java', code: abs <= 2147483647n ? `${sign}0x${hex}` : abs <= 9223372036854775807n ? `${sign}0x${hex}L` : `new BigInteger("${sign}${hex}", 16)` },
		{ lang: 'Kotlin', code: abs <= 9223372036854775807n ? `${sign}0x${hex}${abs > 2147483647n ? 'L' : ''}` : `BigInteger("${sign}${hex}", 16)` },
		{ lang: 'Python', code: `${sign}0x${hex.toLowerCase()}` },
		{ lang: 'JavaScript', code: abs <= BigInt(Number.MAX_SAFE_INTEGER) ? `${sign}0x${hex}` : `${sign}0x${hex}n` }
	];
	return out;
}
