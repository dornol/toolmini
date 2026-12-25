/**
 * Markdown → HTML 파일 하나 (/md-to-pdf 의 HTML 저장·복사).
 * 미리보기 본문(그림은 data: 로, 다이어그램은 SVG 로 바꾼 것)에 제목 앵커와 목차를 붙이고, 인쇄용 스타일에 화면용 폭을 더한다.
 * 만든 문서는 W3C Nu HTML Checker 로 검사한다 (tests/fixtures/md-html).
 */
import { escapeHtml } from './utils.js';

export type Heading = { level: number; id: string; text: string };
export type ExportOptions = { title: string; css: string; body: string; toc: boolean; lang?: string };

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
/** 태그를 빼고 글자만 (제목 텍스트) */
export function textOf(html: string): string {
	return html
		.replace(/<[^<>]*>/g, '')
		.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
			e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENTITIES[e.toLowerCase()] ?? m)
		)
		.replace(/\s+/g, ' ')
		.trim();
}

/** GitHub 식 앵커 (github-slugger 와 같게): 소문자, 글자·숫자·-·_ 만 남기고 공백은 -. 겹치면 -1, -2 */
export const slug = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
export function slugger() {
	const seen = new Map<string, number>();
	return (text: string) => {
		const base = slug(text);
		let id = base;
		while (seen.has(id)) {
			const n = seen.get(base)! + 1;
			seen.set(base, n);
			id = `${base}-${n}`;
		}
		seen.set(id, 0);
		return id;
	};
}

/** h1~h3 에 id 를 달고(이미 있으면 그대로) 목록을 돌려준다 */
export function anchorHeadings(body: string, maxLevel = 3): { body: string; headings: Heading[] } {
	const next = slugger();
	const headings: Heading[] = [];
	const out = body.replace(/<h([1-6])(\s[^>]*)?>([\s\S]*?)<\/h\1>/g, (m, lv: string, attrs = '', inner: string) => {
		const level = +lv;
		if (level > maxLevel) return m;
		const text = textOf(inner);
		const has = /\sid\s*=\s*"([^"]*)"/.exec(attrs);
		const id = has ? has[1] : next(text) || next('section');
		headings.push({ level, id, text });
		return has ? m : `<h${lv}${attrs} id="${id}">${inner}</h${lv}>`;
	});
	return { body: out, headings };
}

/** 목차: 제목 단계를 따라 중첩한 목록 */
export function tocHtml(hs: Heading[]): string {
	if (!hs.length) return '';
	const min = Math.min(...hs.map((h) => h.level));
	let html = '';
	let depth = 0;
	for (const h of hs) {
		const d = h.level - min + 1;
		if (d > depth) html += '<ul><li>'.repeat(d - depth).replace(/<li>$/, '') + '<li>';
		else {
			html += '</li>';
			if (d < depth) html += '</ul></li>'.repeat(depth - d);
			html += '<li>';
		}
		depth = d;
		html += `<a href="#${escapeAttr(h.id)}">${escapeHtml(h.text)}</a>`;
	}
	html += '</li>' + '</ul></li>'.repeat(depth - 1) + '</ul>';
	return `<nav class="toc" aria-label="목차"><p class="toc-title">목차</p>${html}</nav>`;
}
const escapeAttr = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');

const SCREEN_CSS = `
@media screen { body { max-width: 860px; margin: 0 auto; } }
.toc { margin: 0 0 2em; padding: 12px 18px; border: 1px solid #d1d9e0; border-radius: 6px; background: #f6f8fa; break-inside: avoid; }
.toc-title { margin: 0 0 .4em; font-weight: 600; }
.toc ul { margin: 0; padding-left: 1.2em; }
.toc a { text-decoration: none; }
`;

/** 그대로 열리는 HTML 문서 하나 */
export function standaloneHtml(o: ExportOptions): string {
	const { body, headings } = anchorHeadings(o.body);
	const toc = o.toc ? tocHtml(headings) : '';
	const title = escapeHtml(o.title.trim() || headings[0]?.text || 'document');
	return `<!doctype html>
<html lang="${escapeAttr(o.lang ?? 'ko')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${o.css}${SCREEN_CSS}</style>
</head>
<body>
${toc}${body}
</body>
</html>
`;
}
