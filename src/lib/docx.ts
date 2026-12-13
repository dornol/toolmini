/**
 * 워드(.docx) 문서에서 글·표·그림 꺼내기. 한글 문서 도구(hwp.ts)와 같은 모양(HwpJson)으로 바꿔서
 * 간단 보기·텍스트·Markdown·표(CSV)·그림 탭을 그대로 쓴다. 라이브러리 없이 zip.ts 와 작은 XML 읽개로 읽는다.
 */
import { isZip, listEntries, readText, readEntry, type ZipEntry } from './zip.js';
import type { HwpJson, Parsed, Paragraph, Inline, Block, Table, Row, Cell, TextStyle, HwpImage } from './hwp.js';
import { paragraphText, tableGrid, toMarkdownTable } from './hwp.js';

// ── 작은 XML 읽개 (OOXML 은 잘 짜인 XML 이라 이 정도면 된다) ──
export type El = { name: string; attrs: Record<string, string>; kids: (El | string)[] };
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e] ?? m)));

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
const els = (e: El | undefined) => (e?.kids.filter((k): k is El => typeof k !== 'string') ?? []);
const child = (e: El | undefined, name: string) => els(e).find((k) => k.name === name);
const children = (e: El | undefined, name: string) => els(e).filter((k) => k.name === name);
/** 깊이 우선으로 이름이 맞는 첫 자손 */
function find(e: El | undefined, name: string): El | undefined {
	for (const k of els(e)) {
		if (k.name === name) return k;
		const f = find(k, name);
		if (f) return f;
	}
}
const textIn = (e: El): string => e.kids.map((k) => (typeof k === 'string' ? k : textIn(k))).join('');
/** w:b, w:i 같은 켜고 끄는 속성: 있으면 켜짐, w:val="0|false" 면 꺼짐 */
const on = (e: El | undefined) => !!e && !/^(0|false|off|none)$/i.test(e.attrs['w:val'] ?? '1');

// ── 읽기 ──
type StyleInfo = { name: string; basedOn?: string; outline?: number; numPr?: El };
type Ctx = {
	rels: Map<string, { target: string; external: boolean }>;
	styles: Map<string, StyleInfo>;
	numFmt: (numId: string, ilvl: number) => string;
	counters: Map<string, number[]>;
	footnotes: Map<string, string>;
	media: Map<string, string>;
};

