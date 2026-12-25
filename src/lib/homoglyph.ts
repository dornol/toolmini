// 눈으로는 라틴 문자와 똑같아 보이는 다른 문자(키릴 а·그리스 ο·아르메니아 օ, 전각 ａ·수학 굵은 𝐚) 찾기.
// 한 단어 안에 라틴과 키릴·그리스가 섞였거나, 라틴 글 속에서 단어 전체가 라틴처럼 보이는 키릴 문자로 된 경우,
// 전각·수학 글자처럼 NFKC 로 라틴이 되는 문자를 짚는다. 한글과 라틴이 섞인 것은 정상으로 본다.
// 참고: Unicode TR39 confusables.txt(17.0) 중 라틴 소문자·대문자와 거의 같은 모양만 손으로 골랐다 (빼 둔 것과 까닭은 tests/unit/homoglyph-ref.test.mjs).
// Ԛ(키릴 QA)는 confusables 에 없고 κ 는 ĸ(kra)로 가지만, 둘 다 라틴 Q·k 와 똑같이 보여 넣었다.
import { punycodeDecode } from './url';

/** 라틴처럼 보이는 문자 → 그 라틴 문자 */
export const CONFUSABLE: Record<string, string> = {
	// 키릴 소문자
	а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', ѕ: 's', і: 'i', ј: 'j', ԁ: 'd', ԛ: 'q', ԝ: 'w', һ: 'h', ӏ: 'l', ү: 'y', ѵ: 'v', ѡ: 'w', ҽ: 'e', ꙇ: 'i',
	// 키릴 대문자
	А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', Ѕ: 'S', І: 'I', Ј: 'J', Ԛ: 'Q', Ԝ: 'W', Ү: 'Y', Ӏ: 'I', У: 'Y', Ѵ: 'V', Ԍ: 'G',
	// 그리스
	ο: 'o', ν: 'v', ι: 'i', α: 'a', ρ: 'p', κ: 'k', υ: 'u', ϲ: 'c', ϳ: 'j',
	Α: 'A', Β: 'B', Ε: 'E', Ζ: 'Z', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X', Ϲ: 'C', Ϳ: 'J', ϒ: 'Y', Ϻ: 'M', Ϝ: 'F',
	// 아르메니아
	օ: 'o', ս: 'u', հ: 'h', ո: 'n', ց: 'g', ք: 'f', ա: 'w', գ: 'q', զ: 'q', ռ: 'n', Օ: 'O', Ս: 'U', Տ: 'S',
	// 라틴 확장 (같은 라틴이지만 다른 글자)
	ı: 'i', ɑ: 'a', ɩ: 'i', ʏ: 'y', ɡ: 'g',
	// 체로키
	ꮃ: 'w'
};

export type Script = 'Latin' | 'Cyrillic' | 'Greek' | 'Armenian' | 'Hangul' | 'Han' | 'Other' | 'Common';
export function scriptOf(ch: string): Script {
	if (/\p{Script=Latin}/u.test(ch)) return 'Latin';
	if (/\p{Script=Cyrillic}/u.test(ch)) return 'Cyrillic';
	if (/\p{Script=Greek}/u.test(ch)) return 'Greek';
	if (/\p{Script=Armenian}/u.test(ch)) return 'Armenian';
	if (/\p{Script=Hangul}/u.test(ch)) return 'Hangul';
	if (/\p{Script=Han}/u.test(ch)) return 'Han';
	if (/\p{L}/u.test(ch)) return 'Other';
	return 'Common';
}
export const SCRIPT_KO: Record<Script, string> = { Latin: '라틴', Cyrillic: '키릴', Greek: '그리스', Armenian: '아르메니아', Hangul: '한글', Han: '한자', Other: '기타 문자', Common: '공통' };

/** 전각·수학 글자처럼 NFKC 로 ASCII 영숫자가 되는 문자 */
function compat(ch: string): string | null {
	if (/^[\x20-\x7e]$/.test(ch)) return null;
	const n = ch.normalize('NFKC');
	return n !== ch && /^[A-Za-z0-9]+$/.test(n) ? n : null;
}

export type Odd = { ch: string; cp: number; script: Script; looks: string; why: 'confusable' | 'compat' };
export type Hit = {
	token: string;
	/** 줄·칸은 1부터, index 는 코드 유닛 기준 */
	line: number;
	col: number;
	index: number;
	kind: 'mixed' | 'whole' | 'compat';
	level: 'danger' | 'warn';
	skeleton: string;
	scripts: Script[];
	chars: Odd[];
	/** xn-- 도메인을 풀어서 찾은 것 */
	punycode?: string;
};

const TOKEN = /[\p{L}\p{M}\p{N}_$-]+/gu;
const LOOKALIKE_SCRIPTS: Script[] = ['Cyrillic', 'Greek', 'Armenian'];

