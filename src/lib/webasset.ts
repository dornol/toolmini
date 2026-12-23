// 웹 자산: SVG 줄이기, data URI, 파비콘 세트, OG·트위터 메타 읽기. 모두 브라우저·node 양쪽에서 같게 돈다 (그림 읽기만 브라우저 canvas)
import { parseHtml, attr, elems, walk, serialize, textOf, type Elem, type Node } from './htmlparse.js';
import { encodePng, encodeIco, type Rgba } from './imgenc.js';

// ───────────────────────── SVG 줄이기 ─────────────────────────

export type SvgOptions = {
	/** 소수 자릿수 (좌표·크기·변환) */
	precision: number;
	/** 편집기 흔적 (Inkscape·Illustrator·Sketch·Figma 의 namespace, metadata, 주석) */
	editor: boolean;
	/** 쓰이지 않는 id */
	ids: boolean;
	/** <title>·<desc> 도 지움 (화면 읽기 프로그램이 읽는 이름이 사라짐) */
	title: boolean;
	/** viewBox 가 있으면 width·height 를 지워 크기를 CSS 로 */
	dims: boolean;
};
export const DEFAULT_SVG: SvgOptions = { precision: 3, editor: true, ids: true, title: false, dims: false };

const EDITOR_NS = /^(inkscape|sodipodi|sketch|serif|i|x|a|graph|figma|ns\d+|dc|cc|rdf|bx|vectornator|adobe(?:-[a-z]+)?|illustrator)$/;
const EDITOR_URI = /inkscape\.org|sodipodi|bohemiancoding\.com\/sketch|serif\.com|ns\.adobe\.com|purl\.org\/dc|creativecommons\.org|w3\.org\/1999\/02\/22-rdf|figma\.com|boxy-svg|vectornator/;
/** 상속되지 않는 속성의 기본값: 그냥 지워도 같다 */
const DEFAULTS_PLAIN: Record<string, string> = { opacity: '1', 'stop-opacity': '1', x: '0', y: '0', 'flood-opacity': '1' };
/** 상속되는 속성의 기본값: 위에서 다른 값을 정하지 않았을 때만 지운다 */
const DEFAULTS_INHERIT: Record<string, string> = {
	'fill-opacity': '1',
	'stroke-opacity': '1',
	'stroke-width': '1',
	'stroke-miterlimit': '4',
	'stroke-dasharray': 'none',
	'stroke-dashoffset': '0',
	'stroke-linecap': 'butt',
	'stroke-linejoin': 'miter',
	'fill-rule': 'nonzero',
	'clip-rule': 'nonzero',
	stroke: 'none',
	visibility: 'visible',
	'font-style': 'normal',
	'font-weight': 'normal'
};
/** x·y 기본값 0 은 이 요소들에서만 (svg 안의 svg·use·image·rect·text 는 0 이 기본) */
const XY_ZERO = new Set(['rect', 'image', 'use', 'svg', 'foreignObject', 'text', 'tspan', 'pattern', 'mask', 'filter']);
const NUM_ATTRS = new Set(['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'width', 'height', 'stroke-width', 'offset', 'opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity', 'font-size', 'dx', 'dy', 'refX', 'refY', 'markerWidth', 'markerHeight', 'stroke-dashoffset']);
const KEEP_SPACE = new Set(['text', 'tspan', 'textPath', 'style', 'script', 'title', 'desc', 'foreignObject', 'pre']);

/** 숫자를 짧게: 소수 p 자리에서 반올림, 끝 0·앞 0 빼기 (0.50 → .5, -0.5 → -.5) */
export function fmtNum(n: number, p: number): string {
	if (!Number.isFinite(n)) return String(n);
	let s = (Math.round(n * 10 ** p) / 10 ** p).toFixed(p);
	if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
	if (s === '-0') s = '0';
	return s.replace(/^(-?)0\./, '$1.');
}

const NUM_RE = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;

/** path d 를 토큰으로: 명령과 숫자 (호의 플래그는 한 글자) */
export function parsePath(d: string): { cmd: string; args: number[] }[] | null {
	const out: { cmd: string; args: number[] }[] = [];
	const ARGC: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
	let i = 0;
	const n = d.length;
	const ws = () => {
		while (i < n && /[\s,]/.test(d[i])) i++;
	};
	let cmd = '';
	while (true) {
		ws();
		if (i >= n) break;
		if (/[MmLlHhVvCcSsQqTtAaZz]/.test(d[i])) {
			cmd = d[i++];
			if (cmd === 'z' || cmd === 'Z') {
				out.push({ cmd, args: [] });
				continue;
			}
		} else if (!cmd || cmd === 'z' || cmd === 'Z') return null;
		const k = ARGC[cmd.toLowerCase()];
		const args: number[] = [];
		for (let a = 0; a < k; a++) {
			ws();
			if (cmd.toLowerCase() === 'a' && (a === 3 || a === 4)) {
				if (d[i] !== '0' && d[i] !== '1') return null;
				args.push(+d[i++]);
				continue;
			}
			NUM_RE.lastIndex = i;
			const m = NUM_RE.exec(d);
			if (!m) return null;
			args.push(+m[0]);
			i = NUM_RE.lastIndex;
		}
		out.push({ cmd, args });
		// M 뒤에 이어지는 좌표는 L (m → l)
		if (cmd === 'M') cmd = 'L';
		else if (cmd === 'm') cmd = 'l';
	}
	return out;
}

/** path d 를 짧게: 명령이 같으면 글자를 빼고, 숫자 사이는 필요할 때만 띄운다 */
export function minifyPath(d: string, p: number): string {
	const segs = parsePath(d);
	if (!segs) return d.trim();
	let s = '';
	let prev = '';
	for (const seg of segs) {
		// M 다음의 L 은 글자 없이 이어 쓸 수 있다 (m → l 도)
		const implicit = seg.cmd === prev || (seg.cmd === 'L' && prev === 'M') || (seg.cmd === 'l' && prev === 'm');
		if (!implicit || seg.cmd === 'z' || seg.cmd === 'Z') s += seg.cmd;
		for (const [j, a] of seg.args.entries()) {
			const t = seg.cmd.toLowerCase() === 'a' && (j === 3 || j === 4) ? String(a) : fmtNum(a, p);
			const last = s[s.length - 1];
			// 앞이 숫자로 끝나면 띄운다. 단 - 로 시작하거나 앞 수에 . 이 있고 이 수가 . 으로 시작하면 붙인다
			const needSpace = /[\d.]/.test(last ?? '') && !(t.startsWith('-') || (t.startsWith('.') && /\.\d*$/.test(s.slice(-12)) && !/[eE]/.test(s.slice(-12))));
			s += (needSpace ? ' ' : '') + t;
		}
		prev = seg.cmd === 'M' ? 'M' : seg.cmd === 'm' ? 'm' : seg.cmd;
	}
	return s;
}

const minifyNums = (v: string, p: number) => v.replace(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g, (m) => fmtNum(+m, p)).replace(/\s*,\s*/g, ',').replace(/\s+/g, ' ').trim();
function shortColor(v: string): string {
	const t = v.trim().toLowerCase();
	const m = /^#([0-9a-f])\1([0-9a-f])\2([0-9a-f])\3$/.exec(t);
	if (m) return `#${m[1]}${m[2]}${m[3]}`;
	const r = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(t);
	if (r && r.slice(1).every((x) => +x <= 255)) return shortColor('#' + r.slice(1).map((x) => (+x).toString(16).padStart(2, '0')).join(''));
	return /^#[0-9a-f]{3,8}$/.test(t) ? t : v.trim();
}

export type SvgResult = { svg: string; before: number; after: number; removed: string[]; error?: string };

export function optimizeSvg(src: string, o: Partial<SvgOptions> = {}): SvgResult {
	const opt = { ...DEFAULT_SVG, ...o };
	const before = new TextEncoder().encode(src).length;
	const root = parseHtml(src, { xml: true });
	const svg = [...walk(root)].find((e) => e.name === 'svg' || e.name.endsWith(':svg'));
	if (!svg) return { svg: src, before, after: before, removed: [], error: '<svg> 요소가 없습니다' };
	const removed = new Map<string, number>();
	const note = (k: string) => removed.set(k, (removed.get(k) ?? 0) + 1);
	const hasScriptOrStyle = [...walk(svg)].some((e) => e.name === 'script' || e.name === 'style');
	const styleText = [...walk(svg)].filter((e) => e.name === 'style').map(textOf).join('\n');
	const hasText = [...walk(svg)].some((e) => e.name === 'text');
	// 참조되는 id: href="#id", url(#id), <style> 안의 #id, begin="id.click"
	const refs = new Set<string>();
	for (const e of [svg, ...walk(svg)])
		for (const [k, v] of e.attrs) {
			if ((k === 'href' || k === 'xlink:href') && v.startsWith('#')) refs.add(v.slice(1));
			for (const m of v.matchAll(/url\(\s*['"]?#([^)'"\s]+)/g)) refs.add(m[1]);
			if (k === 'begin' || k === 'end') for (const m of v.matchAll(/([A-Za-z_][\w.-]*)\./g)) refs.add(m[1]);
			if (k === 'aria-labelledby' || k === 'aria-describedby') for (const id of v.split(/\s+/)) refs.add(id);
		}
	for (const m of styleText.matchAll(/#([A-Za-z_][\w-]*)/g)) refs.add(m[1]);
	const usedPrefix = new Set<string>();

	const clean = (e: Elem, inherited: Map<string, string>, keepSpace: boolean) => {
		// 글 요소(text·tspan·style…) 안의 공백은 그대로 — xml:space="preserve" 면 Firefox 는 여러 칸을 그대로 그린다. 요소 사이 공백은 그려지지 않는다
		const ks = keepSpace || KEEP_SPACE.has(e.name);
		const kids: Node[] = [];
		for (const k of e.kids) {
			if (k.type === 'comment') {
				// <?xml …?>·<!DOCTYPE …> 와 주석은 SVG 를 그리는 데 쓰이지 않는다 (svg 안의 <!-- --> 도)
				if (opt.editor) {
					note(k.text.startsWith('\u0000') ? (k.text.startsWith('\u0000?') ? 'XML 선언' : 'DOCTYPE') : '주석');
					continue;
				}
				kids.push(k);
				continue;
			}
			if (k.type === 'text') {
				if (!ks && !k.text.trim()) continue;
				kids.push(ks ? k : { type: 'text', text: k.text.replace(/\s+/g, ' ') });
				continue;
			}
			const prefix = k.name.includes(':') ? k.name.split(':')[0] : '';
			if (opt.editor && (k.name === 'metadata' || (prefix && EDITOR_NS.test(prefix)))) {
				note(k.name === 'metadata' ? '<metadata>' : `<${k.name}>`);
				continue;
			}
			if (opt.title && (k.name === 'title' || k.name === 'desc')) {
				note(`<${k.name}>`);
				continue;
			}
			kids.push(k);
		}
		e.kids = kids;
		// 속성
		const attrs: [string, string][] = [];
		const inh = new Map(inherited);
		for (const [k0, v0] of e.attrs) {
			let k = k0;
			let v = v0;
			const prefix = k.includes(':') ? k.split(':')[0] : '';
			if (k.startsWith('xmlns:')) {
				const p = k.slice(6);
				if (opt.editor && (EDITOR_NS.test(p) || EDITOR_URI.test(v))) {
					note(`xmlns:${p}`);
					continue;
				}
				attrs.push([k, v]);
				continue;
			}
			if (opt.editor && prefix && prefix !== 'xlink' && prefix !== 'xml' && EDITOR_NS.test(prefix)) {
				note(`${prefix}:* 속성`);
				continue;
			}
			if (opt.editor && /^data-(name|figma|sketch)/.test(k)) {
				note(k);
				continue;
			}
			if (e === svg && opt.editor && (k === 'version' || k === 'enable-background' || k === 'baseProfile' || (k === 'xml:space' && !hasText) || ((k === 'x' || k === 'y') && /^0(px)?$/.test(v)))) {
				note(`svg ${k}`);
				continue;
			}
			if (k === 'id' && opt.ids && !refs.has(v) && !hasScriptOrStyle) {
				note('쓰이지 않는 id');
				continue;
			}
			// 숫자 줄이기
			if (k === 'd') v = minifyPath(v, opt.precision);
			else if (k === 'points') v = minifyNums(v, opt.precision).replace(/ ?, ?/g, ',');
			else if (k === 'viewBox' || k === 'transform' || k === 'gradientTransform' || k === 'patternTransform' || k === 'stdDeviation' || k === 'values' && e.name === 'feColorMatrix') v = minifyNums(v, opt.precision);
			else if (NUM_ATTRS.has(k) && /^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*(px)?\s*$/i.test(v)) v = fmtNum(parseFloat(v), opt.precision);
			if (k === 'fill' || k === 'stroke' || k === 'stop-color' || k === 'flood-color' || k === 'color') v = shortColor(v);
			if (k === 'style') {
				v = v
					.split(';')
					.map((d) => d.trim())
					.filter(Boolean)
					.map((d) => d.replace(/\s*:\s*/, ':'))
					// Illustrator 의 enable-background 는 어느 브라우저도 쓰지 않는다
					.filter((d) => !(opt.editor && /^enable-background:/i.test(d)))
					.map((d) => d.replace(/^((?:stop-|flood-)?color|fill|stroke):(.+)$/i, (_m, p: string, c: string) => `${p}:${shortColor(c)}`))
					.join(';');
				if (!v) {
					note('빈 style');
					continue;
				}
			}
			// 기본값
			if ((k === 'x' || k === 'y') && v === '0' && XY_ZERO.has(e.name) && e !== svg) {
				note('기본값 속성');
				continue;
			}
			if (k in DEFAULTS_PLAIN && k !== 'x' && k !== 'y' && v === DEFAULTS_PLAIN[k]) {
				note('기본값 속성');
				continue;
			}
			if (k in DEFAULTS_INHERIT) {
				if (v === DEFAULTS_INHERIT[k] && (inherited.get(k) ?? DEFAULTS_INHERIT[k]) === v && !styleText) {
					note('기본값 속성');
					continue;
				}
				inh.set(k, v);
			}
			if (k === 'fill' || k === 'color') inh.set(k, v);
			if (prefix) usedPrefix.add(prefix);
			attrs.push([k, v]);
		}
		e.attrs = attrs;
		if (e.name.includes(':')) usedPrefix.add(e.name.split(':')[0]);
		for (const k of e.kids) if (k.type === 'el') clean(k, inh, ks);
		// 속성 없는 g 는 풀고, 빈 g·defs 는 지운다
		e.kids = e.kids.flatMap((k) => {
			if (k.type !== 'el') return [k];
			if ((k.name === 'g' || k.name === 'defs') && !k.kids.length && !k.attrs.some(([a]) => a === 'id' && refs.has(attr(k, 'id')!))) {
				note(`빈 <${k.name}>`);
				return [];
			}
			if (k.name === 'g' && !k.attrs.length) {
				note('속성 없는 <g> 풀기');
				return k.kids;
			}
			return [k];
		});
	};
	clean(svg, new Map(), false);
	// 쓰이지 않게 된 xmlns:접두사
	svg.attrs = svg.attrs.filter(([k]) => {
		if (!k.startsWith('xmlns:')) return true;
		const p = k.slice(6);
		if (usedPrefix.has(p)) return true;
		note(`안 쓰는 xmlns:${p}`);
		return false;
	});
	if (!svg.attrs.some(([k]) => k === 'xmlns')) svg.attrs.unshift(['xmlns', 'http://www.w3.org/2000/svg']);
	if (opt.dims && attr(svg, 'viewBox')) {
		const before = svg.attrs.length;
		svg.attrs = svg.attrs.filter(([k]) => k !== 'width' && k !== 'height');
		if (svg.attrs.length !== before) note('width·height (viewBox 로)');
	}
	const out = serialize(svg, { xml: true });
	return { svg: out, before, after: new TextEncoder().encode(out).length, removed: [...removed].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)) };
}

// ───────────────────────── data URI ─────────────────────────

/** SVG 를 base64 없이 data URI 로 (꼭 필요한 글자만 % 인코딩 — base64 보다 짧고 gzip 도 잘 됨) */
export function svgDataUri(svg: string): string {
	// <text> 가 있으면 공백을 건드리지 않는다 (xml:space="preserve" 를 지키는 Firefox 에서 글이 달라짐). 줄바꿈은 %0A 로
	const t = /<text[\s>]/.test(svg) ? svg.trim() : svg.trim().replace(/\s+/g, ' ').replace(/> </g, '><');
	// 속성 따옴표를 ' 로 (값에 ' 가 든 속성은 그대로 두고 " 는 %22 로)
	const s = t.replace(/="([^"']*)"/g, "='$1'");
	// 큰따옴표로 감싼 CSS url("…")·HTML 속성 안에 그대로 넣을 수 있게: % # 와 제어 문자·비 ASCII, " 를 인코딩
	return 'data:image/svg+xml,' + s.replace(/[%#"\u0000-\u001f\u007f-￿{}|\\^`]/g, (c) => encodeURIComponent(c));
}

export function base64DataUri(bytes: Uint8Array, mime: string): string {
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return `data:${mime};base64,${btoa(bin)}`;
}

export type DataUriUse = { label: string; code: string };
export function dataUriUses(uri: string, mime: string): DataUriUse[] {
	const img = mime.startsWith('image/');
	return [
		...(img ? [{ label: 'HTML <img>', code: `<img src="${uri}" alt="">` }, { label: 'CSS 배경', code: `background-image: url("${uri}");` }] : []),
		...(mime.startsWith('font/') || /woff|ttf|otf/.test(mime) ? [{ label: 'CSS @font-face', code: `@font-face {\n  font-family: "MyFont";\n  src: url("${uri}");\n}` }] : []),
		{ label: 'Markdown', code: img ? `![](${uri})` : `[파일](${uri})` },
		{ label: 'data URI', code: uri }
	];
}

// ───────────────────────── 파비콘 세트 ─────────────────────────

/** 정사각형 size×size 로 (contain, 여백 pad 비율, 배경 bg 없으면 투명) — 줄일 때는 면적 평균, 키울 때는 쌍선형. 알파를 곱한 값으로 섞어 가장자리가 검게 번지지 않게 */
export function fitSquare(src: Rgba, size: number, pad = 0, bg?: [number, number, number]): Rgba {
	const out = new Uint8Array(size * size * 4);
	const inner = Math.max(1, size * (1 - 2 * pad));
	const scale = Math.min(inner / src.w, inner / src.h);
	const ox = (size - src.w * scale) / 2;
	const oy = (size - src.h * scale) / 2;
	const d = src.data;
	// 원본 한 점 (알파 곱한 값)
	const at = (x: number, y: number): [number, number, number, number] => {
		const i = (y * src.w + x) * 4;
		const a = d[i + 3] / 255;
		return [d[i] * a, d[i + 1] * a, d[i + 2] * a, a];
	};
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			// 이 칸이 덮는 원본 영역 [sx0,sx1)×[sy0,sy1)
			const sx0 = (x - ox) / scale,
				sx1 = (x + 1 - ox) / scale,
				sy0 = (y - oy) / scale,
				sy1 = (y + 1 - oy) / scale;
			const cx0 = Math.max(0, sx0),
				cx1 = Math.min(src.w, sx1),
				cy0 = Math.max(0, sy0),
				cy1 = Math.min(src.h, sy1);
			let r = 0,
				g = 0,
				b = 0,
				a = 0;
			if (cx1 > cx0 && cy1 > cy0) {
				// 칸 중 그림이 덮는 몫 (그림 가장자리 칸은 일부만)
				const cover = ((cx1 - cx0) * (cy1 - cy0)) / ((sx1 - sx0) * (sy1 - sy0));
				if (scale < 1) {
					let area = 0;
					for (let sy = Math.floor(cy0); sy < Math.ceil(cy1); sy++) {
						const hy = Math.min(sy + 1, cy1) - Math.max(sy, cy0);
						for (let sx = Math.floor(cx0); sx < Math.ceil(cx1); sx++) {
							const w = (Math.min(sx + 1, cx1) - Math.max(sx, cx0)) * hy;
							const p = at(sx, sy);
							r += p[0] * w;
							g += p[1] * w;
							b += p[2] * w;
							a += p[3] * w;
							area += w;
						}
					}
					r /= area;
					g /= area;
					b /= area;
					a /= area;
				} else {
					const fx = Math.min(src.w - 1, Math.max(0, (cx0 + cx1) / 2 - 0.5));
					const fy = Math.min(src.h - 1, Math.max(0, (cy0 + cy1) / 2 - 0.5));
					const x0 = Math.floor(fx),
						y0 = Math.floor(fy),
						x1 = Math.min(src.w - 1, x0 + 1),
						y1 = Math.min(src.h - 1, y0 + 1),
						tx = fx - x0,
						ty = fy - y0;
					const pts: [number, number, number][] = [
						[x0, y0, (1 - tx) * (1 - ty)],
						[x1, y0, tx * (1 - ty)],
						[x0, y1, (1 - tx) * ty],
						[x1, y1, tx * ty]
					];
					for (const [px, py, w] of pts) {
						const p = at(px, py);
						r += p[0] * w;
						g += p[1] * w;
						b += p[2] * w;
						a += p[3] * w;
					}
				}
				r *= cover;
				g *= cover;
				b *= cover;
				a *= cover;
			}
			// 배경 위에 (알파 곱한 값끼리 더하기)
			if (bg) {
				r += bg[0] * (1 - a);
				g += bg[1] * (1 - a);
				b += bg[2] * (1 - a);
				a = 1;
			}
			const o = (y * size + x) * 4;
			if (a <= 0) continue;
			out[o] = Math.min(255, Math.round(r / a));
			out[o + 1] = Math.min(255, Math.round(g / a));
			out[o + 2] = Math.min(255, Math.round(b / a));
			out[o + 3] = Math.round(a * 255);
		}
	}
	return { w: size, h: size, data: out };
}

export type FaviconOptions = {
	name: string;
	shortName?: string;
	themeColor: string;
	bgColor: string;
	/** 여백 (0~0.3) */
	pad: number;
	/** apple-touch-icon·maskable 은 투명이면 iOS 가 검게 채우므로 이 색을 깐다 */
	appleBg: [number, number, number];
	/** 원본이 SVG 면 icon.svg 도 */
	svg?: string;
	/** 경로 앞 (사이트가 / 아래가 아니면) */
	base: string;
};
export const DEFAULT_FAVICON: FaviconOptions = { name: '내 사이트', themeColor: '#ffffff', bgColor: '#ffffff', pad: 0, appleBg: [255, 255, 255], base: '/' };

export type FaviconFile = { name: string; data: Uint8Array | string; size?: number; note: string };

export const FAVICON_SIZES = { ico: [16, 32, 48], png: [16, 32], apple: 180, android: [192, 512] };

/** render: 정사각형 size 의 그림을 돌려준다 (기본은 fitSquare — 브라우저에서는 SVG 를 그 크기로 다시 그리게 넘긴다) */
export function faviconSet(src: Rgba, o: Partial<FaviconOptions> = {}, render: (size: number, bg?: [number, number, number], pad?: number) => Rgba = (s, bg, pad) => fitSquare(src, s, pad ?? 0, bg)): FaviconFile[] {
	const opt = { ...DEFAULT_FAVICON, ...o };
	const pad = Math.max(0, Math.min(0.3, opt.pad));
	const files: FaviconFile[] = [];
	const ico = FAVICON_SIZES.ico.map((s) => render(s, undefined, pad));
	files.push({ name: 'favicon.ico', data: encodeIco(ico), note: '16·32·48 를 한 파일에 (주소창·탭·바로 가기)' });
	for (const s of FAVICON_SIZES.png) files.push({ name: `favicon-${s}x${s}.png`, data: encodePng(render(s, undefined, pad)), size: s, note: `${s}×${s} PNG` });
	files.push({ name: 'apple-touch-icon.png', data: encodePng(render(FAVICON_SIZES.apple, opt.appleBg, Math.max(pad, 0.08)), { color: 'rgb' }), size: 180, note: 'iOS 홈 화면 (투명하면 검게 채워지므로 배경을 깔고 여백 8%)' });
	for (const s of FAVICON_SIZES.android) files.push({ name: `android-chrome-${s}x${s}.png`, data: encodePng(render(s, undefined, pad)), size: s, note: `Android·PWA ${s}×${s}` });
	files.push({ name: 'maskable-512x512.png', data: encodePng(render(512, opt.appleBg, Math.max(pad, 0.1)), { color: 'rgb' }), size: 512, note: 'PWA maskable (가운데 80% 안전 영역에 들게 여백 10%)' });
	if (opt.svg) files.push({ name: 'icon.svg', data: opt.svg, note: '최신 브라우저는 SVG 아이콘을 먼저 씀 (다크 모드 @media 도 됨)' });
	files.push({ name: 'site.webmanifest', data: webManifest(opt), note: 'PWA·Android 홈 화면 이름과 아이콘' });
	return files;
}

const join = (base: string, f: string) => (base.endsWith('/') ? base : base + '/') + f;

export function webManifest(o: FaviconOptions): string {
	return (
		JSON.stringify(
			{
				name: o.name,
				short_name: o.shortName || o.name,
				icons: [
					{ src: join(o.base, 'android-chrome-192x192.png'), sizes: '192x192', type: 'image/png' },
					{ src: join(o.base, 'android-chrome-512x512.png'), sizes: '512x512', type: 'image/png' },
					{ src: join(o.base, 'maskable-512x512.png'), sizes: '512x512', type: 'image/png', purpose: 'maskable' }
				],
				theme_color: o.themeColor,
				background_color: o.bgColor,
				display: 'standalone',
				start_url: o.base
			},
			null,
			2
		) + '\n'
	);
}

export function faviconHtml(o: Partial<FaviconOptions> = {}): string {
	const opt = { ...DEFAULT_FAVICON, ...o };
	const b = opt.base;
	return [
		`<link rel="icon" href="${join(b, 'favicon.ico')}" sizes="48x48">`,
		...(opt.svg ? [`<link rel="icon" href="${join(b, 'icon.svg')}" type="image/svg+xml">`] : [`<link rel="icon" href="${join(b, 'favicon-32x32.png')}" type="image/png" sizes="32x32">`]),
		`<link rel="apple-touch-icon" href="${join(b, 'apple-touch-icon.png')}">`,
		`<link rel="manifest" href="${join(b, 'site.webmanifest')}">`,
		`<meta name="theme-color" content="${opt.themeColor}">`
	].join('\n');
}

// ───────────────────────── OG·트위터 메타 ─────────────────────────

export type MetaTag = { key: string; value: string; attr: 'property' | 'name' | 'itemprop' | 'http-equiv'; inBody: boolean };
export type PageMeta = {
	title?: string;
	titles: number;
	description?: string;
	canonical?: string;
	lang?: string;
	charset?: string;
	viewport?: string;
	robots?: string;
	themeColor?: string;
	icons: { rel: string; href: string; sizes?: string; type?: string }[];
	manifest?: string;
	tags: MetaTag[];
	jsonLd: number;
	base?: string;
};

export function readMeta(html: string): PageMeta {
	const root = parseHtml(html);
	const all = [...walk(root)];
	// 브라우저처럼 <body> 가 없어도 head 에 들 수 없는 것(글·p·div·svg…)이 나오면 그때부터 body
	const inBody = new Set<Elem>();
	const HEADISH = new Set(['meta', 'link', 'title', 'script', 'style', 'base', 'noscript', 'template', 'html', 'head']);
	let started = false;
	const visit = (e: Elem) => {
		for (const k of e.kids) {
			if (k.type === 'text') {
				if (k.text.trim() && e.name !== 'title' && e.name !== 'script' && e.name !== 'style') started = true;
				continue;
			}
			if (k.type !== 'el') continue;
			if (!started && (k.name === 'body' || !HEADISH.has(k.name))) started = true;
			if (started) {
				inBody.add(k);
				for (const d of walk(k)) inBody.add(d);
				continue;
			}
			visit(k);
		}
	};
	visit(root);
	const titles = all.filter((e) => e.name === 'title' && !all.some((s) => s.name === 'svg' && [...walk(s)].includes(e)));
	const m: PageMeta = { titles: titles.length, icons: [], tags: [], jsonLd: 0 };
	if (titles[0]) m.title = textOf(titles[0]).replace(/\s+/g, ' ').trim();
	m.lang = attr(all.find((e) => e.name === 'html') ?? root, 'lang');
	m.base = attr(all.find((e) => e.name === 'base' && attr(e, 'href') !== undefined) ?? root, 'href');
	for (const e of all) {
		if (e.name === 'meta') {
			const cs = attr(e, 'charset');
			if (cs) m.charset ??= cs;
			const content = attr(e, 'content');
			if (content === undefined) continue;
			for (const a of ['property', 'name', 'itemprop', 'http-equiv'] as const) {
				const k = attr(e, a);
				if (!k) continue;
				const key = a === 'http-equiv' ? k.toLowerCase() : k.trim();
				m.tags.push({ key, value: content, attr: a, inBody: inBody.has(e) });
				const lk = key.toLowerCase();
				if (a === 'name' && lk === 'description') m.description ??= content;
				if (a === 'name' && lk === 'viewport') m.viewport ??= content;
				if (a === 'name' && lk === 'robots') m.robots ??= content;
				if (a === 'name' && lk === 'theme-color') m.themeColor ??= content;
				if (a === 'http-equiv' && lk === 'content-type') m.charset ??= /charset=([\w-]+)/i.exec(content)?.[1];
				break;
			}
		} else if (e.name === 'link') {
			const rel = (attr(e, 'rel') ?? '').toLowerCase().split(/\s+/);
			const href = attr(e, 'href');
			if (href === undefined) continue;
			if (rel.includes('canonical')) m.canonical ??= href;
			if (rel.includes('manifest')) m.manifest ??= href;
			if (rel.some((r) => r === 'icon' || r === 'apple-touch-icon' || r === 'mask-icon' || r === 'apple-touch-icon-precomposed')) m.icons.push({ rel: rel.join(' '), href, sizes: attr(e, 'sizes'), type: attr(e, 'type') });
		} else if (e.name === 'script' && (attr(e, 'type') ?? '').toLowerCase() === 'application/ld+json') m.jsonLd++;
	}
	return m;
}

/** 키 하나의 값들 (OG 는 property, 많은 사이트가 name 으로도 씀 — 페이스북·카카오는 둘 다 읽는다) */
export const metaValues = (m: PageMeta, key: string) => m.tags.filter((t) => t.key.toLowerCase() === key.toLowerCase() && t.attr !== 'http-equiv').map((t) => t.value);
export const metaValue = (m: PageMeta, key: string) => metaValues(m, key)[0];

export type Card = { title: string; description: string; image?: string; site: string; url?: string; large: boolean; imageAlt?: string };

/** 미리보기 카드에 쓰일 값 (og → twitter → 일반 메타 → <title> 순서로 채움) */
export function card(m: PageMeta, pageUrl?: string): Card {
	const abs = (u?: string) => (u ? resolveUrl(u, m.base ? resolveUrl(m.base, pageUrl) : pageUrl) : undefined);
	const title = metaValue(m, 'og:title') ?? metaValue(m, 'twitter:title') ?? m.title ?? '';
	const description = metaValue(m, 'og:description') ?? metaValue(m, 'twitter:description') ?? m.description ?? '';
	const image = abs(metaValue(m, 'og:image') ?? metaValue(m, 'og:image:url') ?? metaValue(m, 'og:image:secure_url') ?? metaValue(m, 'twitter:image') ?? metaValue(m, 'twitter:image:src'));
	const url = abs(metaValue(m, 'og:url') ?? m.canonical) ?? pageUrl;
	let site = metaValue(m, 'og:site_name') ?? '';
	if (!site && url) site = hostOf(url);
	const tc = (metaValue(m, 'twitter:card') ?? '').toLowerCase();
	return { title, description, image, site, url, large: tc ? tc === 'summary_large_image' : !!image, imageAlt: metaValue(m, 'og:image:alt') ?? metaValue(m, 'twitter:image:alt') };
}

function hostOf(u: string): string {
	try {
		return new URL(u).host;
	} catch {
		return '';
	}
}
export function resolveUrl(u: string, base?: string): string {
	try {
		return new URL(u, base).href;
	} catch {
		return u;
	}
}

export type MetaLevel = 'bad' | 'warn' | 'info' | 'ok';
export type MetaFinding = { level: MetaLevel; key: string; title: string; fix?: string };

const isAbs = (u: string) => /^https?:\/\//i.test(u.trim());

/** 공유 미리보기에서 흔히 틀리는 것 */
export function metaFindings(m: PageMeta, pageUrl?: string): MetaFinding[] {
	const f: MetaFinding[] = [];
	const add = (level: MetaLevel, key: string, title: string, fix?: string) => f.push({ level, key, title, fix });
	const og = (k: string) => metaValue(m, k);
	const req = ['og:title', 'og:type', 'og:image', 'og:url'];
	for (const k of req) if (!og(k)) add(k === 'og:image' ? 'bad' : 'warn', k, `${k} 없음`, k === 'og:image' ? '1200×630 (1.91:1) 그림의 절대 주소. 없으면 대부분 메신저가 그림 없는 작은 카드로' : k === 'og:title' ? '<title> 로 대신하는 곳이 많지만 사이트 이름이 붙은 <title> 보다 짧게 따로' : undefined);
	if (!og('og:description') && !m.description) add('warn', 'og:description', '설명 없음 (og:description·description)', '110자 안쪽. 없으면 본문 앞부분을 가져가거나 비워 둔다');
	if (!m.title) add('bad', 'title', '<title> 없음');
	if (m.titles > 1) add('warn', 'title', `<title> 이 ${m.titles}개 — 첫 것만 쓰임`);
	if (m.title && [...m.title].length > 60) add('info', 'title', `<title> ${[...m.title].length}자 — 검색 결과에서 60자 안팎에서 잘림`);
	const desc = og('og:description') ?? m.description;
	if (desc && [...desc].length > 160) add('info', 'og:description', `설명 ${[...desc].length}자 — 카드에서 두세 줄(약 100자)로 잘림`);
	for (const k of ['og:image', 'og:image:url', 'og:image:secure_url', 'og:url', 'twitter:image']) {
		const v = og(k);
		if (v && !isAbs(v)) add(k === 'og:url' ? 'warn' : 'bad', k, `${k} 가 상대 주소 (${v})`, `OG 는 절대 주소여야 합니다: ${pageUrl ? resolveUrl(v, pageUrl) : 'https://도메인' + (v.startsWith('/') ? '' : '/') + v}`);
		if (v && /^http:\/\//i.test(v) && k !== 'og:url') add('warn', k, `${k} 가 http — https 페이지에서 일부 앱은 그림을 받지 않음`);
	}
	const img = og('og:image');
	if (img) {
		if (!og('og:image:width') || !og('og:image:height')) add('info', 'og:image:width', 'og:image:width·height 없음', '처음 공유할 때 그림을 미리 받지 않은 곳은 크기를 몰라 그림 없이 그린다. 1200·630 처럼 적어 두면 바로 그림');
		if (!og('og:image:alt')) add('info', 'og:image:alt', 'og:image:alt 없음 (그림 설명)');
		if (/\.svg(\?|$)/i.test(img)) add('bad', 'og:image', 'og:image 가 SVG — 페이스북·X·카카오 등 대부분 SVG 를 받지 않음', 'PNG·JPEG 로');
		if (/\.(webp|avif)(\?|$)/i.test(img)) add('info', 'og:image', 'og:image 가 WebP·AVIF — 받지 않는 곳이 있음', '가장 안전한 것은 JPEG·PNG');
	}
	const w = Number(og('og:image:width')),
		h = Number(og('og:image:height'));
	if (w && h) {
		if (w < 200 || h < 200) add('warn', 'og:image:width', `그림 ${w}×${h} — 200×200 보다 작으면 페이스북이 받지 않음`);
		else if (Math.abs(w / h - 1.91) > 0.25 && (metaValue(m, 'twitter:card') ?? '') !== 'summary') add('info', 'og:image:width', `그림 비율 ${(w / h).toFixed(2)}:1 — 큰 카드는 1.91:1 (1200×630) 로 잘림`);
	}
	if (!metaValue(m, 'twitter:card')) add('info', 'twitter:card', 'twitter:card 없음 — X 는 작은 카드(summary)로', img ? '큰 그림 카드는 <meta name="twitter:card" content="summary_large_image">' : undefined);
	// 흔한 실수: og 를 name 으로, twitter 를 property 로 (대부분 읽어 주지만 명세와 다름)
	const wrongAttr = m.tags.filter((t) => (t.key.startsWith('og:') && t.attr === 'name') || (t.key.startsWith('twitter:') && t.attr === 'property' && false));
	if (wrongAttr.length) add('info', wrongAttr[0].key, `og:* 를 name 으로 (${wrongAttr.length}개) — 페이스북·카카오는 읽지만 OG 명세는 property`);
	const body = m.tags.filter((t) => t.inBody && (t.key.startsWith('og:') || t.key.startsWith('twitter:')));
	if (body.length) add('warn', body[0].key, `<body> 안의 메타 ${body.length}개 — <head> 앞부분만 읽는 수집기가 있음`);
	const dupOg = ['og:title', 'og:description', 'og:url', 'og:type'].filter((k) => metaValues(m, k).length > 1);
	for (const k of dupOg) add('warn', k, `${k} 가 ${metaValues(m, k).length}개 — 첫 것 또는 마지막 것을 쓰는 곳이 갈림`);
	if (og('og:url') && m.canonical && resolveUrl(og('og:url')!, pageUrl) !== resolveUrl(m.canonical, pageUrl)) add('info', 'og:url', `og:url 과 canonical 이 다름 (${og('og:url')} · ${m.canonical})`, '공유 수가 나뉨');
	if (!m.canonical) add('info', 'canonical', '<link rel="canonical"> 없음');
	if (!m.icons.length) add('info', 'icon', '<link rel="icon"> 없음 — /favicon.ico 를 찾아봄');
	if (!m.viewport) add('info', 'viewport', '<meta name="viewport"> 없음 — 모바일에서 축소된 데스크톱 화면');
	if (!m.lang) add('info', 'lang', '<html lang> 없음');
	if (m.robots && /noindex/i.test(m.robots)) add('warn', 'robots', `robots: ${m.robots} — 검색에 안 나옴`);
	if (!f.some((x) => x.level === 'bad' || x.level === 'warn')) add('ok', 'og', '공유 미리보기에 필요한 값이 다 있음');
	return f;
}

/** 빠진 것을 채운 메타 태그 조각 */
export function metaSnippet(m: PageMeta, pageUrl?: string): string {
	const c = card(m, pageUrl);
	const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
	const url = c.url ?? 'https://example.com/page';
	const lines = [
		`<title>${esc(m.title ?? (c.title || '페이지 제목'))}</title>`,
		`<meta name="description" content="${esc(c.description || '페이지 설명 (110자 안쪽)')}">`,
		`<link rel="canonical" href="${esc(url)}">`,
		`<meta property="og:type" content="${esc(metaValue(m, 'og:type') ?? 'website')}">`,
		`<meta property="og:site_name" content="${esc(c.site || '사이트 이름')}">`,
		`<meta property="og:title" content="${esc(c.title || '페이지 제목')}">`,
		`<meta property="og:description" content="${esc(c.description || '페이지 설명')}">`,
		`<meta property="og:url" content="${esc(url)}">`,
		`<meta property="og:image" content="${esc(c.image ?? resolveUrl('/og.png', url))}">`,
		`<meta property="og:image:width" content="${metaValue(m, 'og:image:width') ?? '1200'}">`,
		`<meta property="og:image:height" content="${metaValue(m, 'og:image:height') ?? '630'}">`,
		`<meta property="og:image:alt" content="${esc(c.imageAlt ?? '그림 설명')}">`,
		`<meta name="twitter:card" content="${c.image ? 'summary_large_image' : 'summary'}">`
	];
	return lines.join('\n');
}

export const SAMPLE_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>toolmini 블로그 — Spring Boot 4 로 올리며 겪은 일 정리 (설정·의존성·테스트·배포까지) | toolmini 개발 블로그</title>
<meta name="description" content="Spring Boot 3.5 에서 4.2 로 올리면서 바뀐 설정 키, Jackson 3, 테스트 슬라이스, 배포 스크립트를 정리했습니다.">
<meta property="og:title" content="Spring Boot 4 로 올리며 겪은 일">
<meta property="og:image" content="/images/boot4-cover.png">
<meta name="og:type" content="article">
<link rel="icon" href="/favicon.ico">
</head>
<body>
<meta property="og:url" content="https://blog.example.com/boot4">
</body>
</html>`;

export const SAMPLE_SVG = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Created with Inkscape (http://www.inkscape.org/) -->
<svg
   width="64"
   height="64"
   viewBox="0 0 64.000000 64.000000"
   version="1.1"
   id="svg5"
   inkscape:version="1.3 (0e150ed6c4, 2023-07-21)"
   sodipodi:docname="logo.svg"
   xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
   xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
   xmlns="http://www.w3.org/2000/svg"
   xmlns:svg="http://www.w3.org/2000/svg">
  <sodipodi:namedview
     id="namedview7"
     pagecolor="#ffffff"
     inkscape:zoom="8" />
  <defs
     id="defs2">
    <linearGradient id="grad1" x1="0.000000" y1="0.000000" x2="1.000000" y2="1.000000">
      <stop offset="0.000000" style="stop-color:#2563EB;stop-opacity:1" id="stop1" />
      <stop offset="1.000000" style="stop-color:#7C3AED;stop-opacity:1" id="stop2" />
    </linearGradient>
  </defs>
  <g
     inkscape:label="Layer 1"
     inkscape:groupmode="layer"
     id="layer1">
    <rect
       x="0"
       y="0"
       width="64.000000"
       height="64.000000"
       rx="14.222222"
       fill="url(#grad1)"
       fill-opacity="1"
       stroke="none"
       id="rect1" />
    <path
       d="M 18.000000,22.000000 L 46.000000,22.000000 L 46.000000,28.000000 L 35.500000,28.000000 L 35.500000,46.000000 L 28.500000,46.000000 L 28.500000,28.000000 L 18.000000,28.000000 Z"
       fill="#FFFFFF"
       stroke-width="1"
       id="path1" />
  </g>
</svg>
`;
