/** 비밀번호 생성: 고른 종류마다 적어도 1자가 들어간 비밀번호 전체에서 고르게 뽑는다 */

export const SETS = {
	upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
	lower: 'abcdefghijklmnopqrstuvwxyz',
	digits: '0123456789'
};
export const DEFAULT_SYMBOLS = '!@#$%^&*()-_=+[]{};:,.?/~';
export const AMBIGUOUS = new Set('0O1lI|`\'"');

export type Options = { upper: boolean; lower: boolean; digits: boolean; symbols: string | false; noAmbiguous: boolean };

/** 쓸 문자 종류들 (중복·헷갈리는 글자 뺀 것, 빈 종류는 없앰) */
export function groupsFor(o: Options): string[] {
	const raw = [o.upper && SETS.upper, o.lower && SETS.lower, o.digits && SETS.digits, o.symbols].filter((g): g is string => !!g);
	return raw.map((g) => [...new Set(g)].filter((c) => !(o.noAmbiguous && AMBIGUOUS.has(c))).join('')).filter((g) => g.length > 0);
}

export const poolOf = (groups: string[]) => [...new Set(groups.join(''))].join('');

/** 종류마다 1자를 요구할 수 있는지 (길이가 종류 수보다 짧으면 요구하지 않음) */
const requireAll = (groups: string[], len: number) => len >= groups.length;

/** 만들 수 있는 비밀번호 개수: 길이 len, 고른 종류마다 적어도 1자 (포함·배제. 직접 넣은 특수문자가 다른 종류와 겹쳐도 맞다) */
export function validCount(groups: string[], len: number): bigint {
	const pool = poolOf(groups);
	if (!requireAll(groups, len)) return BigInt(pool.length) ** BigInt(len);
	let total = 0n;
	for (let mask = 0; mask < 1 << groups.length; mask++) {
		// mask 의 종류를 하나도 안 쓰는 문자열 수
		const banned = new Set<string>();
		let bits = 0;
		groups.forEach((g, i) => {
			if (mask & (1 << i)) {
				bits++;
				for (const c of g) banned.add(c);
			}
		});
		const n = BigInt(pool.length - banned.size) ** BigInt(len);
		total += bits % 2 ? -n : n;
	}
	return total;
}

/** log2 (큰 정수) */
export function log2(n: bigint): number {
	if (n <= 0n) return 0;
	const s = n.toString(2);
	const top = s.slice(0, 53);
	return s.length - top.length + Math.log2(parseInt(top, 2));
}

/** 엔트로피(비트): 뽑을 수 있는 비밀번호가 모두 같은 확률이므로 log2(개수) */
export const entropyBits = (groups: string[], len: number) => log2(validCount(groups, len));

/** 0 ≤ n < max 균등 난수 (rejection sampling 으로 modulo bias 제거) */
export function randomInt(max: number): number {
	const limit = Math.floor(0x1_0000_0000 / max) * max;
	const buf = new Uint32Array(1);
	do crypto.getRandomValues(buf);
	while (buf[0] >= limit);
	return buf[0] % max;
}

/**
 * 하나 만들기: 풀에서 고르게 len 자를 뽑고, 빠진 종류가 있으면 처음부터 다시 (거부 샘플링).
 * "종류마다 1자 먼저 뽑고 섞기"는 그 종류 글자가 정확히 하나인 비밀번호가 더 자주 나와 고르지 않다.
 */
export function generate(groups: string[], len: number, rnd: (max: number) => number = randomInt): string {
	const pool = poolOf(groups);
	if (pool.length === 0) return '';
	const need = requireAll(groups, len) ? groups : [];
	for (;;) {
		const chars = Array.from({ length: len }, () => pool[rnd(pool.length)]);
		if (need.every((g) => chars.some((c) => g.includes(c)))) return chars.join('');
	}
}

export function strength(bits: number) {
	return bits < 40
		? { label: '약함', cls: 'progress-error', pct: 25 }
		: bits < 60
			? { label: '보통', cls: 'progress-warning', pct: 50 }
			: bits < 100
				? { label: '강함', cls: 'progress-success', pct: 75 }
				: { label: '매우 강함', cls: 'progress-success', pct: 100 };
}
