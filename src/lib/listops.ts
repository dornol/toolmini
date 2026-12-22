// 줄 목록 다루기: 정렬·중복 제거·빈도, 두 목록의 교집합·차집합. 결과를 SQL IN·JSON 배열 등으로.
// GNU coreutils(LC_ALL=C 의 sort·uniq·comm, sort -V·-f·-n)와 맞춘다 (tests/fixtures/listops)

export type Clean = { trim: boolean; dropEmpty: boolean; ignoreCase: boolean };
export type SortKey = 'none' | 'text' | 'natural' | 'number' | 'length' | 'ko';

/** 줄로 나누기 (CRLF·CR 도). 끝의 빈 줄 하나는 파일 끝 줄바꿈으로 본다 */
export function splitLines(s: string, c: Pick<Clean, 'trim' | 'dropEmpty'>): string[] {
	if (s === '') return [];
	let xs = s.replace(/\r\n?/g, '\n').split('\n');
	if (xs.at(-1) === '') xs.pop();
	if (c.trim) xs = xs.map((x) => x.trim());
	if (c.dropEmpty) xs = xs.filter((x) => x !== '');
	return xs;
}

/** 코드 포인트 순 (LC_ALL=C 의 UTF-8 바이트 순과 같음. JS 기본 sort 는 UTF-16 단위라 보충 문자가 U+E000~FFFF 보다 앞에 온다) */
export function cmpCodePoint(a: string, b: string): number {
	const n = Math.min(a.length, b.length);
	for (let i = 0; i < n; i++) {
		const x = a.codePointAt(i)!;
		const y = b.codePointAt(i)!;
		if (x !== y) return x - y;
		if (x > 0xffff) i++;
	}
	return a.length - b.length;
}

/** sort -f: 소문자를 대문자로 바꿔 비교 (ASCII 만) */
const fold = (s: string) => s.replace(/[a-z]/g, (c) => c.toUpperCase());

/** GNU sort -V 의 비교 (gnulib filevercmp 를 UTF-8 바이트로 옮김): 숫자 부분은 크기로, 글자 < 기호, ~ 는 맨 앞, 확장자(.tar.gz)는 먼저 떼고 비교 */
export function cmpVersion(a: string, b: string): number {
	return filevercmp(utf8(a), utf8(b)) || cmpCodePoint(a, b);
}
const enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const utf8 = (s: string) => enc!.encode(s);
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isAlpha = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
const TILDE = 0x7e;
const DOT = 0x2e;
function filevercmp(a: Uint8Array, b: Uint8Array): number {
	if (!a.length) return b.length ? -1 : 0;
	if (!b.length) return 1;
	if (a[0] === DOT) {
		if (b[0] !== DOT) return -1;
		const ad = a.length === 1;
		const bd = b.length === 1;
		if (ad) return bd ? 0 : -1;
		if (bd) return 1;
		const add = a[1] === DOT && a.length === 2;
		const bdd = b[1] === DOT && b.length === 2;
		if (add) return bdd ? 0 : -1;
		if (bdd) return 1;
	} else if (b[0] === DOT) return 1;
	const ap = prefixLen(a);
	const bp = prefixLen(b);
	const r = verrevcmp(a, ap, b, bp);
	return r || (ap === a.length && bp === b.length) ? r : verrevcmp(a, a.length, b, b.length);
}
/** 끝의 확장자 꼬리(.[글자~][글자숫자~]* 되풀이)를 뺀 길이. 첫 글자는 늘 앞쪽 */
function prefixLen(s: Uint8Array): number {
	const n = s.length;
	let prefix = 0;
	for (let i = 0; ; ) {
		if (i === n) return prefix;
		i++;
		prefix = i;
		while (i + 1 < n && s[i] === DOT && (isAlpha(s[i + 1]) || s[i + 1] === TILDE)) for (i += 2; i < n && (isAlpha(s[i]) || isDigit(s[i]) || s[i] === TILDE); i++);
	}
}
function order(s: Uint8Array, pos: number, len: number): number {
	if (pos === len) return -1;
	const c = s[pos];
	if (isDigit(c)) return 0;
	if (isAlpha(c)) return c;
	if (c === TILDE) return -2;
	return c + 256;
}
function verrevcmp(s1: Uint8Array, l1: number, s2: Uint8Array, l2: number): number {
	let p1 = 0;
	let p2 = 0;
	while (p1 < l1 || p2 < l2) {
		let first = 0;
		while ((p1 < l1 && !isDigit(s1[p1])) || (p2 < l2 && !isDigit(s2[p2]))) {
			const c1 = order(s1, p1, l1);
			const c2 = order(s2, p2, l2);
			if (c1 !== c2) return c1 - c2;
			p1++;
			p2++;
		}
		while (p1 < l1 && s1[p1] === 0x30) p1++;
		while (p2 < l2 && s2[p2] === 0x30) p2++;
		while (p1 < l1 && p2 < l2 && isDigit(s1[p1]) && isDigit(s2[p2])) {
			if (!first) first = s1[p1] - s2[p2];
			p1++;
			p2++;
		}
		if (p1 < l1 && isDigit(s1[p1])) return 1;
		if (p2 < l2 && isDigit(s2[p2])) return -1;
		if (first) return first;
	}
	return 0;
}

