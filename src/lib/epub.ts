// txt → EPUB 3 (EPUB 2 리더용 toc.ncx 도 함께). 외부 라이브러리 없이 zip.ts 의 writeZip 으로 묶는다.
// 확인: tests/unit/epub.test.mjs 가 만든 epub 을 우리 zip 읽기와 Python zipfile·xml.etree(엄격 파싱·참조 검사)로 다시 읽는다
import { decode } from './csv';
import { writeZip, type ZipInput } from './zip';
import { uuidv4 } from './ids';

export { decode };

export type Chapter = {
	title: string;
	/** 본문 줄 (제목 줄은 빼고) */
	lines: string[];
	/** 글에 제목 줄이 있던 장이면 true: 본문 위에 제목을 보여 준다. 앞부분·크기로 나눈 조각은 false */
	heading: boolean;
};

export type Pattern = { id: string; label: string; re: RegExp };

/** 장 제목 줄로 볼 수 있는 길이 */
const MAX_HEADING = 60;

// 제목 뒤에 글자가 바로 붙으면 제목이 아니다 (「3장의 종이」 같은 본문)
const AFTER = String.raw`(?=$|[^\p{L}\p{N}])`;
export const PATTERNS: Pattern[] = [
	{ id: 'ko', label: '제 1 화 · 1장 · 3편 · 제일장', re: new RegExp(String.raw`^\s*[<〈《【\[]?\s*(?:제?\s*\d{1,4}|제\s*[일이삼사오육칠팔구십백]+)\s*(?:화|장|편|부|권|회|막|절)${AFTER}`, 'u') },
	{ id: 'en', label: 'Chapter 1 · Ch.2 · Episode 3', re: /^\s*(?:chapter|chap\.|ch\.|episode|ep\.|part)\s*(?:\d+|[ivxlc]+)(?=$|[^\p{L}\p{N}])/iu },
	{ id: 'bracket', label: '<1> · 【제목】 · [1] · 《제목》', re: /^\s*[<〈《【[][^<>〈〉《》【】[\]]{1,40}[>〉》】\]]\s*$/u },
	{ id: 'md', label: '# 제목 (Markdown)', re: /^\s*#{1,3}\s+\S/u },
	{ id: 'num', label: '숫자만 있는 줄 (1 · 2. · 03)', re: /^\s*\d{1,4}\s*\.?\s*$/u }
];
/** 어느 방식이든 같이 장으로 잡는 줄 */
const SPECIAL = /^\s*[<〈《【[]?\s*(?:프롤로그|에필로그|서장|종장|외전|후기|작가의\s*말|작가\s*후기|prologue|epilogue|afterword)(?:\s*\d{1,3})?\s*[>〉》】\]]?\s*(?:[:.\-–—~].{0,40})?$/iu;

export type SplitMode = 'auto' | 'none' | 'custom' | (typeof PATTERNS)[number]['id'];
export type SplitOptions = {
	mode: SplitMode;
	/** mode 가 custom 일 때 정규식 (대소문자 무시) */
	custom?: string;
	/** 제목 줄이 없을 때 이 글자 수쯤에서 나눈다 (리더가 큰 파일 하나를 느리게 연다) */
	partChars?: number;
};
export type SplitResult = { chapters: Chapter[]; /** 실제로 쓴 방식 (auto 가 고른 것). 못 찾으면 null */ used: string | null; error?: string };

export function normalize(text: string): string[] {
	return text
		.replace(/^﻿/, '')
		.split(/\r\n|\r|\n/)
		// 줄 끝 공백(전각 공백 포함)은 trimEnd 로: 지우는 글자가 \s 와 같고, [\s　]+$ 는 공백이 길게 이어진 뒤 글자가 오면 자리마다 끝까지 훑는다
		.map((l) => l.trimEnd());
}

function isHeading(line: string, re: RegExp | null, special: boolean): boolean {
	if (!line.trim() || line.length > MAX_HEADING) return false;
	return (re !== null && re.test(line)) || (special && SPECIAL.test(line));
}

/** 숫자만 있는 줄은 번호가 대체로 커져야 장 번호로 본다 (본문 속 숫자 줄과 구별) */
function increasing(lines: string[]): boolean {
	const n = lines.map((l) => parseInt(l, 10));
	let up = 0;
	for (let i = 1; i < n.length; i++) if (n[i] > n[i - 1]) up++;
	return n.length >= 3 && up >= (n.length - 1) * 0.8;
}

/** 자동: 제목 줄이 가장 많이 잡히는 방식 (2개 이상). 같으면 PATTERNS 순서 */
export function detect(lines: string[]): Pattern | null {
	let best: Pattern | null = null;
	let bestN = 1;
	for (const p of PATTERNS) {
		const hits = lines.filter((l) => isHeading(l, p.re, false));
		if (p.id === 'num' && !increasing(hits)) continue;
		if (hits.length > bestN) (best = p), (bestN = hits.length);
	}
	return best;
}

export function split(text: string, opts: SplitOptions): SplitResult {
	const lines = normalize(text);
	let re: RegExp | null = null;
	let used: string | null = null;
	let error: string | undefined;
	if (opts.mode === 'custom') {
		const src = (opts.custom ?? '').trim();
		if (src) {
			try {
				re = new RegExp(src, 'iu');
				used = 'custom';
			} catch (e) {
				error = `정규식 오류: ${e instanceof Error ? e.message : e}`;
			}
		}
	} else if (opts.mode === 'auto') {
		const p = detect(lines);
		if (p) (re = p.re), (used = p.id);
	} else if (opts.mode !== 'none') {
		const p = PATTERNS.find((x) => x.id === opts.mode);
		if (p) (re = p.re), (used = p.id);
	}
	const special = used !== null && used !== 'custom';
	const chapters: Chapter[] = [];
	let cur: Chapter = { title: '앞부분', lines: [], heading: false };
	if (re || special) {
		for (const l of lines) {
			if (isHeading(l, re, special)) {
				chapters.push(cur);
				cur = { title: headingText(l), lines: [], heading: true };
			} else cur.lines.push(l);
		}
	} else cur.lines = lines;
	chapters.push(cur);
	// 내용 없는 앞부분은 버린다
	let out = chapters.filter((c) => c.heading || c.lines.some((l) => l.trim()));
	if (out.length === 1 && !out[0].heading) {
		// 제목 줄을 못 찾았거나 나누지 않기: 크기로 나눈다
		used = null;
		out = bySize(out[0].lines, opts.partChars ?? 30000);
	}
	for (const c of out) trimBlank(c.lines);
	return { chapters: out, used, error };
}

function headingText(line: string): string {
	return line.trim().replace(/^#{1,3}\s+/, '').replace(/\s+/g, ' ');
}

function trimBlank(lines: string[]) {
	while (lines.length && !lines[0].trim()) lines.shift();
	while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
}

/** 빈 줄(없으면 아무 줄) 경계에서 partChars 쯤마다 자른다 */
function bySize(lines: string[], partChars: number): Chapter[] {
	const total = lines.reduce((s, l) => s + l.length + 1, 0);
	if (total <= partChars * 1.5) return [{ title: '본문', lines, heading: false }];
	const parts: string[][] = [];
	let cur: string[] = [];
	let n = 0;
	for (const l of lines) {
		cur.push(l);
		n += l.length + 1;
		if ((n >= partChars && !l.trim()) || n >= partChars * 1.5) parts.push(cur), (cur = []), (n = 0);
	}
	if (cur.some((l) => l.trim())) parts.push(cur);
	return parts.map((p, i) => ({ title: `${i + 1}`, lines: p, heading: false }));
}

// ── 문단 ──
export type ParaOptions = {
	/** 빈 줄: keep 은 빈 줄 여러 개를 한 칸 띄움으로, drop 은 없앤다 */
	blank: 'keep' | 'drop';
	/** 빈 줄로 나뉜 덩어리 안의 줄을 한 문단으로 이어 붙인다 (일정 폭에서 강제로 줄 바꾼 txt) */
	join: boolean;
};
/** 문단 목록. '' 은 한 칸 띄움 */
export function paragraphs(lines: string[], o: ParaOptions): string[] {
	const out: string[] = [];
	let buf: string[] = [];
	const flush = () => {
		if (buf.length) out.push(buf.join(' ')), (buf = []);
	};
	for (const raw of lines) {
		const l = raw.trim();
		if (!l) {
			flush();
			if (o.blank === 'keep' && out.length && out[out.length - 1] !== '') out.push('');
			continue;
		}
		if (o.join) buf.push(l);
		else out.push(l);
	}
	flush();
	while (out.length && out[out.length - 1] === '') out.pop();
	return out;
}

// ── EPUB ──
export type Cover = { data: Uint8Array; type: string };
export type BookOptions = ParaOptions & {
	title: string;
	author?: string;
	lang?: string;
	/** 문단 첫 줄 들여쓰기 */
	indent: boolean;
	cover?: Cover;
	/** 시험용: 고정 식별자·수정 시각 */
	id?: string;
	modified?: Date;
};

export const COVER_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };

/** XML 에 쓸 수 없는 제어 문자·짝 없는 서로게이트를 빼고 이스케이프 */
export function esc(s: string): string {
	return s
		.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

/** 파일 이름에서 책 제목 짐작: 확장자, 끝의 「1-300화」「완결」「(완)」 같은 꼬리 */
export function guessTitle(fileName: string): string {
	let t = fileName.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
	// 꼬리 「(완결)」 「1-100화」 는 끝쪽에만 있다: 정규식은 끝 100글자에만 (\s* 가 겹쳐 공백 덩어리가 길면 몇 분 걸린다)
	const tail = (re: RegExp) => {
		const at = Math.max(0, t.length - 100);
		t = t.slice(0, at) + t.slice(at).replace(re, '');
	};
	for (let i = 0; i < 3; i++) {
		t = t.trim();
		tail(/\s*[([]?\s*(?:완결|완|외전\s*포함|txt)\s*[)\]]?\s*$/iu);
		tail(/\s*[([]?\s*\d{1,4}\s*[-~]\s*\d{1,4}\s*(?:화|권|편)?\s*[)\]]?\s*$/u);
		t = t.trim();
	}
	return t || '제목 없음';
}

const fileOf = (i: number) => `c${String(i + 1).padStart(4, '0')}.xhtml`;

function xhtml(lang: string, title: string, body: string, css = '../style.css'): string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${esc(lang)}" lang="${esc(lang)}">
<head>
<title>${esc(title)}</title>
<link rel="stylesheet" type="text/css" href="${css}"/>
</head>
<body>
${body}
</body>
</html>
`;
}

export function chapterXhtml(c: Chapter, o: Pick<BookOptions, 'blank' | 'join'> & { lang: string }): string {
	const ps = paragraphs(c.lines, o).map((p) => (p === '' ? '<p class="blank">&#160;</p>' : `<p>${esc(p)}</p>`));
	const head = c.heading ? `<h2>${esc(c.title)}</h2>\n` : '';
	return xhtml(o.lang, c.title, `<section epub:type="chapter">\n${head}${ps.join('\n')}\n</section>`);
}

function css(indent: boolean): string {
	return `body { margin: 0 0.5em; line-height: 1.7; word-break: keep-all; overflow-wrap: break-word; }
h2 { font-size: 1.3em; margin: 1.5em 0 1.2em; text-align: center; }
p { margin: 0; text-indent: ${indent ? '1em' : '0'}; }
p.blank { text-indent: 0; }
.cover { margin: 0; padding: 0; text-align: center; }
.cover img { max-width: 100%; max-height: 100vh; }
`;
}

export async function buildEpub(chapters: Chapter[], o: BookOptions): Promise<Uint8Array> {
	const lang = o.lang || 'ko';
	const title = o.title.trim() || '제목 없음';
	const id = o.id ?? `urn:uuid:${uuidv4()}`;
	const modified = (o.modified ?? new Date()).toISOString().replace(/\.\d+Z$/, 'Z');
	const coverExt = o.cover ? COVER_TYPES[o.cover.type] : undefined;
	if (o.cover && !coverExt) throw new Error(`표지 그림은 JPG·PNG·GIF·WebP 만 넣을 수 있습니다 (${o.cover.type || '알 수 없는 형식'})`);
	if (!chapters.length) chapters = [{ title, lines: [], heading: false }];

	const files: ZipInput[] = [
		{ name: 'mimetype', data: 'application/epub+zip', store: true },
		{
			name: 'META-INF/container.xml',
			data: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles>
<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
</rootfiles>
</container>
`
		}
	];

	const manifest: string[] = [
		'<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
		'<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
		'<item id="css" href="style.css" media-type="text/css"/>'
	];
	const spine: string[] = [];
	if (o.cover && coverExt) {
		manifest.push(`<item id="cover-image" href="images/cover.${coverExt}" media-type="${o.cover.type}" properties="cover-image"/>`);
		manifest.push('<item id="cover" href="text/cover.xhtml" media-type="application/xhtml+xml"/>');
		spine.push('<itemref idref="cover"/>');
	}
	chapters.forEach((_, i) => {
		const f = fileOf(i);
		manifest.push(`<item id="${f.replace('.xhtml', '')}" href="text/${f}" media-type="application/xhtml+xml"/>`);
		spine.push(`<itemref idref="${f.replace('.xhtml', '')}"/>`);
	});

	files.push({
		name: 'OEBPS/content.opf',
		data: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${esc(lang)}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${esc(id)}</dc:identifier>
<dc:title>${esc(title)}</dc:title>
${o.author?.trim() ? `<dc:creator>${esc(o.author.trim())}</dc:creator>\n` : ''}<dc:language>${esc(lang)}</dc:language>
<meta property="dcterms:modified">${modified}</meta>
${o.cover ? '<meta name="cover" content="cover-image"/>\n' : ''}</metadata>
<manifest>
${manifest.join('\n')}
</manifest>
<spine toc="ncx">
${spine.join('\n')}
</spine>
</package>
`
	});

	const navItems = chapters.map((c, i) => `<li><a href="text/${fileOf(i)}">${esc(c.title)}</a></li>`).join('\n');
	files.push({
		name: 'OEBPS/nav.xhtml',
		data: xhtml(lang, title, `<nav epub:type="toc" id="toc">\n<h1>차례</h1>\n<ol>\n${navItems}\n</ol>\n</nav>`, 'style.css')
	});
	const navPoints = chapters
		.map((c, i) => `<navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${esc(c.title)}</text></navLabel><content src="text/${fileOf(i)}"/></navPoint>`)
		.join('\n');
	files.push({
		name: 'OEBPS/toc.ncx',
		data: `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${esc(lang)}">
<head>
<meta name="dtb:uid" content="${esc(id)}"/>
<meta name="dtb:depth" content="1"/>
<meta name="dtb:totalPageCount" content="0"/>
<meta name="dtb:maxPageNumber" content="0"/>
</head>
<docTitle><text>${esc(title)}</text></docTitle>
<navMap>
${navPoints}
</navMap>
</ncx>
`
	});
	files.push({ name: 'OEBPS/style.css', data: css(o.indent) });
	if (o.cover && coverExt) {
		files.push({ name: `OEBPS/images/cover.${coverExt}`, data: o.cover.data });
		files.push({
			name: 'OEBPS/text/cover.xhtml',
			data: xhtml(lang, title, `<section epub:type="cover" class="cover">\n<img src="../images/cover.${coverExt}" alt="${esc(title)}"/>\n</section>`)
		});
	}
	chapters.forEach((c, i) => files.push({ name: `OEBPS/text/${fileOf(i)}`, data: chapterXhtml(c, { ...o, lang }) }));
	return writeZip(files, o.modified);
}

// ── 여러 권 ──
/** 파일 이름에 쓸 수 없는 글자를 _ 로, 너무 긴 이름은 자른다 (확장자 빼고) */
export function safeName(title: string): string {
	const s = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
	return [...(s || '제목 없음')].slice(0, 100).join('');
}

/** 같은 이름이 있으면 「이름 (2).epub」 처럼 번호를 붙인다 (대소문자 무시: 윈도·macOS 에서 겹친다) */
export function uniqueNames(titles: string[], ext = '.epub'): string[] {
	const seen = new Set<string>();
	return titles.map((t) => {
		const base = safeName(t);
		let name = base + ext;
		for (let n = 2; seen.has(name.toLowerCase()); n++) name = `${base} (${n})${ext}`;
		seen.add(name.toLowerCase());
		return name;
	});
}

/** 만든 epub 여러 개를 zip 하나로. epub 은 이미 압축돼 있어 그대로 저장한다 */
export function bundle(books: { title: string; data: Uint8Array }[]): Promise<Uint8Array> {
	const names = uniqueNames(books.map((b) => b.title));
	return writeZip(books.map((b, i) => ({ name: names[i], data: b.data, store: true })));
}
