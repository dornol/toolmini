// HTML → Markdown (GFM). 붙여 넣은 웹 페이지·위키·메일 조각을 Markdown 으로: 제목·문단·목록(중첩·번호 시작·할 일)·인용·코드 블록(언어)·표(정렬)·
// 링크·그림·굵게·기울임·취소선·인라인 코드·줄바꿈. Markdown 으로 쓸 수 없는 것(밑줄·위첨자·색)은 옵션에 따라 HTML 그대로 남기거나 글만.
// 확인: GFM 명세 예제의 HTML(cmark-gfm 출력)을 Markdown 으로 바꾸고 다시 cmark-gfm 으로 그려 같은 HTML 이 나오는지 (tests/fixtures/html2md)
import { parseHtml, attr, elems, textOf, serialize, type Elem, type Node } from './htmlparse.js';

export type Html2MdOptions = {
	/** Markdown 에 없는 태그(u·sup·sub·mark·kbd·details …): 'keep' 은 HTML 그대로, 'text' 는 글만 */
	unknown: 'keep' | 'text';
	/** 글머리표 */
	bullet: '-' | '*' | '+';
	/** 링크 주소가 글자와 같으면 <주소> 로 */
	autolink: boolean;
};
export const DEFAULT_HTML2MD: Html2MdOptions = { unknown: 'keep', bullet: '-', autolink: true };

const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'center', 'dd', 'details', 'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'html', 'li', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul', '#root']);
const DROP = new Set(['script', 'style', 'head', 'title', 'meta', 'link', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'object', 'embed', 'button', 'select', 'option', 'textarea']);
const KEEP_INLINE = new Set(['u', 'ins', 'sup', 'sub', 'mark', 'kbd', 'abbr', 'small', 'q', 'cite', 'dfn', 'samp', 'var', 'time']);

const isBlock = (n: Node) => n.type === 'el' && (BLOCK.has(n.name) || (n.name === 'details'));