export function isDocx(b: Uint8Array): boolean {
	return isZip(b) && listEntries(b).some((e) => e.name.replace(/^\//, '') === 'word/document.xml');
}

export async function readDocx(b: Uint8Array): Promise<Parsed> {
	if (!isZip(b)) throw new Error('docx(zip) 파일이 아닙니다. 예전 .doc 형식이면 워드에서 .docx 로 다시 저장해 주세요.');
	const entries = listEntries(b);
	const byName = new Map<string, ZipEntry>(entries.map((e) => [e.name.replace(/^\//, ''), e]));
	const read = async (n: string) => {
		const e = byName.get(n);
		return e ? readText(b, e) : '';
	};
	const docXml = await read('word/document.xml');
	if (!docXml) throw new Error(byName.has('xl/workbook.xml') ? '엑셀(.xlsx) 파일입니다. CSV · 엑셀 도구에서 여세요.' : 'word/document.xml 이 없습니다 (docx 가 아님)');
	if (byName.has('EncryptedPackage')) throw new Error('암호가 걸린 문서라 열 수 없습니다.');

	const relsOf = async (part: string) => {
		const dir = part.replace(/[^/]+$/, '');
		const x = parseXml(await read(`${dir}_rels/${part.slice(dir.length)}.rels`));
		return new Map(
			children(child(x, 'Relationships'), 'Relationship').map((r) => {
				const external = r.attrs.TargetMode === 'External';
				const t = r.attrs.Target ?? '';
				return [r.attrs.Id, { target: external ? t : resolve(dir, t), external }];
			})
		);
	};

	// 스타일: 제목 수준(outlineLvl 이나 이름 heading N / 제목 N)
	const styles = new Map<string, StyleInfo>();
	for (const s of children(child(parseXml(await read('word/styles.xml')), 'w:styles'), 'w:style')) {
		const ol = find(s, 'w:outlineLvl')?.attrs['w:val'];
		styles.set(s.attrs['w:styleId'], {
			name: child(s, 'w:name')?.attrs['w:val'] ?? '',
			basedOn: child(s, 'w:basedOn')?.attrs['w:val'],
			outline: ol !== undefined ? +ol : undefined,
			numPr: child(child(s, 'w:pPr'), 'w:numPr')
		});
	}
	// 번호 매기기: numId → abstractNum → 수준별 형식
	const numXml = parseXml(await read('word/numbering.xml'));
	const numRoot = child(numXml, 'w:numbering');
	const abstract = new Map(children(numRoot, 'w:abstractNum').map((a) => [a.attrs['w:abstractNumId'], a]));
	const nums = new Map(children(numRoot, 'w:num').map((n) => [n.attrs['w:numId'], child(n, 'w:abstractNumId')?.attrs['w:val'] ?? '']));
	const numFmt = (numId: string, ilvl: number) => {
		const a = abstract.get(nums.get(numId) ?? '');
		const lvl = children(a, 'w:lvl').find((l) => +l.attrs['w:ilvl'] === ilvl);
		return child(lvl, 'w:numFmt')?.attrs['w:val'] ?? 'bullet';
	};
	// 각주
	const footnotes = new Map<string, string>();
	for (const f of children(child(parseXml(await read('word/footnotes.xml')), 'w:footnotes'), 'w:footnote'))
		if (!f.attrs['w:type']) footnotes.set(f.attrs['w:id'], children(f, 'w:p').map((p) => textIn(p)).join(' ').trim());

	const docRels = await relsOf('word/document.xml');
	// 그림: 관계 대상 → 이름
	const images: HwpImage[] = [];
	const media = new Map<string, string>();
	const addImage = async (target: string) => {
		if (media.has(target)) return media.get(target)!;
		const e = byName.get(target);
		if (!e) return '';
		const name = target.split('/').pop()!;
		media.set(target, name);
		images.push({ id: name, filename: name, mimeType: mime(name), bytes: await readEntry(b, e) });
		return name;
	};
	for (const r of docRels.values()) if (!r.external && /\/media\//.test(r.target)) await addImage(r.target);

	const ctx: Ctx = { rels: docRels, styles, numFmt, counters: new Map(), footnotes, media };
	const doc = parseXml(docXml);
	const body = find(doc, 'w:body');
	const content = blocks(body, ctx);

	// 머리글·바닥글 (첫 구역의 기본 것)
	const sect = child(body, 'w:sectPr');
	const hf = async (kind: 'header' | 'footer'): Promise<Paragraph[] | null> => {
		const refs = children(sect, `w:${kind}Reference`);
		const ref = refs.find((r) => r.attrs['w:type'] === 'default') ?? refs[0];
		const target = ref && docRels.get(ref.attrs['r:id'])?.target;
		if (!target) return null;
		const x = parseXml(await read(target));
		const sub: Ctx = { ...ctx, rels: await relsOf(target), counters: new Map() };
		const ps = blocks(child(x, kind === 'header' ? 'w:hdr' : 'w:ftr'), sub).flatMap((bk) => ('Paragraph' in bk ? [bk.Paragraph] : tableParas(bk.Table)));
		return ps.some((p) => paragraphText(p).trim()) ? ps : null;
	};

	// 문서 정보
	const core = parseXml(await read('docProps/core.xml'));
	const app = parseXml(await read('docProps/app.xml'));
	const cp = (n: string) => {
		const e = find(core, n);
		return e ? textIn(e).trim() || null : null;
	};
	const json: HwpJson = {
		metadata: {
			title: cp('dc:title'),
			author: cp('dc:creator'),
			subject: cp('dc:subject'),
			keywords: (cp('cp:keywords') ?? '').split(/[,;]\s*/).filter(Boolean),
			created: cp('dcterms:created'),
			modified: cp('dcterms:modified'),
			creator_app: (() => {
				const e = find(app, 'Application');
				return e ? textIn(e) : null;
			})(),
			format_version: 'DOCX',
			is_distribution: false
		},
		sections: [{ index: 0, content, header: await hf('header'), footer: await hf('footer') }]
	};
	return { json, text: toText(json), markdown: toMarkdown(json), images, lenient: false };
}

function resolve(dir: string, t: string): string {
	if (t.startsWith('/')) return t.slice(1);
	const parts = (dir + t).split('/');
	const out: string[] = [];
	for (const p of parts) {
		if (p === '..') out.pop();
		else if (p !== '.') out.push(p);
	}
	return out.join('/');
}
function mime(n: string): string {
	const ext = n.split('.').pop()!.toLowerCase();
	return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff', emf: 'image/emf', wmf: 'image/wmf' }[ext] ?? 'application/octet-stream';
}

/** 몸통의 문단·표 (w:sdt 내용 상자, w:customXml 은 안으로 들어간다) */
function blocks(parent: El | undefined, ctx: Ctx): Block[] {
	const out: Block[] = [];
	for (const e of els(parent)) {
		if (e.name === 'w:p') out.push({ Paragraph: para(e, ctx) });
		else if (e.name === 'w:tbl') out.push({ Table: table(e, ctx) });
		else if (e.name === 'w:sdt') out.push(...blocks(child(e, 'w:sdtContent'), ctx));
		else if (e.name === 'w:customXml' || e.name === 'w:ins' || e.name === 'mc:AlternateContent') out.push(...blocks(e.name === 'mc:AlternateContent' ? (child(e, 'mc:Choice') ?? child(e, 'mc:Fallback')) : e, ctx));
	}
	return out;
}

const ALIGN: Record<string, string> = { center: 'Center', right: 'Right', end: 'Right', both: 'Justify', distribute: 'Justify', left: 'Left', start: 'Left' };
const ROMAN = (n: number) => ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'][n] ?? String(n);

function headingLevel(styleId: string | undefined, ctx: Ctx): number {
	for (let id = styleId, i = 0; id && i < 10; i++) {
		const s = ctx.styles.get(id);
		if (!s) break;
		if (s.outline !== undefined && s.outline < 9) return s.outline + 1;
		const m = /^(?:heading|제목)\s*(\d)$/i.exec(s.name);
		if (m) return +m[1];
		if (/^title$/i.test(s.name)) return 1;
		id = s.basedOn;
	}
	return /^Heading(\d)$/.exec(styleId ?? '')?.[1] ? +/^Heading(\d)$/.exec(styleId!)![1] : 0;
}

function para(p: El, ctx: Ctx): Paragraph {
	const pPr = child(p, 'w:pPr');
	const styleId = child(pPr, 'w:pStyle')?.attrs['w:val'];
	const content: Inline[] = [];
	// 목록: 앞에 글머리표·번호 글자를 붙인다 (워드는 번호를 글자로 저장하지 않는다)
	const numPr = child(pPr, 'w:numPr') ?? numPrOfStyle(styleId, ctx);
	let indent: number | undefined;
	if (numPr) {
		const numId = child(numPr, 'w:numId')?.attrs['w:val'] ?? '';
		const ilvl = +(child(numPr, 'w:ilvl')?.attrs['w:val'] ?? 0);
		if (numId && numId !== '0') {
			indent = ilvl;
			const fmt = ctx.numFmt(numId, ilvl);
			const c = ctx.counters.get(numId) ?? [];
			c[ilvl] = (c[ilvl] ?? 0) + 1;
			c.length = ilvl + 1;
			ctx.counters.set(numId, c);
			const n = c[ilvl];
			const mark = fmt === 'bullet' || fmt === 'none' ? '• ' : fmt === 'lowerLetter' ? `${String.fromCharCode(96 + n)}. ` : fmt === 'upperLetter' ? `${String.fromCharCode(64 + n)}. ` : fmt === 'lowerRoman' ? `${ROMAN(n)}. ` : fmt === 'upperRoman' ? `${ROMAN(n).toUpperCase()}. ` : fmt === 'ganada' ? `${'가나다라마바사아자차카타파하'[n - 1] ?? n}. ` : `${n}. `;
			content.push({ Text: { text: mark } });
		}
	}
	runs(p, ctx, content);
	const level = headingLevel(styleId, ctx);
	const jc = child(pPr, 'w:jc')?.attrs['w:val'];
	// 목록 문단만 indent_level 을 둔다 (0 = 첫 수준). Markdown 에서 목록으로 적는 표시로도 쓴다
	return { style: { heading_level: level || undefined, alignment: jc ? ALIGN[jc] : undefined, indent_level: indent }, content: merge(content) };
}
/** 스타일에 걸린 번호 (List Bullet 등은 문단이 아니라 styles.xml 의 스타일에 w:numPr 가 있다) */
function numPrOfStyle(styleId: string | undefined, ctx: Ctx): El | undefined {
	for (let id = styleId, i = 0; id && i < 10; i++) {
		const s = ctx.styles.get(id);
		if (s?.numPr) return s.numPr;
		id = s?.basedOn;
	}
}

/** 문단 안의 런·링크·필드 */
function runs(e: El, ctx: Ctx, out: Inline[], link?: string) {
	for (const k of els(e)) {
		switch (k.name) {
			case 'w:r':
				run(k, ctx, out, link);
				break;
			case 'w:hyperlink': {
				const r = k.attrs['r:id'] ? ctx.rels.get(k.attrs['r:id']) : undefined;
				const url = r?.external ? r.target : k.attrs['w:anchor'] ? '#' + k.attrs['w:anchor'] : undefined;
				runs(k, ctx, out, url);
				break;
			}
			case 'w:ins':
			case 'w:smartTag':
			case 'w:customXml':
			case 'w:fldSimple':
			case 'w:sdt':
			case 'w:sdtContent':
				runs(k, ctx, out, link);
				break;
			// w:del(지운 글), w:pPr 등은 건너뛴다
		}
	}
}

function run(r: El, ctx: Ctx, out: Inline[], link?: string) {
	const rPr = child(r, 'w:rPr');
	const va = child(rPr, 'w:vertAlign')?.attrs['w:val'];
	const u = child(rPr, 'w:u');
	const style: TextStyle = {};
	if (on(child(rPr, 'w:b'))) style.bold = true;
	if (on(child(rPr, 'w:i'))) style.italic = true;
	if (u && u.attrs['w:val'] !== 'none') style.underline = true;
	if (on(child(rPr, 'w:strike')) || on(child(rPr, 'w:dstrike'))) style.strikethrough = true;
	if (va === 'superscript') style.superscript = true;
	if (va === 'subscript') style.subscript = true;
	const hidden = on(child(rPr, 'w:vanish'));
	const text = (t: string) => {
		if (!t || hidden) return;
		if (link) out.push({ Link: { text: t, url: link } });
		else out.push({ Text: { text: t, style: Object.keys(style).length ? style : undefined } });
	};
	for (const k of els(r)) {
		switch (k.name) {
			case 'w:t':
				text(textIn(k));
				break;
			case 'w:tab':
			case 'w:ptab':
				text('\t');
				break;
			case 'w:br':
			case 'w:cr':
				if (k.attrs['w:type'] !== 'page' && k.attrs['w:type'] !== 'column') out.push('LineBreak');
				break;
			case 'w:noBreakHyphen':
				text('-');
				break;
			case 'w:softHyphen':
				break;
			case 'w:sym':
				text(String.fromCharCode(parseInt(k.attrs['w:char'] ?? '20', 16) & 0xffff));
				break;
			case 'w:footnoteReference': {
				const t = ctx.footnotes.get(k.attrs['w:id']);
				if (t) out.push({ Footnote: t });
				break;
			}
			case 'w:drawing':
			case 'w:pict':
			case 'w:object':
			case 'mc:AlternateContent': {
				const blip = find(k, 'a:blip') ?? find(k, 'v:imagedata');
				const id = blip?.attrs['r:embed'] ?? blip?.attrs['r:id'];
				const target = id ? ctx.rels.get(id)?.target : undefined;
				const name = target ? ctx.media.get(target) : undefined;
				const alt = find(k, 'wp:docPr')?.attrs.descr || find(k, 'wp:docPr')?.attrs.title || null;
				if (name) out.push({ Image: { id: name, alt_text: alt } });
				else {
					// 글상자 안의 글
					const tx = find(k, 'w:txbxContent');
					if (tx) for (const p of children(tx, 'w:p')) runs(p, ctx, out, link);
				}
				break;
			}
		}
	}
}

/** 붙은 같은 모양 글 조각을 합친다 */
function merge(xs: Inline[]): Inline[] {
	const out: Inline[] = [];
	for (const x of xs) {
		const last = out[out.length - 1];
		if (typeof x === 'object' && typeof last === 'object' && 'Text' in x && 'Text' in last && JSON.stringify(x.Text.style) === JSON.stringify(last.Text.style)) last.Text = { ...last.Text, text: last.Text.text + x.Text.text };
		else if (typeof x === 'object' && typeof last === 'object' && 'Link' in x && 'Link' in last && x.Link.url === last.Link.url) last.Link = { ...last.Link, text: last.Link.text + x.Link.text };
		else out.push(typeof x === 'object' && 'Text' in x ? { Text: { ...x.Text } } : x);
	}
	return out;
}

/** 표: 가로 병합(gridSpan)과 세로 병합(vMerge)을 rowspan·colspan 으로 */
function table(t: El, ctx: Ctx): Table {
	type Pending = { cell: Cell; col: number; span: number };
	const rows: Row[] = [];
	// 열 위치 → 세로 병합을 이어 가는 칸
	const open = new Map<number, Pending>();
	for (const tr of children(t, 'w:tr').concat(children(t, 'w:sdt').flatMap((s) => children(child(s, 'w:sdtContent'), 'w:tr')))) {
		const trPr = child(tr, 'w:trPr');
		const cells: Cell[] = [];
		let col = +(child(trPr, 'w:gridBefore')?.attrs['w:val'] ?? 0);
		const tcs = els(tr).flatMap((k) => (k.name === 'w:tc' ? [k] : k.name === 'w:sdt' ? children(child(k, 'w:sdtContent'), 'w:tc') : []));
		for (const tc of tcs) {
			const tcPr = child(tc, 'w:tcPr');
			const span = +(child(tcPr, 'w:gridSpan')?.attrs['w:val'] ?? 1);
			const vm = child(tcPr, 'w:vMerge');
			const vmerge = vm ? (vm.attrs['w:val'] === 'restart' ? 'restart' : 'continue') : null;
			if (vmerge === 'continue' && open.has(col)) {
				open.get(col)!.cell.rowspan++;
				col += span;
				continue;
			}
			const content = blocks(tc, ctx).flatMap((b) => ('Paragraph' in b ? [b.Paragraph] : tableParas(b.Table)));
			const fill = child(tcPr, 'w:shd')?.attrs['w:fill'];
			const cell: Cell = { content: content.length ? content : [{ content: [] }], rowspan: 1, colspan: span, background_color: fill && /^[0-9a-f]{6}$/i.test(fill) ? '#' + fill : null };
			if (vmerge === 'restart') open.set(col, { cell, col, span });
			else for (let c = col; c < col + span; c++) open.delete(c);
			cells.push(cell);
			col += span;
		}
		rows.push({ cells, is_header: !!child(trPr, 'w:tblHeader') || undefined });
	}
	return { rows, has_header: rows[0]?.is_header };
}
/** 칸 안의 표는 줄마다 탭으로 이은 문단으로 */
function tableParas(t: Table): Paragraph[] {
	return tableGrid(t).map((r) => ({ content: [{ Text: { text: r.join('\t') } }] }));
}

// ── 텍스트·Markdown ──
function toText(j: HwpJson): string {
	const out: string[] = [];
	for (const s of j.sections)
		for (const b of s.content) {
			if ('Paragraph' in b) out.push(paragraphText(b.Paragraph));
			else for (const r of b.Table.rows) for (const c of r.cells) out.push(c.content.map(paragraphText).join('\n'));
		}
	return out.join('\n') + '\n';
}

const mdEsc = (s: string) => s.replace(/([\\`*_[\]<>])/g, '\\$1');
function inlineMd(c: Inline): string {
	if (c === 'LineBreak' || (typeof c === 'object' && 'LineBreak' in c)) return '  \n';
	if ('Text' in c) {
		const s = c.Text.style;
		let t = mdEsc(c.Text.text);
		if (!t.trim()) return t;
		const [lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(t)!.slice(1);
		t = core;
		if (s?.bold) t = `**${t}**`;
		if (s?.italic) t = `*${t}*`;
		if (s?.strikethrough) t = `~~${t}~~`;
		if (s?.superscript) t = `<sup>${t}</sup>`;
		if (s?.subscript) t = `<sub>${t}</sub>`;
		return lead + t + trail;
	}
	if ('Link' in c) return `[${mdEsc(c.Link.text)}](${c.Link.url})`;
	if ('Image' in c) return `![${c.Image.alt_text ?? ''}](assets/${c.Image.id})`;
	if ('Equation' in c) return `$${c.Equation.latex ?? c.Equation.script}$`;
	if ('Footnote' in c) return `^[${c.Footnote}]`;
	return '';
}
function paraMd(p: Paragraph): string {
	let s = p.content.map(inlineMd).join('');
	const h = p.style?.heading_level;
	if (h) return '#'.repeat(Math.min(h, 6)) + ' ' + s.trim();
	// 목록 글머리: • → -, 번호는 그대로
	const ind = '  '.repeat(p.style?.indent_level ?? 0);
	if (s.startsWith('• ')) return ind + '- ' + s.slice(2);
	if (/^(\d+|[a-zA-Z]|[ivx]+|[가-하])\. /.test(s) && p.style?.indent_level !== undefined) return ind + s;
	s = s.replace(/^(\d+)\. /, '$1\\. ');
	return s;
}
function toMarkdown(j: HwpJson): string {
	const out: string[] = [];
	for (const s of j.sections)
		for (const b of s.content) {
			if ('Paragraph' in b) {
				const m = paraMd(b.Paragraph);
				const listy = b.Paragraph.style?.indent_level !== undefined;
				// 목록끼리는 붙이고, 나머지는 빈 줄로 띄운다
				if (out.length && !(listy && out[out.length - 1].startsWith('\u0000'))) out.push('');
				out.push((listy ? '\u0000' : '') + m);
			} else {
				if (out.length) out.push('');
				out.push(toMarkdownTable(tableGrid(b.Table)));
			}
		}
	return (
		out
			.map((l) => l.replace(/^\u0000/, ''))
			.join('\n')
			.replace(/\n{3,}/g, '\n\n')
			.trim() + '\n'
	);
}
