// CSV·엑셀(xlsx) 읽기와 변환. 외부 라이브러리 없이: xlsx 는 zip.ts 로 풀어 XML 몇 개만 읽는다.
// 정답 확인: tests/fixtures/csv/make.sh (openpyxl·LibreOffice 가 쓴 xlsx 와 openpyxl 이 읽은 값, LibreOffice 가 내보낸 CSV)
import { maxOf } from './utils';
import { isZip, listEntries, readText, type ZipEntry } from './zip';
import { isReserved, type ReservedDb } from './sql-reserved';

export type CellType = 's' | 'n' | 'b' | 'd' | 'e' | 'f' | '';
export type Table = {
	name: string;
	rows: string[][];
	/** xlsx 만: 셀 종류 (s 문자열·n 숫자·b 참거짓·d 날짜·e 오류·f 계산값 없는 수식) */
	types?: CellType[][];
	/** xlsx 만: 수식 원문 */
	formulas?: (string | undefined)[][];
	hidden?: boolean;
};
export type Book = { kind: 'csv' | 'xlsx'; tables: Table[]; encoding?: string; delimiter?: string; date1904?: boolean };
export class CsvError extends Error {}

// ── 바이트 → 글자 ──
export function decode(b: Uint8Array): { text: string; encoding: string } {
	if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: new TextDecoder('utf-8').decode(b.subarray(3)), encoding: 'UTF-8 (BOM)' };
	if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(b.subarray(2)), encoding: 'UTF-16LE (BOM)' };
	if (b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(b.subarray(2)), encoding: 'UTF-16BE (BOM)' };
	try {
		return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'UTF-8' };
	} catch {
		// 한국어 윈도우 엑셀이 저장한 CSV. TextDecoder 의 euc-kr 은 CP949(확장 완성형)까지 읽는다
		return { text: new TextDecoder('euc-kr').decode(b), encoding: 'CP949 (EUC-KR)' };
	}
}

// ── CSV ──
export function parseCsv(text: string, delim = ','): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let f = '';
	let q = false;
	let i = 0;
	const n = text.length;
	while (i < n) {
		const c = text[i];
		if (q) {
			if (c === '"') {
				if (text[i + 1] === '"') {
					f += '"';
					i += 2;
					continue;
				}
				q = false;
				i++;
				continue;
			}
			f += c;
			i++;
			continue;
		}
		if (c === '"' && f === '') {
			q = true;
			i++;
		} else if (c === delim) {
			row.push(f);
			f = '';
			i++;
		} else if (c === '\r' || c === '\n') {
			row.push(f);
			rows.push(row);
			row = [];
			f = '';
			i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
		} else {
			f += c;
			i++;
		}
	}
	if (f !== '' || row.length) {
		row.push(f);
		rows.push(row);
	}
	return rows;
}

/** 쉼표·탭·세미콜론·파이프 중 줄마다 칸 수가 가장 고르게 많은 것 */
/** 가장 흔한 값 (같으면 먼저 나온 것). 예전 sort+filter 는 행 수의 제곱이라 수만 줄에서 몇 초씩 걸렸다 */
function modeOf(xs: number[]): number {
	const freq = new Map<number, number>();
	for (const x of xs) freq.set(x, (freq.get(x) ?? 0) + 1);
	let mode = xs[0];
	for (const [x, k] of freq) if (k > freq.get(mode)!) mode = x;
	return mode;
}

export function sniffDelimiter(text: string): string {
	const sample = text.slice(0, 20000);
	let best = ',',
		bestScore = 0;
	for (const d of [',', '\t', ';', '|']) {
		const rows = parseCsv(sample, d).slice(0, 30);
		if (rows.length > 1 && !/[\r\n]$/.test(sample)) rows.pop(); // 잘린 마지막 줄
		const counts = rows.map((r) => r.length).filter((c) => c > 0);
		if (!counts.length) continue;
		const mode = modeOf(counts);
		if (mode < 2) continue;
		const score = (counts.filter((c) => c === mode).length / counts.length) * 10 + Math.min(mode, 50) / 50;
		if (score > bestScore) (best = d), (bestScore = score);
	}
	return best;
}

