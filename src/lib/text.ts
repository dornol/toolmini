/** 문자열 도구: 대소문자 형식, 길이·바이트, 유니코드 검사, 한글 자모 */

// ── 대소문자 형식 ──

/** 식별자·문장을 단어로 나눈다. userID → user, ID / HTTPServer → HTTP, Server / v2Api → v2, Api */
export function words(s: string): string[] {
	return s
		.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
		.replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

export type CaseKey = 'camel' | 'pascal' | 'snake' | 'constant' | 'kebab' | 'train' | 'dot' | 'title' | 'sentence' | 'lower' | 'upper';
export const CASES: { key: CaseKey; label: string; hint: string; fn: (w: string[]) => string }[] = [
	{ key: 'camel', label: 'camelCase', hint: 'Java·JS 변수, 메서드', fn: (w) => w.map((x, i) => (i ? cap(x) : x.toLowerCase())).join('') },
	{ key: 'pascal', label: 'PascalCase', hint: '클래스, 타입', fn: (w) => w.map(cap).join('') },
	{ key: 'snake', label: 'snake_case', hint: 'DB 컬럼, Python', fn: (w) => w.map((x) => x.toLowerCase()).join('_') },
	{ key: 'constant', label: 'CONSTANT_CASE', hint: '상수, enum, 환경변수', fn: (w) => w.map((x) => x.toUpperCase()).join('_') },
	{ key: 'kebab', label: 'kebab-case', hint: 'URL, CSS, 설정 키', fn: (w) => w.map((x) => x.toLowerCase()).join('-') },
	{ key: 'train', label: 'Train-Case', hint: 'HTTP 헤더', fn: (w) => w.map(cap).join('-') },
	{ key: 'dot', label: 'dot.case', hint: 'properties 키, 패키지', fn: (w) => w.map((x) => x.toLowerCase()).join('.') },
	{ key: 'title', label: 'Title Case', hint: '제목', fn: (w) => w.map(cap).join(' ') },
	{ key: 'sentence', label: 'Sentence case', hint: '문장', fn: (w) => w.map((x, i) => (i ? x.toLowerCase() : cap(x))).join(' ') },
	{ key: 'lower', label: 'lower case', hint: '', fn: (w) => w.map((x) => x.toLowerCase()).join(' ') },
	{ key: 'upper', label: 'UPPER CASE', hint: '', fn: (w) => w.map((x) => x.toUpperCase()).join(' ') }
];

/** 여러 줄이면 줄마다 변환 */
export function convertCase(s: string, key: CaseKey): string {
	const c = CASES.find((x) => x.key === key)!;
	return s
		.split('\n')
		.map((line) => (line.trim() ? c.fn(words(line)) : line))
		.join('\n');
}

/** 앞 n줄 (줄바꿈 n개 앞까지, 전체를 쪼개지 않고) */
export function headLines(s: string, n: number): string {
	let i = -1;
	for (let k = 0; k < n; k++) {
		i = s.indexOf('\n', i + 1);
		if (i < 0) return s;
	}
	return s.slice(0, i);
}

// ── 길이 ──

let segmenter: Intl.Segmenter | null = null;
export function graphemes(s: string): number {
	segmenter ??= new Intl.Segmenter('ko', { granularity: 'grapheme' });
	let n = 0;
	for (const _ of segmenter.segment(s)) n++;
	return n;
}
export const codePoints = (s: string) => [...s].length;
export const utf8Length = (s: string) => new TextEncoder().encode(s).length;
export const hasSupplementary = (s: string) => /[\u{10000}-\u{10FFFF}]/u.test(s);

export type Measure = 'codepoint' | 'utf16' | 'utf8' | 'cp949';

/** 한도 안에 들어가도록 자른다. 코드 포인트(서로게이트 쌍)를 쪼개지 않는다 */
export function truncate(s: string, limit: number, measure: (ch: string) => number): string {
	let used = 0,
		out = '';
	for (const ch of s) {
		const n = measure(ch);
		if (used + n > limit) break;
		used += n;
		out += ch;
	}
	return out;
}

// ── 유니코드 검사 ──

export type Special = { cp: number; name: string; level: 'danger' | 'warn' | 'info' };

/** 눈에 보이지 않거나 다른 문자로 착각하기 쉬운 문자 */
export function specialChar(cp: number): Special | null {
	const S = (name: string, level: Special['level'] = 'warn'): Special => ({ cp, name, level });
	if (cp === 0x09 || cp === 0x0a) return null;
	if (cp === 0x0d) return S('CR (캐리지 리턴)', 'info');
	if (cp < 0x20 || cp === 0x7f || (cp >= 0x80 && cp < 0xa0)) return S('제어 문자', 'danger');
	switch (cp) {
		case 0x00a0:
			return S('줄바꿈 없는 공백 (NBSP)');
		case 0x00ad:
			return S('소프트 하이픈');
		case 0x034f:
			return S('결합 문자 연결자 (CGJ)');
		case 0x061c:
			return S('아랍 문자 표시 (ALM)', 'danger');
		case 0x115f:
		case 0x1160:
			return S('한글 채움 문자 (조합형)', 'danger');
		case 0x3164:
			return S('한글 채움 문자 (ㅤ, 투명 닉네임에 쓰임)', 'danger');
		case 0xffa0:
			return S('반각 한글 채움 문자', 'danger');
		case 0x180e:
			return S('몽골 모음 구분자');
		case 0x200b:
			return S('폭 없는 공백 (ZWSP)', 'danger');
		case 0x200c:
			return S('폭 없는 비결합자 (ZWNJ)');
		case 0x200d:
			return S('폭 없는 결합자 (ZWJ, 이모지 조합에도 쓰임)', 'info');
		case 0x200e:
		case 0x200f:
			return S(cp === 0x200e ? '왼→오 표시 (LRM)' : '오→왼 표시 (RLM)', 'danger');
		case 0x2028:
			return S('줄 구분자 (LS) — JS 문자열 리터럴을 깨뜨릴 수 있음', 'danger');
		case 0x2029:
			return S('문단 구분자 (PS)', 'danger');
		case 0x202f:
			return S('좁은 줄바꿈 없는 공백');
		case 0x205f:
			return S('수학용 중간 공백');
		case 0x2060:
			return S('단어 결합자 (WJ)', 'danger');
		case 0x3000:
			return S('전각 공백', 'warn');
		case 0xfeff:
			return S('BOM / 폭 없는 줄바꿈 없는 공백', 'danger');
		case 0xfffd:
			return S('대체 문자 (인코딩이 깨진 흔적)', 'danger');
	}
	if (cp >= 0x2000 && cp <= 0x200a) return S('여러 폭의 공백');
	if (cp >= 0x202a && cp <= 0x202e) return S('양방향 텍스트 제어 (Trojan Source에 악용)', 'danger');
	if (cp >= 0x2066 && cp <= 0x2069) return S('양방향 격리 제어 (Trojan Source에 악용)', 'danger');
	if (cp >= 0x2061 && cp <= 0x2064) return S('보이지 않는 수학 연산자', 'danger');
	if (cp >= 0xfe00 && cp <= 0xfe0f) return S('변형 선택자 (이모지 표시 방식)', 'info');
	if (cp >= 0xfff9 && cp <= 0xfffb) return S('행간 주석 제어', 'danger');
	if (cp >= 0xe0000 && cp <= 0xe007f) return S('태그 문자 (숨은 텍스트에 악용)', 'danger');
	if (cp >= 0xe000 && cp <= 0xf8ff) return S('사용자 정의 영역 (PUA)', 'info');
	return null;
}

export type Found = Special & { index: number; count: number };

/** 특수 문자 목록 (같은 문자는 처음 위치와 개수로 묶는다). index는 코드 포인트 기준 */
export function findSpecial(s: string): Found[] {
	const map = new Map<number, Found>();
	let i = 0;
	for (const ch of s) {
		const cp = ch.codePointAt(0)!;
		const sp = specialChar(cp);
		if (sp) {
			const f = map.get(cp);
			if (f) f.count++;
			else map.set(cp, { ...sp, index: i, count: 1 });
		}
		i++;
	}
	// CR은 CRLF로만 쓰였으면 알릴 필요가 적다 → 줄바꿈 종류는 따로 보여준다
	return [...map.values()].sort((a, b) => a.index - b.index);
}

export function lineEndings(s: string) {
	const crlf = (s.match(/\r\n/g) ?? []).length;
	const cr = (s.match(/\r(?!\n)/g) ?? []).length;
	const lf = (s.match(/(?<!\r)\n/g) ?? []).length;
	return { crlf, cr, lf };
}

const SPACE_LIKE = /[  -   　]/g;
const INVISIBLE = /[­͏؜ᅟᅠㅤﾠ᠎​‌‎‏‪-‮⁠-⁤⁦-⁩﻿￹-￻]|[\u{e0000}-\u{e007f}]/gu;

/** 보이지 않는 문자를 지우고 특수 공백을 일반 공백으로. ZWJ·변형 선택자(이모지 조합)는 남긴다 */
export function clean(s: string, opts: { spaces: boolean; invisible: boolean; lf: boolean }): string {
	let out = s;
	if (opts.invisible) out = out.replace(INVISIBLE, '');
	if (opts.spaces) out = out.replace(SPACE_LIKE, ' ');
	if (opts.lf) out = out.replace(/\r\n?/g, '\n');
	return out;
}

/** 조합형(NFD) 한글 자모가 들어 있는지 — macOS 파일명에서 자주 생긴다 */
export const conjoiningJamo = (s: string) => (s.match(/[ᄀ-ᇿꥠ-꥿ힰ-퟿]/g) ?? []).length;

export type CharInfo = { ch: string; cp: number; utf8: string; utf16: string; java: string; html: string; kind: string; special: Special | null };

function kindOf(ch: string, cp: number): string {
	if (cp >= 0xac00 && cp <= 0xd7a3) return '한글 음절';
	if ((cp >= 0x1100 && cp <= 0x11ff) || (cp >= 0xa960 && cp <= 0xa97f) || (cp >= 0xd7b0 && cp <= 0xd7ff)) return '한글 자모 (조합형)';
	if (cp >= 0x3131 && cp <= 0x318e) return '한글 호환 자모';
	if (/\p{Extended_Pictographic}/u.test(ch)) return '이모지·기호';
	if (/\p{Script=Han}/u.test(ch)) return '한자';
	if (/\p{Script=Hiragana}|\p{Script=Katakana}/u.test(ch)) return '일본 가나';
	if (/\p{Script=Cyrillic}/u.test(ch)) return '키릴 문자 (라틴 문자와 헷갈림 주의)';
	if (/\p{Script=Greek}/u.test(ch)) return '그리스 문자';
	if (/\p{Lu}|\p{Ll}/u.test(ch) && cp < 0x250) return '라틴 문자';
	if (/\p{N}/u.test(ch)) return cp >= 0xff10 && cp <= 0xff19 ? '전각 숫자' : '숫자';
	if (/\p{M}/u.test(ch)) return '결합 부호';
	if (cp >= 0xff01 && cp <= 0xff5e) return '전각 문자';
	if (/\p{Zs}/u.test(ch)) return '공백';
	if (/\p{P}/u.test(ch)) return '문장 부호';
	if (/\p{S}/u.test(ch)) return '기호';
	if (/\p{C}/u.test(ch)) return '제어·서식 문자';
	return '문자';
}

const hexs = (a: ArrayLike<number>, w: number) => Array.from(a, (b) => b.toString(16).toUpperCase().padStart(w, '0')).join(' ');

export function inspect(s: string, limit = 500): { list: CharInfo[]; total: number } {
	const list: CharInfo[] = [];
	let total = 0;
	for (const ch of s) {
		total++;
		if (list.length >= limit) continue;
		const cp = ch.codePointAt(0)!;
		const units = Array.from({ length: ch.length }, (_, i) => ch.charCodeAt(i));
		list.push({
			ch,
			cp,
			utf8: hexs(new TextEncoder().encode(ch), 2),
			utf16: hexs(units, 4),
			java: units.map((u) => '\\u' + u.toString(16).toUpperCase().padStart(4, '0')).join(''),
			html: `&#x${cp.toString(16).toUpperCase()};`,
			kind: kindOf(ch, cp),
			special: specialChar(cp)
		});
	}
	return { list, total };
}

export const codePointLabel = (cp: number) => 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');

// ── native2ascii (\uXXXX 이스케이프) ──

/** ASCII 밖의 문자를 \uXXXX로 (JDK native2ascii와 같은 대문자 표기). 서로게이트 쌍은 두 개로 */
export function toUnicodeEscapes(s: string): string {
	let out = '';
	for (let i = 0; i < s.length; i++) {
		const u = s.charCodeAt(i);
		out += u > 0x7f ? '\\u' + u.toString(16).toUpperCase().padStart(4, '0') : s[i];
	}
	return out;
}

/** \uXXXX, \u{...}(JS), \UXXXXXXXX(Python) 를 문자로. 잘못된 것은 그대로 둔다 */
export function fromUnicodeEscapes(s: string): string {
	return s
		.replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (m, h) => (parseInt(h, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(h, 16)) : m))
		.replace(/\\U([0-9a-fA-F]{8})/g, (m, h) => (parseInt(h, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(h, 16)) : m))
		.replace(/\\u+([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

// ── 한글 자모 ──

const SBASE = 0xac00,
	NV = 21,
	NT = 28;
/** 호환 자모 (ㄱ ㄲ ㄴ …) 표 */
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
const JONG = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
const SPLIT: Record<string, string> = {
	ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ',
	ㅘ: 'ㅗㅏ', ㅙ: 'ㅗㅐ', ㅚ: 'ㅗㅣ', ㅝ: 'ㅜㅓ', ㅞ: 'ㅜㅔ', ㅟ: 'ㅜㅣ', ㅢ: 'ㅡㅣ'
};
const JOIN: Record<string, string> = Object.fromEntries(Object.entries(SPLIT).map(([k, v]) => [v, k]));

const isSyllable = (c: number) => c >= SBASE && c < SBASE + 11172;

/** 음절을 호환 자모로. compound면 겹받침·이중 모음도 나눈다 (검색 색인용) */
export function decompose(s: string, compound = false): string {
	let out = '';
	for (const ch of s.normalize('NFC')) {
		const c = ch.codePointAt(0)!;
		if (!isSyllable(c)) {
			out += compound && SPLIT[ch] ? SPLIT[ch] : ch;
			continue;
		}
		const i = c - SBASE;
		const parts = [CHO[Math.floor(i / (NV * NT))], JUNG[Math.floor((i % (NV * NT)) / NT)], JONG[i % NT].trim()];
		out += compound ? parts.map((p) => SPLIT[p] ?? p).join('') : parts.join('');
	}
	return out;
}

/** 초성만 (초성 검색용). 한글 음절이 아닌 문자는 그대로 */
export function choseong(s: string): string {
	let out = '';
	for (const ch of s.normalize('NFC')) {
		const c = ch.codePointAt(0)!;
		out += isSyllable(c) ? CHO[Math.floor((c - SBASE) / (NV * NT))] : ch;
	}
	return out;
}

/** 호환 자모를 음절로 조합한다 (두벌식 입력기와 같은 규칙) */
export function compose(s: string): string {
	let out = '';
	let cho = -1,
		jung = '',
		jong = '';
	const flush = () => {
		if (cho >= 0 && jung) {
			const j = JUNG.indexOf(jung),
				t = jong ? JONG.indexOf(jong) : 0;
			out += String.fromCharCode(SBASE + (cho * NV + j) * NT + t);
		} else {
			if (cho >= 0) out += CHO[cho];
			out += jung + jong;
		}
		cho = -1;
		jung = '';
		jong = '';
	};
	for (const ch of s) {
		const isCons = CHO.includes(ch) || (JONG.includes(ch) && ch !== ' ');
		const isVowel = JUNG.includes(ch);
		if (isVowel) {
			if (jong) {
				// 받침이 다음 음절의 초성으로 넘어간다 (겹받침이면 뒤 자음만)
				const split = SPLIT[jong];
				const move = split ? split[1] : jong;
				const keep = split ? split[0] : '';
				const nextCho = CHO.indexOf(move);
				if (nextCho >= 0) {
					jong = keep;
					flush();
					cho = nextCho;
					jung = ch;
					continue;
				}
			}
			if (cho >= 0 && jung && !jong && JOIN[jung + ch]) {
				jung = JOIN[jung + ch];
				continue;
			}
			if (cho >= 0 && !jung) {
				jung = ch;
				continue;
			}
			flush();
			jung = ch;
			flush();
			continue;
		}
		if (isCons) {
			if (cho >= 0 && jung) {
				if (!jong && JONG.includes(ch)) {
					jong = ch;
					continue;
				}
				if (jong && JOIN[jong + ch] && JONG.includes(JOIN[jong + ch])) {
					jong = JOIN[jong + ch];
					continue;
				}
			}
			flush();
			const k = CHO.indexOf(ch);
			if (k >= 0) cho = k;
			else out += ch; // 초성으로 쓸 수 없는 겹자음 (ㄳ 등)
			continue;
		}
		flush();
		out += ch;
	}
	flush();
	return out;
}

// ── 한영 오타 (두벌식 자판) ──
const KEY_JAMO: Record<string, string> = {
	q: 'ㅂ', w: 'ㅈ', e: 'ㄷ', r: 'ㄱ', t: 'ㅅ', y: 'ㅛ', u: 'ㅕ', i: 'ㅑ', o: 'ㅐ', p: 'ㅔ',
	a: 'ㅁ', s: 'ㄴ', d: 'ㅇ', f: 'ㄹ', g: 'ㅎ', h: 'ㅗ', j: 'ㅓ', k: 'ㅏ', l: 'ㅣ',
	z: 'ㅋ', x: 'ㅌ', c: 'ㅊ', v: 'ㅍ', b: 'ㅠ', n: 'ㅜ', m: 'ㅡ',
	Q: 'ㅃ', W: 'ㅉ', E: 'ㄸ', R: 'ㄲ', T: 'ㅆ', O: 'ㅒ', P: 'ㅖ'
};
const JAMO_KEY: Record<string, string> = Object.fromEntries(Object.entries(KEY_JAMO).map(([k, v]) => [v, k]));

/** 영문 자판으로 친 한글을 되살린다: dkssudgktpdy → 안녕하세요 */
export function engToKor(s: string): string {
	let jamo = '';
	for (const ch of s) jamo += KEY_JAMO[ch] ?? KEY_JAMO[ch.toLowerCase()] ?? ch;
	return compose(jamo);
}

/** 한글을 영문 자판 키로: 안녕하세요 → dkssudgktpdy */
export function korToEng(s: string): string {
	let out = '';
	for (const ch of decompose(s, true)) out += JAMO_KEY[ch] ?? ch;
	return out;
}
