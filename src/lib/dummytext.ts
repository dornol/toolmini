// 더미 글 (/fakedata 의 "더미 글" 칸): Lorem ipsum·한글 문장으로 문단·문장·단어·글자 수·바이트 수를 맞춘 글.
// 바이트는 UTF-8 이나 EUC-KR(CP949, MySQL euckr·Oracle KO16MSWIN949 컬럼) 기준으로 센다.
import { makeRng, LOREM, sentenceKo, int, pick, type Rng } from './fakedata';
import { toBytes } from './url';

export type Lang = 'lorem' | 'ko';
export type Unit = 'paragraphs' | 'sentences' | 'words' | 'chars' | 'bytes-utf8' | 'bytes-euckr';
export type DummyOpts = { lang: Lang; unit: Unit; count: number; classic: boolean; html: boolean; seed: string };

const CLASSIC = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.';

function loremSentence(r: Rng): string {
	const n = int(r, 6, 14);
	const words = Array.from({ length: n }, () => pick(r, LOREM));
	if (n > 8 && r() < 0.5) words[int(r, 2, n - 3)] += ',';
	const s = words.join(' ');
	return s[0].toUpperCase() + s.slice(1) + '.';
}
const sentence = (r: Rng, lang: Lang) => (lang === 'ko' ? sentenceKo(r) : loremSentence(r));

export const byteLength = (s: string, unit: 'bytes-utf8' | 'bytes-euckr') => (unit === 'bytes-utf8' ? new TextEncoder().encode(s).length : toBytes(s, 'cp949').bytes.length);

/** 글자(코드 포인트)나 바이트 수에 맞춰 자른다. 글자 하나를 반만 넣지 않는다 */
function cutTo(s: string, unit: Unit, n: number): string {
	if (unit === 'chars') return [...s].slice(0, n).join('');
	let out = '';
	let used = 0;
	for (const ch of s) {
		const b = byteLength(ch, unit as 'bytes-utf8' | 'bytes-euckr');
		if (used + b > n) break;
		out += ch;
		used += b;
	}
	return out;
}

export function dummyText(o: DummyOpts): string {
	const r = makeRng(o.seed);
	const count = Math.max(0, Math.min(o.unit.startsWith('bytes') || o.unit === 'chars' ? 1_000_000 : 10_000, Math.floor(o.count)));
	const first = () => (o.classic && o.lang === 'lorem' ? CLASSIC : sentence(r, o.lang));
	if (o.unit === 'paragraphs') {
		const ps = Array.from({ length: count }, (_, i) => {
			const n = int(r, 3, 6);
			return Array.from({ length: n }, (_, j) => (i === 0 && j === 0 ? first() : sentence(r, o.lang))).join(' ');
		});
		return o.html ? ps.map((p) => `<p>${p}</p>`).join('\n') : ps.join('\n\n');
	}
	if (o.unit === 'sentences') return Array.from({ length: count }, (_, i) => (i === 0 ? first() : sentence(r, o.lang))).join(' ');
	if (o.unit === 'words') {
		const words: string[] = [];
		let i = 0;
		while (words.length < count) words.push(...(i++ === 0 ? first() : sentence(r, o.lang)).replace(/[.,]/g, '').split(' '));
		const s = words.slice(0, count).join(' ');
		return o.lang === 'lorem' && s ? s[0].toUpperCase() + s.slice(1) : s;
	}
	// 글자·바이트: 문장을 이어 붙이고 정확히 자른다 (끝이 공백이면 다음 글자로 채움)
	let s = '';
	const size = (x: string) => (o.unit === 'chars' ? [...x].length : byteLength(x, o.unit as 'bytes-utf8' | 'bytes-euckr'));
	let i = 0;
	while (size(s) < count) s += (s ? ' ' : '') + (i++ === 0 ? first() : sentence(r, o.lang));
	let out = cutTo(s, o.unit, count);
	if (out.endsWith(' ')) out = out.slice(0, -1) + (o.lang === 'ko' ? '.' : 'x');
	// 한글은 2·3바이트라 모자랄 수 있다: 1바이트 . 으로 채워 딱 맞춘다
	while (size(out) < count) out += '.';
	return out;
}

/** 글자·단어·바이트 세기 (결과 밑에 보여 줌) */
export function measure(s: string) {
	return { chars: [...s].length, words: s.trim() ? s.trim().split(/\s+/).length : 0, utf8: byteLength(s, 'bytes-utf8'), euckr: byteLength(s, 'bytes-euckr'), lines: s ? s.split('\n').length : 0 };
}