export function readCsv(b: Uint8Array | string, delimiter?: string): Book {
	const { text, encoding } = typeof b === 'string' ? { text: b, encoding: '' } : decode(b);
	const d = delimiter ?? sniffDelimiter(text);
	return { kind: 'csv', encoding, delimiter: d, tables: [{ name: 'CSV', rows: parseCsv(text, d) }] };
}

// ── xlsx ──
const unxml = (s: string) =>
	s
		.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e: string) =>
			e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]
		)
		.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const attrs = (s: string) => Object.fromEntries([...s.matchAll(/([\w:]+)="([^"]*)"/g)].map((m) => [m[1].replace(/^\w+:/, (p) => (p === 'r:' ? 'r:' : '')), unxml(m[2])]));
/** <t> 들만 이어 붙인다 (일본어 후리가나 rPh 는 뺌) */
const textOf = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)].map((m) => unxml(m[1] ?? '')).join('');

/** 표시 형식이 날짜·시각인지: 따옴표 글자·\ 글자·[색] 을 빼고 y m d h s 가 있으면 */
export function isDateFormat(code: string): 'date' | 'datetime' | 'time' | null {
	const c = code
		.replace(/"[^"]*"|\\.|\[(?![hms]+\])[^\]]*\]/gi, '')
		.toLowerCase()
		.split(';')[0];
	if (!/[ymdhs]/.test(c)) return null;
	const time = /[hs]/.test(c);
	const date = /[yd]/.test(c) || (/m/.test(c) && !time);
	return date && time ? 'datetime' : date ? 'date' : 'time';
}
export function serialToIso(v: number, kind: 'date' | 'datetime' | 'time', date1904 = false): string {
	let days = Math.floor(v);
	const secs = Math.round((v - days) * 86400);
	const extra = Math.floor(secs / 86400);
	days += extra;
	const s = secs - extra * 86400;
	const hms = `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
	if (kind === 'time') return hms;
	// 1900 체계: 엑셀은 1900-02-29 가 있다고 보므로 60 이상은 하루를 뺀다
	const base = date1904 ? Date.UTC(1904, 0, 1) : days >= 60 ? Date.UTC(1899, 11, 30) : Date.UTC(1899, 11, 31);
	const d = new Date(base + days * 86400000).toISOString().slice(0, 10);
	return kind === 'datetime' && (s || v % 1) ? `${d} ${hms}` : kind === 'datetime' ? `${d} 00:00:00` : d;
}

export function colIndex(ref: string): number {
	let n = 0;
	for (const ch of ref.replace(/\d+$/, '').toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
	return n - 1;
}
export const colName = (i: number) => {
	let s = '';
	for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
	return s;
};

export async function readXlsx(b: Uint8Array): Promise<Book> {
	if (!isZip(b)) throw new CsvError('xlsx(zip) 파일이 아닙니다');
	const entries = listEntries(b);
	const byName = new Map(entries.map((e) => [e.name.replace(/^\//, ''), e]));
	const read = async (name: string) => {
		const e: ZipEntry | undefined = byName.get(name);
		return e ? readText(b, e) : '';
	};
	const wb = await read('xl/workbook.xml');
	if (!wb) throw new CsvError(byName.has('word/document.xml') ? '워드(.docx) 파일입니다' : 'xl/workbook.xml 이 없습니다 (xlsx 가 아니거나 .xls 옛 형식)');
	const rels = await read('xl/_rels/workbook.xml.rels');
	const relMap = new Map([...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => attrs(m[1])).map((a) => [a.Id, a.Target]));
	const date1904 = /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(wb);

	const sst = [...(await read('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => textOf(m[1] ?? ''));
	const styles = await read('xl/styles.xml');
	const fmts = new Map([...styles.matchAll(/<numFmt\b([^>]*)\/?>/g)].map((m) => attrs(m[1])).map((a) => [+a.numFmtId, a.formatCode]));
	const xfsXml = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '';
	const builtin = (id: number): 'date' | 'datetime' | 'time' | null =>
		id === 22 ? 'datetime' : (id >= 18 && id <= 21) || (id >= 45 && id <= 47) ? 'time' : (id >= 14 && id <= 17) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? 'date' : null;
	const xfKind = [...xfsXml.matchAll(/<xf\b([^>]*?)(\/>|>)/g)].map((m) => {
		const id = +(attrs(m[1]).numFmtId ?? 0);
		const code = fmts.get(id);
		return code ? isDateFormat(code) : builtin(id);
	});

	const tables: Table[] = [];
	for (const m of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
		const a = attrs(m[1]);
		let target = relMap.get(a['r:id']) ?? '';
		target = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
		const xml = await read(target);
		const rows: string[][] = [],
			types: CellType[][] = [],
			formulas: (string | undefined)[][] = [];
		let rIdx = -1;
		for (const rm of (xml.match(/<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/)?.[1] ?? '').matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
			const ra = attrs(rm[1]);
			rIdx = ra.r ? +ra.r - 1 : rIdx + 1;
			let cIdx = -1;
			for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
				const ca = attrs(cm[1]);
				cIdx = ca.r ? colIndex(ca.r) : cIdx + 1;
				const body = cm[2] ?? '';
				const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
				const f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(body)?.[1];
				let val = '',
					ty: CellType = '';
				switch (ca.t) {
					case 's':
						(val = sst[+(v ?? -1)] ?? ''), (ty = 's');
						break;
					case 'inlineStr':
						(val = textOf(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? '')), (ty = 's');
						break;
					case 'str':
						(val = unxml(v ?? '')), (ty = 's');
						break;
					case 'b':
						(val = v === '1' ? 'TRUE' : 'FALSE'), (ty = 'b');
						break;
					case 'e':
						(val = unxml(v ?? '')), (ty = 'e');
						break;
					case 'd':
						(val = (v ?? '').replace('T', ' ').replace(/(\.\d+)?Z?$/, '')), (ty = 'd');
						break;
					default:
						if (v !== undefined && v !== '') {
							const k = xfKind[+(ca.s ?? 0)];
							if (k) (val = serialToIso(+v, k, date1904)), (ty = 'd');
							else (val = v), (ty = 'n');
						}
				}
				if (f !== undefined && (v === undefined || v === '')) ty = 'f';
				if (!val && !ty && f === undefined) continue;
				(rows[rIdx] ??= [])[cIdx] = val;
				(types[rIdx] ??= [])[cIdx] = ty;
				if (f !== undefined) (formulas[rIdx] ??= [])[cIdx] = unxml(f);
			}
		}
		// 빈 칸 메우기
		const width = Math.max(0, maxOf(rows.filter(Boolean).map((r) => r.length)));
		const fill = <T>(m: T[][], empty: T) => Array.from({ length: rows.length }, (_, i) => Array.from({ length: width }, (_, j) => m[i]?.[j] ?? empty));
		tables.push({ name: a.name, rows: fill(rows, ''), types: fill(types, '' as CellType), formulas: fill(formulas, undefined), hidden: a.state === 'hidden' || a.state === 'veryHidden' });
	}
	return { kind: 'xlsx', tables, date1904 };
}

export async function readFile(b: Uint8Array, name = ''): Promise<Book> {
	if (isZip(b)) return readXlsx(b);
	if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) throw new CsvError('옛 엑셀(.xls, 97-2003) 형식입니다. 엑셀에서 .xlsx 또는 CSV 로 다시 저장해 주세요');
	return readCsv(b, /\.tsv$/i.test(name) ? '\t' : undefined);
}

// ── 점검: 엑셀이 망가뜨린 값 ──
export type Note = { level: 'warn' | 'info'; col?: number; title: string; detail: string; rows?: number[] };
const ID_HEADER = /전화|휴대|핸드폰|연락처|phone|tel|mobile|우편|zip|postal|사번|번호|코드|code|\bid\b|계좌|account|주민|사업자/i;

export function inspect(t: Table, header: boolean): Note[] {
	const notes: Note[] = [];
	const body = header ? t.rows.slice(1) : t.rows;
	const off = header ? 2 : 1;
	const width = Math.max(0, maxOf(t.rows.map((r) => r.length)));
	const head = header ? t.rows[0] ?? [] : [];
	const name = (c: number) => (head[c] ? `${colName(c)}열 "${head[c]}"` : `${colName(c)}열`);
	for (let c = 0; c < width; c++) {
		const vals = body.map((r) => r[c] ?? '');
		const ty = t.types ? body.map((_, i) => t.types![i + (header ? 1 : 0)]?.[c]) : null;
		// 계산값 없는 수식
		if (ty) {
			const nf = body.map((_, i) => i).filter((i) => ty[i] === 'f');
			if (nf.length) notes.push({ level: 'info', col: c, title: `${name(c)}: 계산값이 없는 수식 ${nf.length}개`, detail: `=${t.formulas?.[nf[0] + (header ? 1 : 0)]?.[c] ?? ''} — 이 파일을 만든 프로그램이 값을 계산해 저장하지 않았습니다. 엑셀에서 한 번 열어 저장하면 채워집니다.`, rows: nf.map((i) => i + off) });
		}
		const nonEmpty = vals.map((v, i) => [v, i] as const).filter(([v]) => v !== '');
		if (!nonEmpty.length) continue;
		// xlsx 숫자 셀의 1.2e+18 은 저장 방식일 뿐이라 아래 16자리 규칙에서 본다
		const sci = nonEmpty.filter(([v, i]) => ty?.[i] !== 'n' && /^-?\d(\.\d+)?E[+-]?\d+$/i.test(v));
		if (sci.length)
			notes.push({
				level: 'warn',
				col: c,
				title: `${name(c)}: 지수 표기 숫자 ${sci.length}개`,
				detail: `${sci[0][0]} 처럼 바뀐 값은 앞 15자리만 남아 원래 숫자를 되살릴 수 없습니다. 카드·주문·계좌 번호는 원본에서 다시 받거나, 엑셀에서 그 열을 "텍스트"로 지정해 가져오세요.`,
				rows: sci.map(([, i]) => i + off)
			});
		// xlsx: 15자리 넘는 숫자 셀
		if (ty) {
			const big = nonEmpty.filter(([v, i]) => ty[i] === 'n' && Math.abs(Number(v)) >= 1e15);
			if (big.length) notes.push({ level: 'warn', col: c, title: `${name(c)}: 16자리 이상 숫자 ${big.length}개`, detail: `엑셀은 숫자를 15자리까지만 정확히 다룹니다. ${big[0][0]} 처럼 숫자 셀에 든 긴 번호는 이미 뒷자리가 잘렸거나, 엑셀에서 열고 저장하면 0 으로 바뀝니다. 텍스트 셀로 두세요.`, rows: big.map(([, i]) => i + off) });
		}
		// 앞자리 0 사라짐
		const digits = nonEmpty.filter(([v]) => /^\d+$/.test(v));
		if (digits.length >= Math.max(1, nonEmpty.length * 0.8) && (ID_HEADER.test(head[c] ?? '') || digits.some(([v]) => /^1[016789]\d{7,8}$/.test(v)))) {
			const phone = digits.filter(([v]) => /^1[016789]\d{7,8}$/.test(v) || /^[2-6]\d{7,8}$/.test(v));
			const lens = digits.map(([v]) => v.length);
			const maxL = maxOf(lens);
			// 앞 0 이 한두 개 빠지면 한두 자리 짧아진다 (카드번호 15~19자리처럼 원래 길이가 다른 것은 빼고)
			const zeroMax = digits.some(([w]) => w.length === maxL && w.startsWith('0'));
			const short = zeroMax ? digits.filter(([v]) => (v.length === maxL - 1 || v.length === maxL - 2) && !v.startsWith('0')) : [];
			const zip = /우편|zip|postal/i.test(head[c] ?? '') ? digits.filter(([v]) => v.length === 4) : [];
			const isNum = ty && digits.some(([, i]) => ty[i] === 'n');
			if (phone.length && (/전화|휴대|핸드폰|연락처|phone|tel|mobile/i.test(head[c] ?? '') || phone.length === digits.length))
				notes.push({ level: 'warn', col: c, title: `${name(c)}: 전화번호 앞 0 이 빠진 값 ${phone.length}개`, detail: `${phone[0][0]} → 0${phone[0][0]}. 엑셀이 숫자로 읽어 앞자리 0 을 지웠습니다.`, rows: phone.map(([, i]) => i + off) });
			else if (zip.length) notes.push({ level: 'warn', col: c, title: `${name(c)}: 4자리 우편번호 ${zip.length}개`, detail: `우편번호는 5자리입니다. ${zip[0][0]} → 0${zip[0][0]} 처럼 앞 0 이 빠졌을 수 있습니다.`, rows: zip.map(([, i]) => i + off) });
			else if (short.length && short.length < digits.length && ID_HEADER.test(head[c] ?? '')) notes.push({ level: 'info', col: c, title: `${name(c)}: 자릿수가 다른 번호 ${short.length}개`, detail: `대부분 ${maxL}자리인데 더 짧은 값이 있습니다. 앞자리 0 이 빠졌는지 확인하세요.`, rows: short.map(([, i]) => i + off) });
			else if (isNum && ID_HEADER.test(head[c] ?? '')) notes.push({ level: 'info', col: c, title: `${name(c)}: 번호가 숫자 셀로 저장됨`, detail: '앞자리가 0 인 번호가 들어오면 엑셀이 지웁니다. 열 서식을 텍스트로 두세요.' });
		}
		// 날짜로 바뀐 값
		const dateish = nonEmpty.filter(([v]) => /^\d{1,2}-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$|^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}$/.test(v));
		if (dateish.length) notes.push({ level: 'warn', col: c, title: `${name(c)}: 날짜로 바뀐 값 ${dateish.length}개`, detail: `${dateish[0][0]} 는 엑셀이 1-2·3/4 같은 값을 날짜로 읽어 바꾼 모양입니다. 원래 값을 원본에서 다시 확인하세요.`, rows: dateish.map(([, i]) => i + off) });
	}
	// 깨진 한글
	const mojibake = t.rows.flat().find((v) => /[ìëêíãâ][\u0080-¿€‚ƒ„…†‡ˆ‰Š‹ŒŽ''""•–—˜™š›œžŸ]|[¾À-Ã][³-»]/.test(v));
	if (mojibake) notes.push({ level: 'warn', title: '깨진 한글로 보이는 값', detail: `"${mojibake.slice(0, 20)}" — 인코딩을 잘못 읽었거나 이미 깨진 채 저장된 파일입니다. 깨진 한글 복구 도구로 원래 글자를 찾아 보세요.` });
	// 칸 수가 다른 줄
	if (!t.types) {
		const counts = t.rows.map((r) => r.length);
		const mode = modeOf(counts);
		const odd = counts.map((n, i) => [n, i] as const).filter(([n, i]) => n !== mode && !(n === 1 && t.rows[i][0] === ''));
		if (odd.length) notes.push({ level: 'warn', title: `칸 수가 다른 줄 ${odd.length}개 (대부분 ${mode}칸)`, detail: `${odd[0][1] + 1}번째 줄이 ${odd[0][0]}칸입니다. 따옴표가 안 닫혔거나 값 안에 구분자가 들어 있는지 보세요.`, rows: odd.map(([, i]) => i + 1) });
	}
	if (header) {
		const seen = new Map<string, number>();
		for (const h of head) if (h) seen.set(h, (seen.get(h) ?? 0) + 1);
		const dup = [...seen].filter(([, n]) => n > 1).map(([h]) => h);
		if (dup.length) notes.push({ level: 'info', title: `머리글 중복: ${dup.join(', ')}`, detail: 'JSON 으로 바꾸면 뒤의 열이 앞의 열을 덮어씁니다. 변환할 때 이름 뒤에 _2 를 붙입니다.' });
	}
	return notes;
}

// ── 변환 ──
export type Infer = boolean;
/** 숫자·참거짓처럼 보이면 그 값으로. 앞자리 0·16자리 이상·지수 표기는 글자로 둔다 */
export function typed(v: string, t?: CellType): string | number | boolean | null {
	if (v === '') return null;
	if (t === 's' || t === 'd' || t === 'e') return v;
	if (/^(TRUE|true)$/.test(v)) return true;
	if (/^(FALSE|false)$/.test(v)) return false;
	if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v) && String(Number(v)) === v.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')) return Number(v);
	return v;
}
function bodyRows(t: Table, header: boolean) {
	return (header ? t.rows.slice(1) : t.rows).map((r, i) => ({ r, ty: t.types?.[i + (header ? 1 : 0)] })).filter(({ r }) => r.some((v) => v !== ''));
}
/** 열마다 한 가지 타입: 값 하나라도 숫자로 못 바꾸면(00123 등) 그 열은 전부 글자 */
export function columnKinds(t: Table, header: boolean): ('num' | 'bool' | 'str')[] {
	const rows = bodyRows(t, header);
	const width = Math.max(0, maxOf(t.rows.map((r) => r.length)));
	return Array.from({ length: width }, (_, c) => {
		const tv = rows.map(({ r, ty }) => typed(r[c] ?? '', ty?.[c])).filter((x) => x !== null);
		if (!tv.length) return 'str';
		if (tv.every((x) => typeof x === 'number')) return 'num';
		if (tv.every((x) => typeof x === 'boolean')) return 'bool';
		return 'str';
	});
}
const cellValue = (v: string, ty: CellType | undefined, kind: 'num' | 'bool' | 'str') => (v === '' ? null : kind === 'str' ? v : typed(v, ty));

export function headers(t: Table): string[] {
	const seen = new Map<string, number>();
	const width = Math.max(0, maxOf(t.rows.map((r) => r.length)));
	return Array.from({ length: width }, (_, i) => {
		const h = (t.rows[0]?.[i] ?? '').trim() || colName(i);
		const n = (seen.get(h) ?? 0) + 1;
		seen.set(h, n);
		return n > 1 ? `${h}_${n}` : h;
	});
}

export function toJson(t: Table, o: { header: boolean; infer: boolean }): string {
	const hs = headers(t);
	const kinds = columnKinds(t, o.header);
	const val = (v: string, ty: CellType | undefined, i: number) => (o.infer ? cellValue(v, ty, kinds[i]) : v);
	const out = bodyRows(t, o.header).map(({ r, ty }) => (o.header ? Object.fromEntries(hs.map((h, i) => [h, val(r[i] ?? '', ty?.[i], i)])) : hs.map((_, i) => val(r[i] ?? '', ty?.[i], i))));
	return JSON.stringify(out, null, 2);
}

export type Dialect = 'mysql' | 'postgresql' | 'oracle' | 'sqlserver';
const qid = (s: string, d: Dialect) => (d === 'mysql' ? `\`${s.replace(/`/g, '``')}\`` : d === 'sqlserver' ? `[${s.replace(/]/g, ']]')}]` : `"${s.replace(/"/g, '""')}"`);
const RESERVED_IN: Record<Dialect, ReservedDb[]> = { mysql: ['mysql', 'mariadb'], postgresql: ['postgresql'], oracle: ['oracle'], sqlserver: ['sqlserver'] };
/** 따옴표 없이 써도 되는 이름: 영문·숫자·_ 이고 그 DB 의 예약어(실제 DB 로 확인한 목록)가 아님 */
const plainId = (s: string, d: Dialect) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) && !isReserved(s, RESERVED_IN[d]);
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
const validDate = (y: string, m: string, d: string) => {
	const t = new Date(Date.UTC(+y, +m - 1, +d));
	return t.getUTCFullYear() === +y && t.getUTCMonth() === +m - 1 && t.getUTCDate() === +d;
};
const isDate = (v: string) => {
	const m = DATE_RE.exec(v);
	return !!m && validDate(m[1], m[2], m[3]);
};
const isDateTime = (v: string) => {
	const m = DATETIME_RE.exec(v);
	return !!m && validDate(m[1], m[2], m[3]) && +m[4] < 24 && +m[5] < 60 && +(m[6] ?? 0) < 60;
};
/** 시각 열은 DB 마다 받는 꼴이 같도록 'YYYY-MM-DD HH:MM:SS' 로 (T·초 없음도) */
const normDateTime = (v: string) => {
	const m = DATETIME_RE.exec(v);
	return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6] ?? '00'}` : v;
};
const utf8Len = (s: string) => new TextEncoder().encode(s).length;
type ColType = { sql: string; kind: 'num' | 'bool' | 'date' | 'datetime' | 'str' | 'lob' };

function sqlLit(v: string | number | boolean | null, d: Dialect, ty?: CellType, col?: ColType): string {
	if (v === null) return 'NULL';
	if (typeof v === 'number') return String(v);
	if (typeof v === 'boolean') return d === 'postgresql' ? String(v).toUpperCase() : v ? '1' : '0';
	if (col?.kind === 'datetime') v = normDateTime(v);
	const esc = (x: string) => {
		const q = x.replace(/'/g, "''");
		return d === 'mysql' ? q.replace(/\\/g, '\\\\') : q;
	};
	// Oracle 은 글자를 NLS 날짜 형식으로 읽으므로 날짜 리터럴로 (엑셀 날짜 셀이든 CSV 의 글자든)
	if (d === 'oracle' && (col?.kind === 'date' || col?.kind === 'datetime' || ty === 'd')) return /\d{2}:\d{2}/.test(v) ? `TIMESTAMP '${esc(v)}'` : `DATE '${esc(v)}'`;
	// Oracle 문자열 리터럴은 4000바이트까지: 긴 글은 1000자(최대 4000바이트) 조각을 TO_CLOB 으로 이어 붙인다
	if (d === 'oracle' && utf8Len(v) > 4000) {
		const cps = [...v];
		const parts: string[] = [];
		for (let i = 0; i < cps.length; i += 1000) parts.push(`TO_CLOB('${esc(cps.slice(i, i + 1000).join(''))}')`);
		return parts.join(' || ');
	}
	// SQL Server: ASCII 밖 글자는 N'' 이 아니면 ? 로, 4000자 넘는 글은 N'' 이 아니면 nvarchar(4000) 로 바뀌며 아무 말 없이 잘린다
	return d === 'sqlserver' && (/[^\x00-\x7f]/.test(v) || v.length > 4000) ? `N'${esc(v)}'` : `'${esc(v)}'`;
}
function colTypes(t: Table, header: boolean, d: Dialect): ColType[] {
	const hs = headers(t);
	const rows = bodyRows(t, header);
	return hs.map((_, c): ColType => {
		const vs = rows.map(({ r, ty }) => [r[c] ?? '', ty?.[c]] as const).filter(([v]) => v !== '');
		const tv = vs.map(([v, ty]) => typed(v, ty));
		if (!vs.length) return { sql: d === 'oracle' ? 'VARCHAR2(255)' : 'VARCHAR(255)', kind: 'str' };
		if (tv.every((x) => typeof x === 'boolean')) return { sql: d === 'oracle' ? 'NUMBER(1)' : d === 'sqlserver' ? 'BIT' : 'BOOLEAN', kind: 'bool' };
		if (tv.every((x) => typeof x === 'number' && Number.isInteger(x))) return { sql: d === 'oracle' ? 'NUMBER(19)' : 'BIGINT', kind: 'num' };
		if (tv.every((x) => typeof x === 'number')) {
			// 정수부 자릿수 + 소수 자릿수: 123456789012345 와 0.12345678901234 가 한 열이면 DECIMAL(29,14)
			const scale = maxOf(vs.map(([v]) => (v.split('.')[1] ?? '').length));
			const int = Math.max(1, maxOf(vs.map(([v]) => v.replace(/^-/, '').split('.')[0].length)));
			const p = Math.max(18, int + scale);
			return { sql: d === 'oracle' ? `NUMBER(${p},${scale})` : `DECIMAL(${p},${scale})`, kind: 'num' };
		}
		if (vs.every(([v]) => isDate(v))) return { sql: 'DATE', kind: 'date' };
		if (vs.every(([v]) => isDateTime(v))) return { sql: d === 'sqlserver' ? 'DATETIME2' : d === 'mysql' ? 'DATETIME' : 'TIMESTAMP', kind: 'datetime' };
		const max = maxOf(vs.map(([v]) => [...v].length));
		const bytes = maxOf(vs.map(([v]) => utf8Len(v)));
		// 긴 글: Oracle VARCHAR2 는 4000바이트, SQL Server NVARCHAR 는 4000자까지
		if (max > 4000 || (d === 'oracle' && bytes > 4000)) return { sql: d === 'oracle' ? 'CLOB' : d === 'sqlserver' ? 'NVARCHAR(MAX)' : d === 'mysql' ? (bytes > 65535 ? 'MEDIUMTEXT' : 'TEXT') : 'TEXT', kind: 'lob' };
		const n = max <= 10 ? 10 : max <= 50 ? 50 : max <= 255 ? 255 : 4000;
		return { sql: d === 'oracle' ? `VARCHAR2(${n} CHAR)` : d === 'sqlserver' ? `NVARCHAR(${n})` : `VARCHAR(${n})`, kind: 'str' };
	});
}
export const columnTypes = (t: Table, header: boolean, d: Dialect): string[] => colTypes(t, header, d).map((c) => c.sql);
export function toSql(t: Table, o: { header: boolean; table: string; dialect: Dialect; batch: number; create: boolean }): string {
	const d = o.dialect;
	const hs = headers(t);
	// 예약어라 따옴표를 칠 때는 DB 가 따옴표 없는 이름을 접듯이 (Oracle 대문자, PostgreSQL 소문자): "ORDER" 는 Oracle 의 다른 열 이름들과 같은 꼴
	const fold = (s: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ? (d === 'oracle' ? s.toUpperCase() : d === 'postgresql' ? s.toLowerCase() : s) : s);
	const id = (s: string) => (d === 'mysql' ? qid(s, d) : plainId(s, d) ? s : qid(fold(s), d));
	const tname = o.table.split('.').map(id).join('.');
	const cols = hs.map(id).join(', ');
	const kinds = columnKinds(t, o.header);
	const ts = colTypes(t, o.header, d);
	const rows = bodyRows(t, o.header).map(({ r, ty }) => `(${hs.map((_, i) => sqlLit(cellValue(r[i] ?? '', ty?.[i], kinds[i]), d, ty?.[i], ts[i])).join(', ')})`);
	const out: string[] = [];
	if (o.create) out.push(`CREATE TABLE ${tname} (\n${hs.map((h, i) => `  ${id(h)} ${ts[i].sql}`).join(',\n')}\n);`);
	// Oracle(23ai 전)은 여러 줄 VALUES 가 안 되므로 한 줄씩
	const size = d === 'oracle' ? 1 : Math.max(1, o.batch);
	for (let i = 0; i < rows.length; i += size) {
		const chunk = rows.slice(i, i + size);
		out.push(`INSERT INTO ${tname} (${cols}) VALUES${chunk.length > 1 ? '\n  ' + chunk.join(',\n  ') : ' ' + chunk[0]};`);
	}
	return out.join('\n');
}

export function toMarkdown(t: Table, header: boolean): string {
	// 보이는 글자가 원래 값과 같도록: 칸을 끊는 | 와 강조·코드·링크·HTML·엔티티가 되는 기호를 \ 로, 줄바꿈은 <br>
	const esc = (s: string) => s.replace(/[\\`*_[\]<>&~|]/g, '\\$&').replace(/\r\n|\r|\n/g, '<br>');
	const width = Math.max(0, maxOf(t.rows.map((r) => r.length)));
	// GFM 표는 머리글 줄이 있어야 하므로, 머리글이 없으면 A, B, C…
	const hs = header ? headers(t) : Array.from({ length: width }, (_, i) => colName(i));
	const rows = bodyRows(t, header);
	const num = hs.map((_, c) => rows.length > 0 && rows.every(({ r }) => r[c] === '' || /^-?(0|[1-9][\d,]*)(\.\d+)?%?$/.test(r[c] ?? '')));
	return [`| ${hs.map(esc).join(' | ')} |`, `| ${num.map((n) => (n ? '---:' : '---')).join(' | ')} |`, ...rows.map(({ r }) => `| ${hs.map((_, i) => esc(r[i] ?? '')).join(' | ')} |`)].join('\n');
}

export function toCsv(t: Table, o: { delimiter: string; header: boolean; keepZeros: boolean; crlf: boolean }): string {
	const rows = o.header ? t.rows : t.rows;
	const q = (v: string, isHeader: boolean) => {
		// 엑셀에서 열어도 앞자리 0·긴 숫자가 그대로 보이도록 ="00123"
		if (o.keepZeros && !isHeader && (/^0\d+$/.test(v) || /^\d{16,}$/.test(v))) return `="${v}"`;
		// 같은 엑셀용 설정에서 = + - @ 로 시작하는 글자(숫자 아님)는 수식으로 계산되므로 글자를 돌려주는 수식으로 (="=1+1")
		if (o.keepZeros && !isHeader && /^[=+\-@]/.test(v) && !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(v)) return `"=""${v.replace(/"/g, '""""')}"""`;
		return v.includes(o.delimiter) || /["\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
	};
	return rows.map((r, i) => r.map((v) => q(v, o.header && i === 0)).join(o.delimiter)).join(o.crlf ? '\r\n' : '\n') + (o.crlf ? '\r\n' : '\n');
}
