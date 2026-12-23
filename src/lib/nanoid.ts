// NanoID: nanoid 5 의 customRandom 과 같은 방식 (알파벳 크기를 덮는 2^k-1 마스크로 바이트를 잘라 범위 밖은 버림 — 치우침 없음).
// 같은 바이트 열이면 npm nanoid 와 같은 ID 가 나오는지 tests/fixtures/nanoid 에서 확인
export const URL_ALPHABET = 'useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict';

/** 자주 쓰는 알파벳 (nanoid-dictionary 와 같은 글자 순서) */
export const ALPHABETS: { id: string; label: string; chars: string }[] = [
	{ id: 'url', label: 'URL-safe (A-Za-z0-9_-, 기본)', chars: URL_ALPHABET },
	{ id: 'alnum', label: '영문·숫자 (62자)', chars: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' },
	{ id: 'lower', label: '소문자·숫자 (36자)', chars: '0123456789abcdefghijklmnopqrstuvwxyz' },
	{ id: 'nolookalikes', label: '헷갈리는 글자 뺌 (1lI0Oo… 없이 49자)', chars: '346789ABCDEFGHJKLMNPQRTUVWXYabcdefghijkmnpqrtwxyz' },
	{ id: 'numbers', label: '숫자만', chars: '0123456789' },
	{ id: 'hex', label: '16진수 소문자', chars: '0123456789abcdef' }
];

export function alphabetError(a: string): string | null {
	const chars = [...a];
	if (chars.length < 2) return '알파벳은 2자 이상';
	if (chars.length > 256) return '알파벳은 256자 이하 (바이트 하나로 고름)';
	if (chars.length !== a.length) return 'BMP 밖 글자(이모지 등)는 쓸 수 없음';
	if (new Set(chars).size !== chars.length) return `겹친 글자: ${[...new Set(chars.filter((c, i) => chars.indexOf(c) !== i))].join(' ')}`;
	return null;
}

/** nanoid 5 의 customRandom 과 같은 알고리즘 */
export function customRandom(alphabet: string, size: number, getRandom: (n: number) => Uint8Array): () => string {
	const mask = (2 << (31 - Math.clz32((alphabet.length - 1) | 1))) - 1;
	const step = Math.ceil((1.6 * mask * size) / alphabet.length);
	return () => {
		let id = '';
		while (true) {
			const bytes = getRandom(step);
			let i = step;
			while (i--) {
				id += alphabet[bytes[i] & mask] || '';
				if (id.length >= size) return id;
			}
		}
	};
}

export const nanoid = (size = 21, alphabet = URL_ALPHABET) => customRandom(alphabet, size, (n) => crypto.getRandomValues(new Uint8Array(n)))();

/** 충돌 확률 p 에 이르는 개수 (생일 문제 근사 n ≈ √(2N·ln(1/(1−p)))), 비트 수 */
export function collision(alphabetSize: number, size: number, p = 0.01): { bits: number; ids: number } {
	const bits = size * Math.log2(alphabetSize);
	// N 이 커서 로그로: ln n = (ln 2 + bits·ln 2 + ln(ln(1/(1-p)))) / 2
	const lnN = bits * Math.LN2;
	const ids = Math.exp((Math.LN2 + lnN + Math.log(-Math.log1p(-p))) / 2);
	return { bits, ids };
}

/** 개수를 사람이 읽게 (만·억·조·경) */
export function koCount(n: number): string {
	if (!Number.isFinite(n)) return '∞';
	const units: [number, string][] = [
		[1e20, '해'],
		[1e16, '경'],
		[1e12, '조'],
		[1e8, '억'],
		[1e4, '만']
	];
	if (n >= 1e24) return n.toExponential(2).replace('e+', '×10^');
	for (const [v, u] of units) if (n >= v) return `${(n / v).toLocaleString('ko-KR', { maximumFractionDigits: n / v < 10 ? 1 : 0 })}${u}`;
	return Math.round(n).toLocaleString('ko-KR');
}

/** 초당 rate 개씩 만들 때 그 개수에 이르는 시간 */
export function koDuration(seconds: number): string {
	if (!Number.isFinite(seconds)) return '∞';
	const y = seconds / (365.25 * 86400);
	if (y >= 1) return `${koCount(y)}년`;
	const d = seconds / 86400;
	if (d >= 1) return `${Math.round(d).toLocaleString('ko-KR')}일`;
	const h = seconds / 3600;
	if (h >= 1) return `${Math.round(h)}시간`;
	return seconds >= 60 ? `${Math.round(seconds / 60)}분` : `${Math.max(0, Math.round(seconds))}초`;
}
