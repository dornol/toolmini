// 이모지 찾기(한국어·영어 이름·키워드·초성·코드 포인트)와 글자 정보: 코드 포인트, UTF-8·UTF-16 바이트, 언어마다 길이(JS·Java·Python·MySQL·글자 수),
// MySQL utf8(mb3) 에 들어가는지, JS·Java·Kotlin·Python·C#·HTML·CSS·URL 이스케이프.
// 길이·바이트·이스케이프는 Java 21·Python 3.13·MySQL 8.4 에서 실제로 잰 것과 맞춘다 (tests/fixtures/emoji)
import { choseong } from './text.js';

export type Emoji = { e: string; group: string; sub: string; ko: string; koKw: string[]; en: string; enKw: string[]; version: string; tone: string };
export const TONES = [
	{ id: '', label: '기본', mod: '' },
	{ id: '1F3FB', label: '밝은 피부', mod: '\u{1F3FB}' },
	{ id: '1F3FC', label: '약간 밝은', mod: '\u{1F3FC}' },
	{ id: '1F3FD', label: '중간', mod: '\u{1F3FD}' },
	{ id: '1F3FE', label: '약간 어두운', mod: '\u{1F3FE}' },
	{ id: '1F3FF', label: '어두운', mod: '\u{1F3FF}' }
];
export const GROUP_KO: Record<string, string> = {
	'Smileys & Emotion': '표정·감정',
	'People & Body': '사람·몸',
	'Animals & Nature': '동물·자연',
	'Food & Drink': '음식',
	'Travel & Places': '여행·장소',
	Activities: '활동',
	Objects: '물건',
	Symbols: '기호',
	Flags: '깃발'
};

let data: Promise<{ list: Emoji[]; version: string; groups: string[] }> | null = null;
/** emoji-data.ts(약 280KB, gzip 90KB)를 처음 찾을 때 불러온다 */
export function loadEmoji() {
	data ??= import('./emoji-data.js').then((d) => ({
		version: d.EMOJI_VERSION,
		groups: d.GROUPS,
		list: d.EMOJI.map(([e, g, s, ko, koKw, en, enKw, version, tone]) => ({ e, group: d.GROUPS[g], sub: d.SUBGROUPS[s], ko, koKw: koKw ? koKw.split('|') : [], en, enKw: enKw ? enKw.split('|') : [], version, tone }))
	}));
	return data;
}

export const withTone = (x: Emoji, mod: string) => (mod && x.tone ? x.tone.replace(/~/g, mod) : x.e);

/** 찾기: 이름이 같으면 먼저, 이름에 들면 다음, 키워드·초성·코드 포인트 */
export function search(list: Emoji[], q: string, limit = 200): Emoji[] {
	const s = q.trim().toLowerCase();
	if (!s) return list.slice(0, limit);
	const cp = /^(?:u\+|\\u\{?|0x)?([0-9a-f]{4,6})\}?$/i.exec(s);
	const isCho = /^[ㄱ-ㅎ]+$/.test(s);
	const scored: [number, Emoji][] = [];
	for (const x of list) {
		let sc = 0;
		const ko = x.ko.toLowerCase();
		const en = x.en.toLowerCase();
		if (ko === s || en === s) sc = 100;
		else if (ko.startsWith(s) || en.startsWith(s)) sc = 80;
		else if (ko.includes(s) || en.includes(s)) sc = 60;
		else if (x.koKw.some((k) => k === s) || x.enKw.some((k) => k.toLowerCase() === s)) sc = 55;
		else if (x.koKw.some((k) => k.includes(s)) || x.enKw.some((k) => k.toLowerCase().includes(s))) sc = 40;
		else if (isCho && (choseong(x.ko).replace(/\s/g, '').includes(s) || x.koKw.some((k) => choseong(k).replace(/\s/g, '').startsWith(s)))) sc = 30;
		else if (cp && [...x.e].some((c) => c.codePointAt(0) === parseInt(cp[1], 16))) sc = 50;
		else if (x.e === q.trim()) sc = 100;
		if (sc) scored.push([sc, x]);
	}
	return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map((x) => x[1]);
}