/** 글 안의 Markdown 기호를 \ 로 */
function escapeText(s: string, atLineStart: boolean): string {
	let out = s.replace(/([\\`*[\]<>~])/g, '\\$1');
	// _ 는 양쪽이 글자·숫자(낱말 안)면 강조가 되지 않으므로 그대로
	const wordy = /[\p{L}\p{N}]/u;
	out = out.replace(/_/g, (_m, i: number, all: string) => (wordy.test(all[i - 1] ?? '') && wordy.test(all[i + 1] ?? '') ? '_' : '\\_'));
	out = out.replace(/&(?=#?[A-Za-z0-9]+;)/g, '\\&');
	if (atLineStart) {
		out = out.replace(/^(\s*)(#{1,6}|[+-])(?=\s|$)/, '$1\\$2');
		out = out.replace(/^(\s*)(\d+)([.)])(?=\s|$)/, '$1$2\\$3');
		out = out.replace(/^(\s*)(=+|-+)\s*$/, '$1\\$2');
	}
	return out;
}

type Ctx = { o: Html2MdOptions; pre: boolean; table: boolean; em?: number };

/** 인라인 내용 → 한 덩어리 글 (줄바꿈은 br 만) */
function inline(nodes: Node[], c: Ctx): string {
	let s = '';
	for (const n of nodes) {
		const t = inlineNode(n, c);
		// 글 끝의 ! 뒤에 링크가 오면 그림이 된다
		if (t.startsWith('[') && /(^|[^\\])!$/.test(s)) s = s.slice(0, -1) + '\\!';
		s += t;
	}
	return s;
}

function wrapEmph(inner: string, mark: string): string {
	if (!inner.trim()) return inner;
	// 앞뒤 공백은 밖으로 (안에 있으면 강조가 되지 않는다)
	const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!;
	return `${m[1]}${mark}${m[2]}${mark}${m[3]}`;
}

function codeSpan(t: string, table = false): string {
	// 표 안에서는 코드 안의 | 도 \| 로 (GFM 은 칸을 먼저 나눈다)
	if (table) t = t.replace(/\|/g, '\\|');
	const runs = t.match(/`+/g) ?? [];
	let n = 1;
	while (runs.some((r) => r.length === n)) n++;
	const fence = '`'.repeat(n);
	const pad = /^`|`$/.test(t) || (/^ /.test(t) && /[^ ]/.test(t) && / $/.test(t)) ? ' ' : '';
	return fence + pad + t + pad + fence;
}

function urlPart(u: string): string {
	if (!u) return '<>';
	u = u.replace(/[\t\n\r]/g, (ch) => encodeURIComponent(ch));
	if (/[\s()<>]/.test(u)) return '<' + u.replace(/[<>]/g, (ch) => encodeURIComponent(ch)) + '>';
	return u.replace(/\\/g, '\\\\');
}
const titlePart = (t: string | undefined) => (t ? ` "${t.replace(/(["\\])/g, '\\$1')}"` : '');

function inlineNode(n: Node, c: Ctx): string {
	if (n.type === 'comment') return '';
	if (n.type === 'text') {
		const t = n.text.replace(/[\t\n\r ]+/g, ' ');
		return escapeText(t, false).replace(/\|/g, c.table ? '\\|' : '|');
	}
	const e = n;
	if (DROP.has(e.name)) return '';
	switch (e.name) {
		case 'br':
			return c.table ? '<br>' : '\\\n';
		case 'strong':
		case 'b':
			if (styleMarks(e).bold === false) return inline(e.kids, c);
			return wrapEmph(inline(e.kids, c), '**');
		case 'span': {
			const m = styleMarks(e);
			let t = inline(e.kids, m.italic ? { ...c, em: (c.em ?? 0) + 1 } : c);
			if (m.strike) t = wrapEmph(t, '~~');
			if (m.italic) t = wrapEmph(t, c.em ? '_' : '*');
			if (m.bold) t = wrapEmph(t, '**');
			return t;
		}
		case 'em':
		case 'i':
		case 'cite':
			if (e.name === 'cite' && c.o.unknown === 'keep') break;
			// 기울임 안의 기울임은 _ 로 (** 가 되면 굵게가 된다)
			return wrapEmph(inline(e.kids, { ...c, em: (c.em ?? 0) + 1 }), c.em ? '_' : '*');
		case 'del':
		case 's':
		case 'strike':
			return wrapEmph(inline(e.kids, c), '~~');
		case 'code':
		case 'tt':
			return codeSpan(textOf(e).replace(/\n/g, ' '), c.table);
		case 'a': {
			const href = attr(e, 'href');
			const label = inline(e.kids, c);
			if (href === undefined) return label;
			// 제목 옆 고리 (#·¶·🔗) 는 버린다
			if (href.startsWith('#') && /^\s*(#|¶|§|🔗|\\#)\s*$/u.test(label)) return '';
			const plain = textOf(e).trim();
			if (c.o.autolink && plain && (plain === href || 'mailto:' + plain === href) && /^[a-z][a-z0-9+.-]{1,31}:[^\s<>]*$/i.test(href) && !attr(e, 'title')) return `<${plain === href ? href : plain}>`;
			return `[${label}](${urlPart(href)}${titlePart(attr(e, 'title'))})`;
		}
		case 'img': {
			const src = attr(e, 'src') ?? '';
			const alt = (attr(e, 'alt') ?? '').replace(/([\\[\]])/g, '\\$1');
			return `![${alt}](${urlPart(src)}${titlePart(attr(e, 'title'))})`;
		}
		case 'input':
			return '';
	}
	if (KEEP_INLINE.has(e.name) && c.o.unknown === 'keep') return serialize(e);
	return inline(e.kids, c);
}

/** 블록 목록 → 줄들 (블록 사이 빈 줄) */
const listBlock = new WeakSet<string[]>();
const hasBlock = (e: Elem): boolean => e.kids.some((k) => k.type === 'el' && (isBlock(k) || hasBlock(k)));
/** 다시 나눈다 (빈 줄 기준) — 안쪽 blocks 결과를 바깥 블록 목록에 넣을 때 */
function splitBlocks(lines: string[]): string[][] {
	const out: string[][] = [[]];
	let fence = '';
	for (const l of lines) {
		const f = /^ {0,3}(`{3,}|~{3,})/.exec(l)?.[1];
		if (f && (!fence || (f[0] === fence[0] && f.length >= fence.length))) fence = fence ? '' : f;
		if (!l && !fence && !/^\s/.test(l)) out.push([]);
		else out[out.length - 1].push(l);
	}
	return out.filter((b) => b.length);
}
/** style 속성에서 굵게·기울임·취소선 (구글 문서·워드에서 복사한 span) */
function styleMarks(e: Elem): { bold?: boolean; italic?: boolean; strike?: boolean } {
	const st = (attr(e, 'style') ?? '').toLowerCase();
	const w = /font-weight\s*:\s*([a-z0-9]+)/.exec(st)?.[1];
	return {
		bold: w ? w === 'bold' || w === 'bolder' || +w >= 600 : undefined,
		italic: /font-style\s*:\s*italic/.test(st) || undefined,
		strike: /text-decoration[a-z-]*\s*:[^;]*line-through/.test(st) || undefined
	};
}
function blocks(nodes: Node[], c: Ctx, tight = false): string[] {
	const out: string[][] = [];
	let run: Node[] = [];
	const flush = () => {
		if (!run.length) return;
		const t = inline(run, c).replace(/^[ \t]+|[ \t]+$/g, '').replace(/ *\\\n */g, '\\\n').replace(/\\\n$/, '');
		run = [];
		if (t.trim()) out.push(paragraphLines(t));
	};
	for (const n of nodes) {
		if (n.type === 'el' && DROP.has(n.name)) continue;
		if (n.type === 'el' && !isBlock(n) && hasBlock(n)) {
			// 구글 문서는 전체를 <b style="font-weight:normal"> 로 감싼다: 안에 블록이 있는 인라인 태그는 없는 셈 친다
			flush();
			out.push(...splitBlocks(blocks(n.kids, c, tight)));
			continue;
		}
		if (isBlock(n)) {
			flush();
			const b = block(n as Elem, c);
			if (b.length) out.push(b);
			if (b.length && ['ul', 'ol', 'menu', 'dir'].includes((n as Elem).name)) listBlock.add(b);
		} else run.push(n);
	}
	flush();
	const lines: string[] = [];
	// 같은 종류 목록이 붙어 있으면 하나로 합쳐지므로 기호를 바꾼다 (- → *, 1. → 1))
	for (let i = 1; i < out.length; i++) {
		const kind = (b: string[]) => (/^[-*+] /.test(b[0]) || /^[-*+]$/.test(b[0]) ? 'ul' : /^\d+[.)]( |$)/.test(b[0]) ? 'ol' : '');
		const k = kind(out[i]);
		if (k && kind(out[i - 1]) === k && listBlock.has(out[i]) && listBlock.has(out[i - 1])) {
			const prev = out[i - 1][0];
			const m = k === 'ul' ? prev[0] : /^\d+([.)])/.exec(prev)![1];
			const alt = k === 'ul' ? (m === '-' ? '*' : '-') : m === '.' ? ')' : '.';
			const width = (l: string) => /^(\d+[.)]|[-*+])/.exec(l)![0].length;
			out[i] = out[i].map((l) => (/^(\d+[.)]|[-*+])( |$)/.test(l) ? (k === 'ul' ? alt + l.slice(1) : l.slice(0, width(l) - 1) + alt + l.slice(width(l))) : l));
			listBlock.add(out[i]);
		}
	}
	for (const [i, b] of out.entries()) {
		if (i && !tight) lines.push('');
		lines.push(...b);
	}
	return lines;
}

/** 문단 글: 줄 앞에서만 뜻이 생기는 기호를 줄마다 막는다 */
function paragraphLines(t: string): string[] {
	return t.split('\n').map((l, i) => {
		let x = i === 0 ? l : l.replace(/^ +/, '');
		x = x.replace(/^(\s*)(#{1,6}|[+-])(?=\s|$)/, '$1\\$2').replace(/^(\s*)(\d+)([.)])(?=\s|$)/, '$1$2\\$3').replace(/^(\s*)(=+|-+)\s*$/, '$1\\$2');
		// 네 칸 이상 들여쓰면 코드 블록
		return x.replace(/^ {4,}/, '');
	});
}

function fenceFor(code: string, ch = '`'): string {
	let n = 3;
	const re = new RegExp(`^ {0,3}${ch === '`' ? '`' : '~'}{3,}`, 'gm');
	for (const m of code.match(re) ?? []) n = Math.max(n, m.trim().length + 1);
	return ch.repeat(n);
}

function block(e: Elem, c: Ctx): string[] {
	const name = e.name;
	if (/^h[1-6]$/.test(name)) {
		const t = inline(e.kids, c).replace(/\\\n/g, ' ').trim();
		return [`${'#'.repeat(+name[1])} ${t.replace(/#+$/, (m) => '\\' + m)}`.trimEnd()];
	}
	if (name === 'p' || name === 'dt' || name === 'dd' || name === 'summary' || name === 'figcaption') {
		const t = inline(e.kids, c).trim().replace(/ *\\\n */g, '\\\n').replace(/\\\n$/, '');
		if (!t) return [];
		const lines = paragraphLines(t);
		if (name === 'dt') lines[0] = `**${lines[0]}**`;
		return lines;
	}
	if (name === 'hr') return ['***'];
	if (name === 'pre') {
		const codeEl = elems(e).length === 1 && elems(e)[0].name === 'code' && e.kids.every((k) => k.type !== 'text' || !k.text.trim()) ? elems(e)[0] : null;
		const raw = textOf(codeEl ?? e);
		const code = raw.replace(/\n$/, '');
		const lang = ((codeEl && attr(codeEl, 'class')) ?? attr(e, 'class') ?? '').split(/\s+/).map((x) => /^(?:language|lang)-(\S+)/.exec(x)?.[1]).find(Boolean) ?? '';
		const fence = fenceFor(code, lang.includes('`') ? '~' : '`');
		return [fence + lang, ...(raw === '' ? [] : code.split('\n')), fence];
	}
	if (name === 'blockquote') {
		const inner = blocks(e.kids, c);
		if (!inner.length) return ['>'];
		return inner.map((l) => (l ? '> ' + l : '>'));
	}
	if (name === 'ul' || name === 'ol' || name === 'menu' || name === 'dir') return list(e, c);
	if (name === 'table') return table(e, c);
	if (name === 'details' && c.o.unknown === 'keep') {
		const sum = elems(e).find((x) => x.name === 'summary');
		const body = blocks(e.kids.filter((k) => k !== sum), c);
		return [`<details>${sum ? `<summary>${inline(sum.kids, c).trim()}</summary>` : ''}`, '', ...body, '', '</details>'];
	}
	if (name === 'li') return blocks(e.kids, c);
	return blocks(e.kids, c);
}

function list(e: Elem, c: Ctx): string[] {
	const ordered = e.name === 'ol';
	let n = ordered ? Number(attr(e, 'start') ?? 1) : 0;
	if (!Number.isFinite(n)) n = 1;
	const items = elems(e).filter((x) => x.name === 'li');
	// 문단이 든 항목이 있으면 느슨한 목록. 문서 편집기는 항목마다 <p dir="ltr"> 를 넣으므로 속성 있는 문단 하나는 촘촘한 목록으로
	const loose = items.some((li) => {
		const ps = elems(li).filter((k) => k.name === 'p');
		return ps.length > 1 || ps.some((p) => !p.attrs.length);
	});
	const out: string[] = [];
	for (const [i, li] of items.entries()) {
		const marker = ordered ? `${n + i}.` : c.o.bullet;
		const box = elems(li).find((k) => k.name === 'input' && attr(k, 'type') === 'checkbox') ?? (elems(li)[0]?.name === 'p' ? elems(elems(li)[0]).find((k) => k.name === 'input' && attr(k, 'type') === 'checkbox') : undefined);
		const task = box ? (box.attrs.some((a) => a[0] === 'checked') ? '[x] ' : '[ ] ') : '';
		let body = blocks(li.kids, c, !loose);
		// 글머리 바로 뒤가 다시 목록·코드면 빈 첫 줄
		const pad = ' '.repeat(marker.length + 1);
		if (!body.length) body = [''];
		if (task) body[0] = task + body[0].replace(/^\[[ x]\] /, '');
		// 항목 첫 줄이 글머리처럼 보이면 막는다
		const first = body[0];
		const lines = [first ? `${marker} ${first}` : marker, ...body.slice(1).map((l) => (l ? pad + l : ''))];
		if (i && loose) out.push('');
		out.push(...lines);
	}
	return out;
}

function table(e: Elem, c: Ctx): string[] {
	const rows: Elem[] = [];
	const collect = (x: Elem) => {
		for (const k of elems(x)) {
			if (k.name === 'tr') rows.push(k);
			else if (['thead', 'tbody', 'tfoot'].includes(k.name)) collect(k);
		}
	};
	collect(e);
	if (!rows.length) return [];
	const tc: Ctx = { ...c, table: true };
	const cells = rows.map((r) => elems(r).filter((x) => x.name === 'td' || x.name === 'th'));
	const width = Math.max(...cells.map((r) => r.length));
	const head = cells[0];
	const align = Array.from({ length: width }, (_, i) => {
		const h = head[i];
		const a = h ? (attr(h, 'align') ?? /text-align:\s*(left|right|center)/i.exec(attr(h, 'style') ?? '')?.[1] ?? '').toLowerCase() : '';
		return a === 'left' ? ':--' : a === 'right' ? '--:' : a === 'center' ? ':-:' : '---';
	});
	const cell = (x: Elem | undefined) => (x ? inline(x.kids.filter((k) => !isBlock(k) || true).flatMap((k) => (k.type === 'el' && isBlock(k) ? [...k.kids, { type: 'el', name: 'br', attrs: [], kids: [] } as Elem] : [k])), tc).trim().replace(/(<br>)+$/, '') : '');
	const line = (r: Elem[]) => '| ' + Array.from({ length: width }, (_, i) => cell(r[i])).join(' | ') + ' |';
	return [line(head), '| ' + align.join(' | ') + ' |', ...cells.slice(1).map(line)];
}

export function htmlToMarkdown(html: string, opts: Partial<Html2MdOptions> = {}): string {
	const o = { ...DEFAULT_HTML2MD, ...opts };
	const root = parseHtml(html);
	// <body> 가 있으면 그 안만
	const body = [...walkFind(root, 'body')][0] ?? root;
	const lines = blocks(body.kids, { o, pre: false, table: false });
	return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function* walkFind(e: Elem, name: string): Generator<Elem> {
	for (const k of elems(e)) {
		if (k.name === name) yield k;
		yield* walkFind(k, name);
	}
}
