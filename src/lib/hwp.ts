/**
 * 한글(HWP·HWPX) 문서에서 글·표·그림 꺼내기.
 * 파싱은 unhwp(Rust → WebAssembly, MIT)가 하고, 여기서는 그 JSON 결과를 표 격자·CSV·통계로 바꾼다.
 * wasm(약 2.2MB, gzip 0.9MB)은 처음 쓸 때만 받는다.
 */

// ── unhwp JSON 모양 (unhwp 0.29 의 model 을 serde 로 내보낸 것) ──
import { maxOf } from './utils';
export type TextStyle = { bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean; superscript?: boolean; subscript?: boolean; color?: string | null; font_size?: number | null };
export type Inline =
	| { Text: { text: string; style?: TextStyle } }
	| 'LineBreak'
	| { LineBreak: null }
	| { Image: { id: string; alt_text?: string | null; width?: number | null; height?: number | null } }
	| { Equation: { script: string; latex?: string | null } }
	| { Footnote: string }
	| { Comment: { text: string; author?: string | null } }
	| { Link: { text: string; url: string } };
export type ParaStyle = { heading_level?: number; alignment?: string; indent_level?: number };
export type Paragraph = { style?: ParaStyle; content: Inline[] };
export type Cell = { content: Paragraph[]; rowspan: number; colspan: number; alignment?: string; background_color?: string | null };
export type Row = { cells: Cell[]; is_header?: boolean };
export type Table = { rows: Row[]; column_widths?: number[]; has_header?: boolean };
export type Block = { Paragraph: Paragraph } | { Table: Table };
export type Section = { index: number; content: Block[]; header?: Paragraph[] | null; footer?: Paragraph[] | null };
export type Metadata = {
	title?: string | null;
	author?: string | null;
	subject?: string | null;
	keywords?: string[];
	created?: string | null;
	modified?: string | null;
	creator_app?: string | null;
	format_version?: string | null;
	is_distribution?: boolean;
};
export type HwpJson = { metadata: Metadata; sections: Section[]; skipped_sections?: unknown[] };

export type HwpImage = { id: string; filename: string; mimeType: string; bytes: Uint8Array };
export type Parsed = { json: HwpJson; text: string; markdown: string; images: HwpImage[]; lenient: boolean };

// ── wasm 불러오기 ──
type Glue = typeof import('@iyulab/unhwp/unhwp_wasm_bg.js');
let glue: Promise<Glue> | null = null;

/** 브라우저: 패키지의 wasm-bindgen 접착 코드에 wasm 을 직접 붙인다 (Vite 에 wasm 플러그인을 두지 않으려고) */
export function loadUnhwp(): Promise<Glue> {
	glue ??= (async () => {
		const [g, { default: url }] = await Promise.all([import('@iyulab/unhwp/unhwp_wasm_bg.js'), import('@iyulab/unhwp/unhwp_wasm_bg.wasm?url')]);
		const imports = { './unhwp_wasm_bg.js': g as unknown as WebAssembly.ModuleImports };
		const res = await fetch(url);
		if (!res.ok) throw new Error(`wasm 을 받지 못했습니다 (HTTP ${res.status})`);
		const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), imports);
		g.__wbg_set_wasm(instance.exports);
		(instance.exports.__wbindgen_start as () => void)();
		return g;
	})();
	glue.catch(() => (glue = null));
	return glue;
}

/** 파일 바이트 → 결과. 깨진 곳이 있으면 너그러운 모드로 한 번 더 */
export function parseWith(g: Pick<Glue, 'parse' | 'parseWithOptions' | 'ParseOptions'>, bytes: Uint8Array): Parsed {
	let doc: ReturnType<Glue['parse']>;
	let lenient = false;
	try {
		doc = g.parse(bytes);
	} catch (e) {
		if (/encrypt|distribution|unknown file format|unsupported/i.test(errText(e))) throw e;
		doc = g.parseWithOptions(bytes, new g.ParseOptions().lenient());
		lenient = true;
	}
	try {
		const images = doc.toImages().map((i) => {
			const r = { id: i.id, filename: i.filename ?? i.id, mimeType: i.mimeType ?? 'application/octet-stream', bytes: i.bytes };
			i.free();
			return r;
		});
		const json: HwpJson = JSON.parse(doc.toJson());
		// 텍스트는 JSON 에서 직접 (unhwp 의 toText 는 각주를 Markdown 꼴 [^1-1] 로 넣는다). Markdown 은 unhwp 것 ([^n] 각주는 GFM 문법)
		return { json, text: jsonText(json), markdown: doc.toMarkdown(), images, lenient };
	} finally {
		doc.free();
	}
}

