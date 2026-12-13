/**
 * 로그 분석기(ssh·k8s·Spring·TLS·access log)의 "가리기" 공통 부분.
 * 각 분석기는 무엇을 가릴지만 찾아 labeler 에 넣고, 바꾸기는 replacer 가 한다.
 * 같은 값은 같은 가짜 값으로 바꿔서, 가린 뒤에도 "같은 호스트·같은 사용자" 라는 문맥이 남는다.
 */

/** IPv4 처럼 보이는 것 (자릿값 검사 없이 넓게: 로그에서 놓치는 것보다 더 가리는 편이 낫다) */
export const ipv4Like = (text: string) => text.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g);

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 종류별로 번호를 매겨 가짜 값을 정한다. skip 에 맞는 값(localhost 등)과 이미 넣은 값은 건너뛴다.
 * trim·minLen 은 인증서 이름처럼 앞뒤 공백이 붙어 나오는 값을 위해.
 */
export function labeler<K extends string>(label: Record<K, (n: number) => string>, skip: RegExp, o: { trim?: boolean; minLen?: number } = {}) {
	const map = new Map<string, string>();
	const n = Object.fromEntries(Object.keys(label).map((k) => [k, 0])) as Record<K, number>;
	const add = (v: string | undefined, kind: K) => {
		if (o.trim) v = v?.trim();
		if (!v || v.length < (o.minLen ?? 1) || map.has(v) || skip.test(v)) return;
		n[kind]++;
		map.set(v, label[kind](n[kind]));
	};
	return { map, add };
}

export type Boundary = {
	/** 값 앞에 오면 안 되는 글자 (정규식 글자 묶음) */
	before: string;
	/** 값 뒤에 오면 안 되는 것 (정규식) */
	after: string;
	/** true 면 글자·숫자로 시작하는 값에만 경계를 건다 (SHA256:… 같은 값은 그대로 찾는다) */
	wordStartOnly?: boolean;
};

/** 호스트·이름 같은 낱말: host1.example 이 host1.example.com 의 일부로 바뀌지 않게 */
export const WORD: Boundary = { before: '[\\w.-]', after: '[\\w-]|\\.[\\w]' };

/** map 의 값을 긴 것부터 찾아 바꾸는 함수. 바꿀 게 없으면 그대로 돌려주는 함수 */
export function replacer(map: Map<string, string>, b: Boundary = WORD): (s: string) => string {
	if (!map.size) return (s) => s;
	const keys = [...map.keys()].sort((x, y) => y.length - x.length);
	const alt = keys.map((k) => (b.wordStartOnly && !/^\w/.test(k) ? escapeRe(k) : `(?<!${b.before})${escapeRe(k)}(?!${b.after})`));
	const re = new RegExp(alt.join('|'), 'g');
	return (s) => s.replace(re, (x) => map.get(x) ?? x);
}