/** sort -n: 앞의 공백 뒤 -?숫자[.숫자] 만 읽고, 숫자가 없으면 0. 같으면 줄 전체 바이트 순 */
export function numPrefix(s: string): number {
	const m = /^\s*(-?)(\d*)(?:\.(\d*))?/.exec(s)!;
	const v = Number(`${m[2] || '0'}.${m[3] || '0'}`);
	return m[1] && v ? -v : v;
}

const KO = typeof Intl !== 'undefined' ? new Intl.Collator('ko', { numeric: true }) : null;

export function sortLines(xs: string[], key: SortKey, o: { ignoreCase?: boolean; reverse?: boolean } = {}): string[] {
	if (key === 'none') return o.reverse ? [...xs].reverse() : [...xs];
	const ic = o.ignoreCase;
	const k = (s: string) => (ic ? fold(s) : s);
	const cmp: (a: string, b: string) => number =
		key === 'text'
			? (a, b) => cmpCodePoint(k(a), k(b)) || cmpCodePoint(a, b)
			: key === 'natural'
				? (a, b) => cmpVersion(a, b)
				: key === 'number'
					? (a, b) => numPrefix(a) - numPrefix(b) || cmpCodePoint(a, b)
					: key === 'length'
						? (a, b) => [...a].length - [...b].length || cmpCodePoint(a, b)
						: (a, b) => KO!.compare(a, b) || cmpCodePoint(a, b);
	// 안정 정렬. -r 은 비교를 뒤집는다 (같은 것끼리의 순서는 그대로)
	return [...xs].sort(o.reverse ? (a, b) => cmp(b, a) : cmp);
}

/** 중복 제거: 처음 나온 것을 남긴다 (순서 유지). ignoreCase 면 대소문자 다른 것도 같은 것으로 */
export function unique(xs: string[], ignoreCase = false): string[] {
	const seen = new Set<string>();
	return xs.filter((x) => {
		const k = ignoreCase ? x.toLowerCase() : x;
		return !seen.has(k) && !!seen.add(k);
	});
}

export type Count = { value: string; count: number; first: number };
/** 빈도: 많은 것부터, 같으면 처음 나온 순 */
export function counts(xs: string[], ignoreCase = false): Count[] {
	const m = new Map<string, Count>();
	xs.forEach((x, i) => {
		const k = ignoreCase ? x.toLowerCase() : x;
		const c = m.get(k);
		if (c) c.count++;
		else m.set(k, { value: x, count: 1, first: i });
	});
	return [...m.values()].sort((a, b) => b.count - a.count || a.first - b.first);
}

export type SetOp = 'both' | 'onlyA' | 'onlyB' | 'union' | 'xor';
/** 두 목록 비교. 결과는 중복 없이, A 의 순서 다음 B 의 순서 */
export function setOp(a: string[], b: string[], op: SetOp, ignoreCase = false): string[] {
	const k = (s: string) => (ignoreCase ? s.toLowerCase() : s);
	const A = new Set(a.map(k));
	const B = new Set(b.map(k));
	const ua = unique(a, ignoreCase);
	const ub = unique(b, ignoreCase);
	switch (op) {
		case 'both':
			return ua.filter((x) => B.has(k(x)));
		case 'onlyA':
			return ua.filter((x) => !B.has(k(x)));
		case 'onlyB':
			return ub.filter((x) => !A.has(k(x)));
		case 'union':
			return unique([...ua, ...ub], ignoreCase);
		case 'xor':
			return [...ua.filter((x) => !B.has(k(x))), ...ub.filter((x) => !A.has(k(x)))];
	}
}

export type JoinKey = 'lines' | 'comma' | 'sql' | 'json' | 'quoted' | 'tab' | 'space';
export const JOINS: { key: JoinKey; label: string }[] = [
	{ key: 'lines', label: '줄바꿈' },
	{ key: 'comma', label: '쉼표' },
	{ key: 'sql', label: "SQL IN ('a', 'b')" },
	{ key: 'json', label: 'JSON 배열' },
	{ key: 'quoted', label: '"a", "b"' },
	{ key: 'tab', label: '탭' },
	{ key: 'space', label: '공백' }
];
/** SQL IN 은 숫자만이면 따옴표 없이. Oracle 은 IN 목록이 1000개까지라 넘으면 나눠 OR 로 */
export function joinLines(xs: string[], key: JoinKey, inLimit = 1000): string {
	switch (key) {
		case 'lines':
			return xs.join('\n');
		case 'comma':
			return xs.join(', ');
		case 'tab':
			return xs.join('\t');
		case 'space':
			return xs.join(' ');
		case 'json':
			return JSON.stringify(xs);
		case 'quoted':
			return xs.map((x) => JSON.stringify(x)).join(', ');
		case 'sql': {
			const num = xs.length > 0 && xs.every((x) => /^-?\d+(\.\d+)?$/.test(x));
			const lit = xs.map((x) => (num ? x : `'${x.replace(/'/g, "''")}'`));
			if (lit.length <= inLimit) return `IN (${lit.join(', ')})`;
			const parts: string[] = [];
			for (let i = 0; i < lit.length; i += inLimit) parts.push(`col IN (${lit.slice(i, i + inLimit).join(', ')})`);
			return `(${parts.join('\n OR ')})`;
		}
	}
}