function errText(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

/** 라이브러리 오류 → 사용자에게 보일 말 */
export function errorMessage(e: unknown): string {
	const m = errText(e);
	if (/encrypt/i.test(m)) return '암호가 걸린 문서라 열 수 없습니다. 한글에서 암호를 풀고 다시 저장해 주세요.';
	if (/distribution/i.test(m)) return '복사·인쇄가 막힌 배포용 문서라 내용을 꺼낼 수 없습니다.';
	if (/unknown file format/i.test(m)) return 'HWP·HWPX 문서가 아닙니다 (파일 앞부분의 서명이 맞지 않음).';
	if (/unsupported/i.test(m)) return `지원하지 않는 형식입니다 (${m})`;
	return `문서를 읽지 못했습니다: ${m}`;
}

// ── 글자 ──
export function inlineText(c: Inline): string {
	if (c === 'LineBreak' || (typeof c === 'object' && 'LineBreak' in c)) return '\n';
	if ('Text' in c) return c.Text.text;
	if ('Link' in c) return c.Link.text;
	if ('Equation' in c) return c.Equation.latex ?? c.Equation.script;
	if ('Footnote' in c) return '';
	return '';
}

/**
 * 본문 글 (텍스트 탭·받기): 문단마다 한 줄, 표는 칸마다. 머리말·꼬리말은 넣지 않는다 (간단 보기에만).
 * 각주·미주는 그 자리에 [1] 을 두고 끝에 「[1] 내용」으로, 숨은 설명(메모)은 그 자리에 [메모: 내용]
 */
export function jsonText(j: HwpJson): string {
	const notes: string[] = [];
	const inline = (c: Inline): string => {
		if (typeof c === 'object' && 'Footnote' in c) return `[${notes.push(c.Footnote.trim())}]`;
		if (typeof c === 'object' && 'Comment' in c) return `[메모: ${c.Comment.text.trim()}]`;
		return inlineText(c);
	};
	const para = (p: Paragraph) => p.content.map(inline).join('');
	const out: string[] = [];
	for (const s of j.sections)
		for (const b of s.content) {
			if ('Paragraph' in b) out.push(para(b.Paragraph));
			else for (const r of b.Table.rows) for (const c of r.cells) out.push(c.content.map(para).join('\n'));
		}
	if (notes.length) out.push('', ...notes.map((n, i) => `[${i + 1}] ${n}`));
	return out.join('\n') + '\n';
}
export function paragraphText(p: Paragraph): string {
	return p.content.map(inlineText).join('');
}
export function cellText(c: Cell): string {
	return c.content.map(paragraphText).join('\n').trimEnd();
}

// ── 표 ──
/** 병합을 풀어 직사각형 격자로. fill 이면 병합된 칸에 원래 값을 되풀이, 아니면 빈 칸 */
export function tableGrid(t: Table, fill = false): string[][] {
	const grid: (string | undefined)[][] = [];
	t.rows.forEach((row, r) => {
		grid[r] ??= [];
		let c = 0;
		for (const cell of row.cells) {
			while (grid[r][c] !== undefined) c++;
			const text = cellText(cell);
			const rs = Math.max(1, cell.rowspan || 1), cs = Math.max(1, cell.colspan || 1);
			for (let dr = 0; dr < rs; dr++)
				for (let dc = 0; dc < cs; dc++) {
					grid[r + dr] ??= [];
					grid[r + dr][c + dc] = dr === 0 && dc === 0 ? text : fill ? text : '';
				}
			c += cs;
		}
	});
	const width = Math.max(0, maxOf(grid.map((r) => r.length)));
	// 문서의 rowspan 이 표 끝을 넘으면 남는 줄이 생긴다 → 원래 줄 수만
	return grid.slice(0, t.rows.length).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''));
}