// ── 글자 정보 ──
export type CharInfo = {
	text: string;
	codePoints: number[];
	utf8: number[];
	utf16: number[];
	graphemes: number;
	lengths: { label: string; value: number; note?: string }[];
	mysqlUtf8mb3: boolean;
	escapes: { label: string; value: string }[];
};

const hex = (n: number, w = 4) => n.toString(16).toUpperCase().padStart(w, '0');

export function graphemeCount(s: string): number {
	return [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(s)].length;
}

export function charInfo(text: string): CharInfo {
	const codePoints = [...text].map((c) => c.codePointAt(0)!);
	const utf8 = [...new TextEncoder().encode(text)];
	const utf16 = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
	const graphemes = graphemeCount(text);
	const mysqlUtf8mb3 = codePoints.every((c) => c <= 0xffff);
	const u16esc = utf16.map((u) => `\\u${hex(u)}`).join('');
	const escapes = [
		{ label: 'JavaScript·TypeScript', value: codePoints.map((c) => (c < 0x80 && c >= 0x20 && c !== 0x5c && c !== 0x22 ? String.fromCodePoint(c) : `\\u{${hex(c, 1)}}`)).join('') },
		{ label: 'Java·Kotlin (UTF-16)', value: utf16.map((u) => (u < 0x80 && u >= 0x20 && u !== 0x5c && u !== 0x22 ? String.fromCharCode(u) : `\\u${hex(u)}`)).join('') },
		{ label: 'Python·C# (\\U)', value: codePoints.map((c) => (c < 0x80 && c >= 0x20 && c !== 0x5c && c !== 0x22 ? String.fromCodePoint(c) : c > 0xffff ? `\\U${hex(c, 8)}` : `\\u${hex(c)}`)).join('') },
		{ label: 'HTML', value: codePoints.map((c) => (c < 0x80 && /[\w ]/.test(String.fromCodePoint(c)) ? String.fromCodePoint(c) : `&#x${hex(c, 1)};`)).join('') },
		{ label: 'CSS content', value: codePoints.map((c) => `\\${hex(c, 1)}`).join(' ').replace(/ (?=\\)/g, ' ') },
		{ label: 'URL (퍼센트)', value: encodeURIComponent(text) },
		{ label: 'UTF-16 \\u (JSON)', value: u16esc }
	];
	const lengths = [
		{ label: '보이는 글자 (grapheme)', value: graphemes, note: 'Intl.Segmenter · Java BreakIterator · Python regex \\X' },
		{ label: 'JS .length · Java length()', value: text.length, note: 'UTF-16 코드 단위' },
		{ label: 'Python len() · Java codePointCount', value: codePoints.length, note: '코드 포인트' },
		{ label: 'MySQL CHAR_LENGTH (utf8mb4)', value: codePoints.length, note: 'VARCHAR(n) 의 n 이 세는 것' },
		{ label: 'UTF-8 바이트 (MySQL LENGTH)', value: utf8.length },
		{ label: 'UTF-16 바이트', value: utf16.length * 2 }
	];
	return { text, codePoints, utf8, utf16, graphemes, lengths, mysqlUtf8mb3, escapes };
}

export const cpLabel = (c: number) => `U+${hex(c)}`;
export const NAMED: Record<number, string> = {
	0x200d: 'ZWJ (잇는 글자)',
	0xfe0f: 'VS16 (이모지로 그려라)',
	0xfe0e: 'VS15 (글자로 그려라)',
	0x20e3: '키캡 테두리',
	0x1f3fb: '피부색 1-2',
	0x1f3fc: '피부색 3',
	0x1f3fd: '피부색 4',
	0x1f3fe: '피부색 5',
	0x1f3ff: '피부색 6',
	0xe007f: '태그 끝'
};