function checkToken(tok: string, latinContext: boolean): Omit<Hit, 'line' | 'col' | 'index'> | null {
	const chars = [...tok];
	const scripts = new Set<Script>();
	const odd: Odd[] = [];
	for (const ch of chars) {
		const s = scriptOf(ch);
		if (s !== 'Common') scripts.add(s);
		const c = compat(ch);
		if (c) odd.push({ ch, cp: ch.codePointAt(0)!, script: s, looks: c, why: 'compat' });
		else if (CONFUSABLE[ch] && (s !== 'Latin' || /[ıɑɩʏɡ]/.test(ch))) odd.push({ ch, cp: ch.codePointAt(0)!, script: s, looks: CONFUSABLE[ch], why: 'confusable' });
	}
	if (!odd.length) return null;
	const skeleton = chars.map((ch) => compat(ch) ?? CONFUSABLE[ch] ?? ch).join('');
	const foreign = [...scripts].filter((s) => LOOKALIKE_SCRIPTS.includes(s));
	const conf = odd.filter((o) => o.why === 'confusable');
	const base = { token: tok, skeleton, scripts: [...scripts], chars: odd };
	if (conf.length && scripts.has('Latin') && foreign.length) return { ...base, kind: 'mixed', level: 'danger' };
	// 점 없는 ı 같은 라틴 확장 글자: 터키어 등에선 정상이라 주의로만
	if (conf.length && scripts.has('Latin') && conf.every((o) => o.script === 'Latin') && /[\x00-\x7f]/.test(tok)) return { ...base, kind: 'mixed', level: 'warn' };
	if (conf.length && foreign.length && !scripts.has('Latin')) {
		// 단어 전체가 키릴·그리스인데 모든 글자가 라틴처럼 보임 → 라틴 글 속에 있을 때만 의심
		const letters = chars.filter((ch) => /\p{L}/u.test(ch));
		if (latinContext && letters.length >= 2 && letters.every((ch) => CONFUSABLE[ch])) return { ...base, kind: 'whole', level: 'danger' };
		return null;
	}
	if (odd.some((o) => o.why === 'compat')) return { ...base, kind: 'compat', level: 'warn' };
	return null;
}

export type Report = { hits: Hit[]; scripts: Record<string, number>; punycode: { host: string; unicode: string; hits: Hit[] }[] };

const XN_HOST = /\b(?:[a-z0-9-]+\.)*xn--[a-z0-9-]+(?:\.[a-z0-9-]+)*/gi;
/**
 * text.matchAll(XN_HOST) 와 같은 결과. 다만 xn-- 가 든 [a-z0-9.-] 덩어리에서만 찾는다: 결과는 모두 그 글자로만 되어 있고 xn-- 를 품으니
 * 덩어리를 벗어나지 않는다. 글 전체에 돌리면 xn-- 없는 긴 낱말(점·하이픈 이은 글)에서 자리마다 끝까지 훑어 10만 자에 수 초가 걸렸다.
 * 덩어리 앞 글자 하나를 같이 넣어 \b 가 그 글자를 보게 한다
 */
export function* xnHosts(text: string): Generator<RegExpExecArray> {
	// 덩어리 찾기도 정규식([a-z0-9.-]*xn--)으로 하면 같은 까닭으로 제곱이라, xn-- 자리에서 양옆으로 손으로 넓힌다
	// 영문만 낮춘다: toLowerCase 는 İ 같은 글자의 길이를 바꿔 자리가 어긋난다
	const lower = text.replace(/[A-Z]/g, (c) => c.toLowerCase());
	const inRun = (c: string) => /[a-z0-9.-]/i.test(c);
	let end = 0;
	for (let i = lower.indexOf('xn--'); i >= 0; i = lower.indexOf('xn--', end)) {
		let l = i;
		while (l > end && inRun(text[l - 1])) l--;
		let r = i + 4;
		while (r < text.length && inRun(text[r])) r++;
		end = r;
		const l0 = l > 0 ? l - 1 : 0;
		const re = new RegExp(XN_HOST.source, 'gi');
		const w = text.slice(l0, r);
		re.lastIndex = l - l0;
		for (let m = re.exec(w); m; m = re.exec(w)) {
			m.index += l0;
			yield m;
		}
	}
}

export function analyze(text: string): Report {
	const scripts: Record<string, number> = {};
	let latinLetters = 0,
		lookLetters = 0;
	for (const ch of text) {
		const s = scriptOf(ch);
		if (s === 'Common') continue;
		scripts[s] = (scripts[s] ?? 0) + 1;
		if (s === 'Latin') latinLetters++;
		if (LOOKALIKE_SCRIPTS.includes(s)) lookLetters++;
	}
	// 라틴이 대부분인 글이면 통째로 키릴인 단어도 의심
	const latinContext = latinLetters > 0 && latinLetters >= lookLetters;
	const hits: Hit[] = [];
	const lineStarts = [0];
	for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
	const pos = (idx: number) => {
		let lo = 0,
			hi = lineStarts.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (lineStarts[mid] <= idx) lo = mid;
			else hi = mid - 1;
		}
		return { line: lo + 1, col: idx - lineStarts[lo] + 1 };
	};
	for (const m of text.matchAll(TOKEN)) {
		const r = checkToken(m[0], latinContext);
		if (r) hits.push({ ...r, ...pos(m.index!), index: m.index! });
	}
	// xn-- 도메인: 풀어서 다시 본다 (IDN 동형 이의어 공격)
	const punycode: Report['punycode'] = [];
	for (const m of xnHosts(text)) {
		const host = m[0];
		let unicode: string;
		try {
			unicode = host
				.split('.')
				.map((l) => (/^xn--/i.test(l) ? punycodeDecode(l.slice(4).toLowerCase()) : l))
				.join('.');
		} catch {
			continue;
		}
		const sub: Hit[] = [];
		for (const t of unicode.matchAll(TOKEN)) {
			const r = checkToken(t[0], true);
			if (r) sub.push({ ...r, ...pos(m.index!), index: m.index!, punycode: host });
		}
		punycode.push({ host, unicode, hits: sub });
	}
	return { hits, scripts, punycode };
}

/** 짚은 단어만 라틴 문자로 바꾼다 (정상적인 러시아어·그리스어 문장은 그대로) */
export function fixLatin(text: string, hits: Hit[]): string {
	let out = '';
	let last = 0;
	for (const h of [...hits].sort((a, b) => a.index - b.index)) {
		if (h.index < last) continue;
		out += text.slice(last, h.index) + h.skeleton;
		last = h.index + h.token.length;
	}
	return out + text.slice(last);
}