/** CSV(,) 또는 TSV(\t). 구분자·따옴표·줄바꿈이 든 칸은 따옴표로 */
export function toDelimited(grid: string[][], sep: ',' | '\t' = ','): string {
	const q = (s: string) => (s.includes(sep) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
	return grid.map((r) => r.map(q).join(sep)).join('\r\n');
}

/** Markdown 표 (첫 줄을 머리글로) */
export function toMarkdownTable(grid: string[][]): string {
	if (!grid.length) return '';
	const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
	const line = (r: string[]) => `| ${r.map(esc).join(' | ')} |`;
	return [line(grid[0]), `| ${grid[0].map(() => '---').join(' | ')} |`, ...grid.slice(1).map(line)].join('\n');
}

export type TableInfo = { table: Table; rows: number; cols: number; section: number; layout: boolean; caption: string };

/** 문서의 표 목록. 칸이 하나뿐인 표(서식 틀로 쓴 것)는 layout 으로 표시 */
export function collectTables(doc: HwpJson): TableInfo[] {
	const out: TableInfo[] = [];
	for (const s of doc.sections) {
		let lastText = '';
		for (const b of s.content) {
			if ('Paragraph' in b) {
				const t = paragraphText(b.Paragraph).trim();
				if (t) lastText = t;
				continue;
			}
			const grid = tableGrid(b.Table);
			const cols = grid[0]?.length ?? 0;
			// 표 안 첫 글자를 이름으로, 없으면 앞 문단
			const first = grid.flat().find((x) => x.trim())?.trim() ?? '';
			out.push({ table: b.Table, rows: grid.length, cols, section: s.index, layout: cols <= 1, caption: (first || lastText).split('\n')[0].slice(0, 40) });
		}
	}
	return out;
}

// ── 배포용 문서 ──
/**
 * 배포용(복사·인쇄 제한) 문서는 본문이 ViewText 에 암호화되어 있고, BodyText 에는 한글이 넣어 둔 안내문
 * ("이 문서는 상위 버전의 배포용 문서입니다…")만 있다. unhwp 는 암호를 풀지 않으므로 그 안내문이 결과로 나온다.
 */
export function isRestricted(p: Pick<Parsed, 'json'>): boolean {
	return !!p.json.metadata.is_distribution;
}

// ── 통계 ──
export function stats(p: Parsed) {
	// 글자 수: 본문·표 칸·각주·메모의 글 ([1]·[메모: ] 같은 표시는 세지 않는다. 머리말·꼬리말은 빼고)
	let text = '';
	const add = (q: Paragraph) => {
		for (const c of q.content)
			text += typeof c === 'object' && 'Footnote' in c ? c.Footnote : typeof c === 'object' && 'Comment' in c ? c.Comment.text : inlineText(c);
	};
	for (const s of p.json.sections) for (const b of s.content) ('Paragraph' in b ? [b.Paragraph] : b.Table.rows.flatMap((r) => r.cells.flatMap((c) => c.content))).forEach(add);
	const chars = [...text.replace(/\s/g, '')].length;
	// 서식 문서는 내용 대부분이 표 칸 안에 있어서, 칸 안 문단도 센다
	let paragraphs = 0;
	const count = (p: Paragraph) => void (paragraphText(p).trim() && paragraphs++);
	for (const s of p.json.sections)
		for (const b of s.content) {
			if ('Paragraph' in b) count(b.Paragraph);
			else for (const r of b.Table.rows) for (const c of r.cells) c.content.forEach(count);
		}
	return { sections: p.json.sections.length, paragraphs, chars, tables: collectTables(p.json).length, images: p.images.length };
}

/** 그림 참조(id) → 그림 (참조는 확장자 없이, 그림 이름은 확장자 붙어 오기도 한다) */
export function findImage(images: HwpImage[], id: string): HwpImage | undefined {
	const base = (s: string) => s.replace(/\.[a-z0-9]+$/i, '');
	return images.find((i) => i.id === id) ?? images.find((i) => base(i.id) === base(id) || base(i.filename) === base(id));
}

/** 받기 파일 이름: 원래 이름에서 확장자만 바꿈 */
export function outName(file: string, ext: string): string {
	return (file.replace(/\.(hwpx?|hwt|docx)$/i, '') || 'document') + ext;
}

// ── 원본 보기 SVG 정리 ──
const SVG_DROP = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'audio', 'video', 'animate', 'animatemotion', 'animatetransform', 'set', 'handler', 'listener']);

/**
 * rhwp 가 그린 쪽 SVG 를 페이지에 바로 넣기 전에 정리한다.
 * - 문서 글자가 SVG 안에 들어가므로, 스크립트·이벤트 속성·바깥 주소 링크처럼 실행될 수 있는 것은 뺀다
 * - 쪽마다 따로 그려서 id(clipPath 등)가 겹치므로 쪽 번호를 붙여 바꾼다
 */
export function cleanSvg(svg: string, prefix: string, parser: DOMParser = new DOMParser()): string {
	const doc = parser.parseFromString(svg, 'image/svg+xml');
	const root = doc.documentElement;
	if (root.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) return '';
	const ids = new Map<string, string>();
	for (const el of Array.from(root.querySelectorAll('[id]'))) {
		const id = el.getAttribute('id')!;
		ids.set(id, `${prefix}-${id}`);
		el.setAttribute('id', `${prefix}-${id}`);
	}
	const fixRefs = (v: string) => v.replace(/url\(\s*#([^)\s]+)\s*\)/g, (m, id) => (ids.has(id) ? `url(#${ids.get(id)})` : m));
	for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
		if (SVG_DROP.has(el.localName.toLowerCase())) {
			el.remove();
			continue;
		}
		for (const a of Array.from(el.attributes)) {
			const name = a.name.toLowerCase();
			const v = a.value;
			if (name.startsWith('on')) el.removeAttribute(a.name);
			else if (name === 'href' || name === 'xlink:href') {
				if (v.startsWith('#')) el.setAttribute(a.name, ids.has(v.slice(1)) ? `#${ids.get(v.slice(1))}` : v);
				else if (!/^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml)[;,]/i.test(v)) el.removeAttribute(a.name);
			} else if (/url\(/i.test(v)) {
				const fixed = fixRefs(v);
				// 바깥 주소를 부르는 url() 은 뺀다 (#참조·data: 만 둠)
				if (/url\(\s*['"]?(?!#|data:)/i.test(fixed)) el.removeAttribute(a.name);
				else el.setAttribute(a.name, fixed);
			}
		}
	}
	// 화면 폭에 맞춰 줄어들도록 (viewBox 로 비율 유지)
	root.removeAttribute('width');
	root.removeAttribute('height');
	root.setAttribute('class', 'hwp-page-svg');
	return new XMLSerializer().serializeToString(root);
}
