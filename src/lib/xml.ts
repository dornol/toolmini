// 작은 XML 읽개: 잘 짜인 XML(OOXML·pom.xml 등)을 요소 나무로. 네임스페이스는 접두어를 이름에 그대로 둔다.
export type El = { name: string; attrs: Record<string, string>; kids: (El | string)[] };
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const unescape = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e] ?? m)));

export function parseXml(xml: string): El {
	const root: El = { name: '#root', attrs: {}, kids: [] };
	const stack = [root];
	const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
	for (const m of xml.matchAll(re)) {
		const top = stack[stack.length - 1];
		if (m[1] !== undefined) top.kids.push(m[1]);
		else if (m[2]) {
			// 닫는 태그: 짝이 맞는 곳까지 올라간다
			const i = stack.findLastIndex((e) => e.name === m[2]);
			if (i > 0) stack.length = i;
		} else if (m[3]) {
			const attrs: Record<string, string> = {};
			for (const a of (m[4] ?? '').matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unescape(a[2] ?? a[3] ?? '');
			const el: El = { name: m[3], attrs, kids: [] };
			top.kids.push(el);
			if (!m[5]) stack.push(el);
		} else if (m[6] !== undefined && stack.length > 1) top.kids.push(unescape(m[6]));
	}
	return root;
}
export const els = (e: El | undefined) => (e?.kids.filter((k): k is El => typeof k !== 'string') ?? []);
export const child = (e: El | undefined, name: string) => els(e).find((k) => k.name === name);
export const children = (e: El | undefined, name: string) => els(e).filter((k) => k.name === name);
/** 깊이 우선으로 이름이 맞는 첫 자손 */
export function find(e: El | undefined, name: string): El | undefined {
	for (const k of els(e)) {
		if (k.name === name) return k;
		const f = find(k, name);
		if (f) return f;
	}
}
export const textIn = (e: El): string => e.kids.map((k) => (typeof k === 'string' ? k : textIn(k))).join('');
