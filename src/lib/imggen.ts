/**
 * 테스트 이미지 만들기 (/image-gen). 그림은 RGBA 로 직접 칠하고 imgenc.ts 로 파일을 쓴다.
 * 세 브라우저와 node 가 같은 파일을 내도록 픽셀 셈에는 사칙연산·sqrt 만 쓴다 (sin·exp 는 엔진마다 끝자리가 다를 수 있다).
 *  - 자리 표시 그림: 크기·배경·글자색, 가운데 「800×600」 (asciiart.ts 의 5줄 글꼴을 키워 그림)
 *  - 무늬: 선형·원형 그러데이션, 노이즈, 번진 원, 바둑판, 줄무늬, 삼각형 조각 (시드가 같으면 같은 그림)
 *  - 아바타: identicon (SHA-256 → 5×5 좌우 대칭), 이름 머리글자 SVG
 *  - 업로드 시험: 정확한 파일 크기, EXIF 방향 1~8, CMYK·16비트·인터레이스·애니메이션·압축 폭탄·잘린 파일·확장자와 다른 형식 등
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { FONT } from './asciiart.js';
import { makeRng, type Rng } from './fakedata.js';
import * as E from './imgenc.js';
import type { Rgba } from './imgenc.js';
import { escapeHtml } from './utils.js';

export type Color = [number, number, number, number];

export function parseColor(s: string): Color {
	const m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s.trim());
	if (!m) throw new Error(`색을 읽지 못했습니다: ${s} (#rrggbb)`);
	let h = m[1];
	if (h.length <= 4) h = [...h].map((c) => c + c).join('');
	const v = (i: number) => parseInt(h.slice(i, i + 2), 16);
	return [v(0), v(2), v(4), h.length === 8 ? v(6) : 255];
}
export const toHex = (c: Color) => '#' + c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('') + (c[3] === 255 ? '' : c[3].toString(16).padStart(2, '0'));

export const MAX_PIXELS = 40_000_000;
export function blank(w: number, h: number, c: Color = [0, 0, 0, 0]): Rgba {
	if (!(Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1)) throw new Error('너비·높이는 1 이상의 정수');
	if (w * h > MAX_PIXELS) throw new Error(`픽셀이 너무 많습니다 (${w}×${h}, 최대 ${MAX_PIXELS.toLocaleString('en-US')}). 압축 폭탄 시험 파일은 「특이한 파일」에서`);
	const data = new Uint8Array(w * h * 4);
	for (let i = 0; i < data.length; i += 4) data.set(c, i);
	return { w, h, data };
}
function rect(img: Rgba, x0: number, y0: number, x1: number, y1: number, c: Color) {
	const xa = Math.max(0, Math.floor(x0)), ya = Math.max(0, Math.floor(y0)), xb = Math.min(img.w, Math.ceil(x1)), yb = Math.min(img.h, Math.ceil(y1));
	for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) blend(img, x, y, c);
}
/** c 를 위에 덮는다 (알파 섞기, 정수 반올림) */
function blend(img: Rgba, x: number, y: number, c: Color) {
	const p = (y * img.w + x) * 4, d = img.data;
	const a = c[3];
	if (a === 255) {
		d[p] = c[0];
		d[p + 1] = c[1];
		d[p + 2] = c[2];
		d[p + 3] = 255;
		return;
	}
	if (a === 0) return;
	const da = d[p + 3];
	const oa = a + Math.floor((da * (255 - a) + 127) / 255);
	for (let k = 0; k < 3; k++) d[p + k] = oa ? Math.floor((c[k] * a * 255 + d[p + k] * da * (255 - a) + (oa * 255) / 2) / (oa * 255)) : 0;
	d[p + 3] = oa;
}

// ── 글자 (5줄 글꼴을 정수배로) ──

const EXTRA: Record<string, string[]> = { '×': ['   ', '# #', ' # ', '# #', '   '] };
const glyph = (ch: string) => EXTRA[ch] ?? FONT[ch.toUpperCase()];

export function textSize(text: string, scale: number): { w: number; h: number } {
	const gs = [...text].map((c) => glyph(c) ?? FONT['?']);
	const w = gs.reduce((n, g) => n + g[0].length, 0) + Math.max(0, gs.length - 1);
	return { w: w * scale, h: 5 * scale };
}
/** 글꼴에 없는 글자 (한글 등) */
export const unsupportedChars = (text: string) => [...new Set([...text].filter((c) => !glyph(c)))];

export function drawText(img: Rgba, text: string, x: number, y: number, scale: number, c: Color) {
	let cx = x;
	for (const ch of text) {
		const g = glyph(ch) ?? FONT['?'];
		for (let r = 0; r < 5; r++) for (let k = 0; k < g[r].length; k++) if (g[r][k] === '#') rect(img, cx + k * scale, y + r * scale, cx + (k + 1) * scale, y + (r + 1) * scale, c);
		cx += (g[0].length + 1) * scale;
	}
}
/** 가운데에, 너비의 maxW·높이의 maxH 안에 들어가는 가장 큰 정수배로. 안 들어가면 그리지 않고 0 */
export function drawCentered(img: Rgba, text: string, c: Color, maxW = 0.7, maxH = 0.3, box?: Color): number {
	const base = textSize(text, 1);
	if (!base.w) return 0;
	const scale = Math.floor(Math.min((img.w * maxW) / base.w, (img.h * maxH) / base.h));
	if (scale < 1) return 0;
	const s = textSize(text, scale);
	const x = Math.floor((img.w - s.w) / 2), y = Math.floor((img.h - s.h) / 2);
	if (box) rect(img, x - scale * 2, y - scale * 2, x + s.w + scale * 2, y + s.h + scale * 2, box);
	drawText(img, text, x, y, scale, c);
	return scale;
}

// ── 자리 표시 그림 ──

export type PlaceholderOptions = { w: number; h: number; bg: string; fg: string; text?: string; cross?: boolean; border?: boolean };
export const DEFAULT_PLACEHOLDER: PlaceholderOptions = { w: 800, h: 600, bg: '#cccccc', fg: '#555555', cross: false, border: false };

export function placeholder(o: PlaceholderOptions): Rgba {
	const bg = parseColor(o.bg), fg = parseColor(o.fg);
	const img = blank(o.w, o.h, bg);
	const line = Math.max(1, Math.round(Math.min(o.w, o.h) / 150));
	if (o.border) {
		rect(img, 0, 0, o.w, line, fg);
		rect(img, 0, o.h - line, o.w, o.h, fg);
		rect(img, 0, 0, line, o.h, fg);
		rect(img, o.w - line, 0, o.w, o.h, fg);
	}
	if (o.cross) {
		// 두 대각선: 열마다 지나는 y 를 정수 셈으로 (브레젠험처럼 굵기 line)
		for (let x = 0; x < o.w; x++) {
			const y = Math.floor((x * o.h) / o.w);
			rect(img, x, y - line / 2, x + 1, y + line / 2 + 1, fg);
			rect(img, x, o.h - 1 - y - line / 2, x + 1, o.h - y + line / 2, fg);
		}
	}
	const text = o.text ?? `${o.w}×${o.h}`;
	if (text) drawCentered(img, text, fg, 0.7, 0.3, o.cross ? bg : undefined);
	return img;
}

// ── 무늬 ──

export type PatternKind = 'linear' | 'radial' | 'noise' | 'blobs' | 'checker' | 'stripes' | 'triangles';
export const PATTERNS: [PatternKind, string][] = [
	['linear', '선형 그러데이션'],
	['radial', '원형 그러데이션'],
	['noise', '노이즈 (구름)'],
	['blobs', '번진 원'],
	['checker', '바둑판'],
	['stripes', '줄무늬'],
	['triangles', '삼각형 조각']
];
/** 시드로 고르는 색 묶음 */
export const PALETTES: string[][] = [
	['#0f172a', '#1e40af', '#38bdf8'],
	['#4c1d95', '#db2777', '#fbbf24'],
	['#064e3b', '#10b981', '#d9f99d'],
	['#7c2d12', '#ea580c', '#fde68a'],
	['#111827', '#6b7280', '#f3f4f6'],
	['#1e3a8a', '#a855f7', '#f0abfc'],
	['#134e4a', '#0ea5e9', '#e0f2fe'],
	['#3f1d38', '#e11d48', '#fecdd3']
];
export type PatternOptions = { kind: PatternKind; w: number; h: number; seed: string; colors?: string[]; /** 칸·줄 크기 (픽셀, 0 이면 알아서) */ cell?: number };

const mix = (a: Color, b: Color, t: number): Color => [0, 1, 2, 3].map((k) => Math.round(a[k] + (b[k] - a[k]) * t)) as Color;
function ramp(cs: Color[], t: number): Color {
	const v = Math.min(1, Math.max(0, t)) * (cs.length - 1);
	const i = Math.min(cs.length - 2, Math.floor(v));
	return mix(cs[i], cs[i + 1], v - i);
}
const smooth = (t: number) => t * t * (3 - 2 * t);

export function pattern(o: PatternOptions): Rgba {
	const r = makeRng(`${o.kind}:${o.seed}`);
	const cs = (o.colors?.length ? o.colors : PALETTES[Math.floor(r() * PALETTES.length)]).map(parseColor);
	if (cs.length < 2) cs.push(cs[0]);
	const { w, h } = o;
	const img = blank(w, h, cs[0]);
	const d = img.data;
	const put = (x: number, y: number, c: Color) => d.set(c, (y * w + x) * 4);
	const cell = o.cell && o.cell > 0 ? o.cell : o.kind === 'noise' ? Math.max(8, Math.round(Math.min(w, h) / (2 + r() * 2))) : Math.max(4, Math.round(Math.min(w, h) / (6 + Math.floor(r() * 6))));
	switch (o.kind) {
		case 'linear': {
			// 방향은 45° 단위 (정확한 정수 벡터)
			const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
			const [dx, dy] = dirs[Math.floor(r() * 8)];
			const ps = [0, (w - 1) * dx, (h - 1) * dy, (w - 1) * dx + (h - 1) * dy];
			const lo = Math.min(...ps), hi = Math.max(...ps);
			for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) put(x, y, ramp(cs, hi === lo ? 0 : (x * dx + y * dy - lo) / (hi - lo)));
			break;
		}
		case 'radial': {
			const cx = (0.25 + r() * 0.5) * w, cy = (0.25 + r() * 0.5) * h;
			const far = Math.sqrt(Math.max(cx, w - cx) ** 2 + Math.max(cy, h - cy) ** 2);
			for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) put(x, y, ramp(cs, Math.sqrt((x - cx) ** 2 + (y - cy) ** 2) / far));
			break;
		}
		case 'noise': {
			// 값 노이즈 3 옥타브 (격자 값은 시드에서, 사이는 smoothstep 보간)
			const oct = [1, 2, 4, 8];
			const grids = oct.map((f) => {
				const gw = Math.ceil((w * f) / cell) + 2, gh = Math.ceil((h * f) / cell) + 2;
				return { gw, f, v: Float64Array.from({ length: gw * gh }, () => r()) };
			});
			for (let y = 0; y < h; y++)
				for (let x = 0; x < w; x++) {
					let s = 0, tot = 0;
					for (const g of grids) {
						const fx = (x * g.f) / cell, fy = (y * g.f) / cell;
						const ix = Math.floor(fx), iy = Math.floor(fy), tx = smooth(fx - ix), ty = smooth(fy - iy);
						const at = (a: number, b: number) => g.v[b * g.gw + a];
						const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx, bot = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx;
						s += (top + (bot - top) * ty) / g.f;
						tot += 1 / g.f;
					}
					put(x, y, ramp(cs, s / tot));
				}
			break;
		}
		case 'blobs': {
			const n = 4 + Math.floor(r() * 4);
			const bs = Array.from({ length: n }, (_, i) => ({ x: r() * w, y: r() * h, rad: (0.15 + r() * 0.3) * Math.max(w, h), c: cs[1 + (i % (cs.length - 1))] }));
			for (let y = 0; y < h; y++)
				for (let x = 0; x < w; x++) {
					let wsum = 0.35;
					const acc = [cs[0][0] * 0.35, cs[0][1] * 0.35, cs[0][2] * 0.35];
					for (const b of bs) {
						const q = ((x - b.x) ** 2 + (y - b.y) ** 2) / (b.rad * b.rad);
						const f = 1 / ((1 + q) * (1 + q) * (1 + q));
						wsum += f;
						for (let k = 0; k < 3; k++) acc[k] += b.c[k] * f;
					}
					put(x, y, [Math.round(acc[0] / wsum), Math.round(acc[1] / wsum), Math.round(acc[2] / wsum), 255]);
				}
			break;
		}
		case 'checker':
			for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) put(x, y, cs[(Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 1 : 0]);
			break;
		case 'stripes':
			for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) put(x, y, cs[Math.floor((x + y) / cell) % cs.length]);
			break;
		case 'triangles': {
			// 격자 점을 흔들고 칸마다 삼각형 둘, 색은 무게중심 자리의 그러데이션 + 조금 밝기 흔들기
			const gx = Math.ceil(w / cell) + 1, gy = Math.ceil(h / cell) + 1;
			const pts = Array.from({ length: gx * gy }, (_, i) => {
				const ix = i % gx, iy = Math.floor(i / gx);
				const edgeX = ix === 0 || ix === gx - 1, edgeY = iy === 0 || iy === gy - 1;
				return [ix * cell + (edgeX ? 0 : (r() - 0.5) * cell * 0.7), iy * cell + (edgeY ? 0 : (r() - 0.5) * cell * 0.7)];
			});
			const P = (ix: number, iy: number) => pts[iy * gx + ix];
			const tri = (a: number[], b: number[], c: number[]) => {
				const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3;
				const base = ramp(cs, (cx / w + cy / h) / 2);
				const j = (r() - 0.5) * 30;
				const col: Color = [0, 1, 2].map((k) => Math.max(0, Math.min(255, Math.round(base[k] + j)))) as unknown as Color;
				col[3] = 255;
				const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
				if (!area) return;
				const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
				const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
				const sgn = area > 0 ? 1 : -1;
				const e = (p: number[], q: number[], x: number, y: number) => sgn * ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]));
				for (let y = y0; y <= y1; y++)
					for (let x = x0; x <= x1; x++) {
						const px = x + 0.5, py = y + 0.5;
						if (e(a, b, px, py) >= 0 && e(b, c, px, py) >= 0 && e(c, a, px, py) >= 0) put(x, y, col);
					}
			};
			for (let iy = 0; iy < gy - 1; iy++)
				for (let ix = 0; ix < gx - 1; ix++) {
					const a = P(ix, iy), b = P(ix + 1, iy), c = P(ix, iy + 1), dd = P(ix + 1, iy + 1);
					tri(a, b, dd);
					tri(a, dd, c);
				}
			break;
		}
	}
	return img;
}

// ── 아바타 ──

const hsl = (hue: number, s: number, l: number): Color => {
	const c = (1 - Math.abs(2 * l - 1)) * s, hp = hue / 60, x = c * (1 - Math.abs((hp % 2) - 1)), m = l - c / 2;
	const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
	return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255), 255];
};

/** identicon 무늬: SHA-256(UTF-8) → 색 (앞 4바이트), 5×5 칸 중 왼쪽 3열(가운데 포함)을 비트로 정하고 좌우 대칭 */
export function identiconCells(input: string): { cells: boolean[][]; color: Color } {
	const hsh = sha256(new TextEncoder().encode(input));
	const color = hsl((((hsh[0] << 8) | hsh[1]) % 360), 0.45 + (hsh[2] / 255) * 0.2, 0.42 + (hsh[3] / 255) * 0.15);
	const cells = Array.from({ length: 5 }, (_, y) =>
		Array.from({ length: 5 }, (_, x) => {
			const cx = x < 3 ? x : 4 - x;
			const bit = y * 3 + cx;
			return ((hsh[4 + (bit >> 3)] >> (bit & 7)) & 1) === 1;
		})
	);
	return { cells, color };
}
export const IDENTICON_BG: Color = [240, 240, 240, 255];

export function identicon(input: string, size: number): Rgba {
	const { cells, color } = identiconCells(input);
	const img = blank(size, size, IDENTICON_BG);
	const margin = size / 12, cellPx = (size - 2 * margin) / 5;
	const edge = (i: number) => Math.round(margin + i * cellPx);
	for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) if (cells[y][x]) rect(img, edge(x), edge(y), edge(x + 1), edge(y + 1), color);
	return img;
}
export function identiconSvg(input: string, size: number): string {
	const { cells, color } = identiconCells(input);
	const margin = size / 12, cellPx = (size - 2 * margin) / 5;
	const edge = (i: number) => Math.round(margin + i * cellPx);
	const rects: string[] = [];
	for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) if (cells[y][x]) rects.push(`<rect x="${edge(x)}" y="${edge(y)}" width="${edge(x + 1) - edge(x)}" height="${edge(y + 1) - edge(y)}"/>`);
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="${toHex(IDENTICON_BG)}"/><g fill="${toHex(color)}">${rects.join('')}</g></svg>\n`;
}

const HANGUL = /[가-힣]/;
/** 머리글자: 한글 이름은 성을 뺀 이름 두 글자(세 글자 이상일 때), 영문은 첫·끝 낱말의 첫 글자, 메일 주소는 @ 앞 */
export function initials(name: string): string {
	const s = name.trim().replace(/@.*$/, '');
	if (!s) return '?';
	const compact = s.replace(/\s+/g, '');
	if (HANGUL.test(compact) && /^[가-힣]+$/.test(compact)) return compact.length >= 3 ? compact.slice(-2) : compact;
	const words = s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
	if (!words.length) return '?';
	const first = (w: string) => [...w][0].toUpperCase();
	return words.length === 1 ? first(words[0]) : first(words[0]) + first(words[words.length - 1]);
}
/** 흰 글자와 대비 4.5:1 이상인 배경색들 */
export const AVATAR_COLORS = ['#1d4ed8', '#7c3aed', '#be185d', '#b91c1c', '#c2410c', '#a16207', '#15803d', '#0f766e', '#0369a1', '#4338ca', '#6d28d9', '#475569'];
export function avatarColor(name: string): string {
	// FNV-1a (UTF-16 단위)
	let hsh = 0x811c9dc5;
	for (let i = 0; i < name.length; i++) hsh = Math.imul(hsh ^ name.charCodeAt(i), 0x01000193) >>> 0;
	return AVATAR_COLORS[hsh % AVATAR_COLORS.length];
}
export type AvatarShape = 'circle' | 'rounded' | 'square';
export function avatarSvg(name: string, size: number, shape: AvatarShape = 'circle', bg = avatarColor(name.trim())): string {
	const t = initials(name);
	bg = toHex(parseColor(bg));
	const fs = Math.round(size * ([...t].length > 1 ? 0.38 : 0.46));
	const r = shape === 'circle' ? size / 2 : shape === 'rounded' ? Math.round(size * 0.18) : 0;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" rx="${r}" fill="${bg}"/><text x="50%" y="50%" dy=".35em" text-anchor="middle" fill="#ffffff" font-family="system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif" font-size="${fs}" font-weight="600">${escapeHtml(t)}</text></svg>\n`;
}

// ── 돌리기·뒤집기 (EXIF 방향) ──

export function transform(img: Rgba, f: 'flipH' | 'flipV' | 'rot180' | 'transpose' | 'transverse' | 'rotCW' | 'rotCCW'): Rgba {
	const { w, h, data } = img;
	const swap = f === 'transpose' || f === 'transverse' || f === 'rotCW' || f === 'rotCCW';
	const W = swap ? h : w, H = swap ? w : h;
	const out = new Uint8Array(W * H * 4);
	for (let y = 0; y < H; y++)
		for (let x = 0; x < W; x++) {
			const [sx, sy] =
				f === 'flipH' ? [w - 1 - x, y] : f === 'flipV' ? [x, h - 1 - y] : f === 'rot180' ? [w - 1 - x, h - 1 - y] : f === 'transpose' ? [y, x] : f === 'transverse' ? [w - 1 - y, h - 1 - x] : f === 'rotCW' ? [y, h - 1 - x] : [w - 1 - y, x];
			out.set(data.subarray((sy * w + sx) * 4, (sy * w + sx) * 4 + 4), (y * W + x) * 4);
		}
	return { w: W, h: H, data: out };
}
/** 보여 줄 때 이 방향 값이면 뷰어가 하는 일 (Pillow ImageOps.exif_transpose 와 같은 표) */
export const DISPLAY = [null, null, 'flipH', 'rot180', 'flipV', 'transpose', 'rotCW', 'transverse', 'rotCCW'] as const;
/** 저장할 픽셀: 뷰어가 DISPLAY[o] 를 하면 upright 가 되게 (6 ↔ 8 만 반대, 나머지는 자기 자신이 역) */
export function storeForOrientation(upright: Rgba, o: number): Rgba {
	if (o === 1) return upright;
	const inv = o === 6 ? 'rotCCW' : o === 8 ? 'rotCW' : DISPLAY[o]!;
	return transform(upright, inv);
}
export const ORIENT_LABEL = ['', '그대로', '좌우 반전', '180° 회전', '상하 반전', '좌우 반전 + 90° 반시계', '90° 시계 방향', '좌우 반전 + 90° 시계', '90° 반시계 방향'];

/** 방향 시험용 똑바로 선 그림: 위쪽 화살표, 왼쪽 위 F, 아래 「EXIF n」 */
export function orientationUpright(o: number, w = 360, h = 240): Rgba {
	const img = blank(w, h, [250, 250, 250, 255]);
	const ink: Color = [30, 64, 175, 255], red: Color = [220, 38, 38, 255];
	rect(img, 0, 0, w, Math.max(4, h / 30), red);
	const s = Math.max(2, Math.floor(h / 24));
	drawText(img, 'F', s * 2, s * 3, s * 2, ink);
	// 화살표 (위로)
	const ax = Math.floor(w * 0.7), top = Math.floor(h * 0.18), bot = Math.floor(h * 0.6), aw = Math.max(3, Math.floor(w / 60));
	rect(img, ax - aw, top + aw * 4, ax + aw, bot, ink);
	for (let k = 0; k < aw * 4; k++) rect(img, ax - k * 1.5, top + k, ax + k * 1.5 + 1, top + k + 1, ink);
	const label = `EXIF ${o}`;
	const ls = Math.max(1, Math.floor(Math.min((w * 0.8) / textSize(label, 1).w, h / 6 / 5)));
	const t = textSize(label, ls);
	drawText(img, label, Math.floor((w - t.w) / 2), h - t.h - s * 2, ls, ink);
	return img;
}

// ── 파일 쓰기 ──

export type Format = 'png' | 'jpeg' | 'webp' | 'gif' | 'bmp' | 'ico';
export const FORMATS: { id: Format; ext: string; mime: string; label: string; lossy: boolean }[] = [
	{ id: 'png', ext: 'png', mime: 'image/png', label: 'PNG', lossy: false },
	{ id: 'jpeg', ext: 'jpg', mime: 'image/jpeg', label: 'JPEG', lossy: true },
	{ id: 'webp', ext: 'webp', mime: 'image/webp', label: 'WebP (무손실)', lossy: false },
	{ id: 'gif', ext: 'gif', mime: 'image/gif', label: 'GIF', lossy: false },
	{ id: 'bmp', ext: 'bmp', mime: 'image/bmp', label: 'BMP', lossy: false },
	{ id: 'ico', ext: 'ico', mime: 'image/x-icon', label: 'ICO', lossy: false }
];
export const fmtInfo = (f: Format) => FORMATS.find((x) => x.id === f)!;
export type EncodeOptions = { quality?: number; padTo?: number; exif?: number; png?: E.PngOptions; jpeg?: E.JpegOptions };

export function encode(img: Rgba, f: Format, o: EncodeOptions = {}): Uint8Array {
	const exif = o.exif ? E.exifOrientation(o.exif) : undefined;
	switch (f) {
		case 'png':
			return E.encodePng(img, { ...o.png, exif, padTo: o.padTo });
		case 'jpeg':
			return E.encodeJpeg(img, { quality: o.quality ?? 85, ...o.jpeg, exif, padTo: o.padTo });
		case 'webp':
			return E.encodeWebp(img, { padTo: o.padTo });
		case 'gif':
			return E.encodeGif([img], { padTo: o.padTo });
		case 'bmp':
			return E.encodeBmp(img, { padTo: o.padTo });
		case 'ico': {
			if (o.padTo !== undefined) throw new Error('ICO 는 파일 크기를 맞추지 않습니다');
			if (img.w > 256 || img.h > 256) throw new Error('ICO 는 256×256 까지 (favicon 은 16·32·48)');
			return E.encodeIco([img]);
		}
	}
}

// ── 크기 글 읽기 ──

/** "800x600", "800×600", "800*600", "800 600" */
export function parseDims(s: string): { w: number; h: number } | null {
	const m = /^\s*(\d{1,6})\s*[x×X*, ]\s*(\d{1,6})\s*$/.exec(s);
	return m ? { w: +m[1], h: +m[2] } : null;
}
/** 여러 크기: 쉼표·줄바꿈으로 */
export function parseDimsList(s: string): { ok: { w: number; h: number }[]; bad: string[] } {
	const ok: { w: number; h: number }[] = [], bad: string[] = [];
	for (const part of s.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean)) {
		const d = parseDims(part);
		if (d && d.w >= 1 && d.h >= 1) ok.push(d);
		else bad.push(part);
	}
	return { ok, bad };
}

/**
 * 파일 크기 글 → 바이트. 단위는 B·KB·MB·GB(·KiB…)와 nginx 꼴 k·m·g.
 * binary 면 1KB = 1024 (Spring Boot DataSize 의 spring.servlet.multipart.max-file-size, nginx client_max_body_size 와 같은 셈), 아니면 1000
 */
export function parseByteSize(s: string, binary: boolean): number | null {
	const m = /^\s*(\d+(?:\.\d+)?)\s*([kmgt]?i?b?|[kmgt])?\s*$/i.exec(s.replace(/,/g, ''));
	if (!m) return null;
	const u = (m[2] ?? '').toLowerCase();
	const p = u.startsWith('k') ? 1 : u.startsWith('m') ? 2 : u.startsWith('g') ? 3 : u.startsWith('t') ? 4 : 0;
	const base = u.includes('i') ? 1024 : binary ? 1024 : 1000;
	const v = Math.round(+m[1] * base ** p);
	return Number.isSafeInteger(v) && v >= 0 ? v : null;
}
export const fmtBytes = (n: number) => `${n.toLocaleString('en-US')} B` + (n >= 1024 ? ` (${n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(2) + ' GiB' : n >= 1024 ** 2 ? (n / 1024 ** 2).toFixed(2) + ' MiB' : (n / 1024).toFixed(1) + ' KiB'})` : '');

/** 한도 시험 세트: 한도 −1, 한도, 한도 +1 바이트 (만들 수 없는 것은 이유와 함께) */
export function limitSet(img: Rgba, f: Format, limit: number, o: EncodeOptions = {}): { size: number; bytes?: Uint8Array; error?: string }[] {
	return [limit - 1, limit, limit + 1].map((size) => {
		try {
			return { size, bytes: encode(img, f, { ...o, padTo: size }) };
		} catch (e) {
			return { size, error: (e as Error).message };
		}
	});
}

// ── 특이한 파일 (업로드·썸네일 처리 시험) ──

export type OddFile = { id: string; name: string; bytes: Uint8Array; note: string };

/** 업로드 처리에서 자주 문제가 되는 파일들. 그림은 작게 (폭탄 하나만 크게) */
export function oddFiles(seed = 'toolmini'): OddFile[] {
	const base = pattern({ kind: 'linear', w: 320, h: 240, seed });
	drawCentered(base, '320×240', [255, 255, 255, 255], 0.6, 0.2);
	const png = E.encodePng(base);
	const jpg = E.encodeJpeg(base, { quality: 85 });
	const frames = [1, 2, 3].map((n) => {
		const f = pattern({ kind: 'checker', w: 160, h: 120, seed: `${seed}${n}`, cell: 20 });
		drawCentered(f, String(n), [255, 255, 255, 255], 0.5, 0.5);
		return f;
	});
	const alpha = blank(256, 256);
	for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) alpha.data.set([37, 99, 235, x], (y * 256 + x) * 4);
	drawCentered(alpha, 'ALPHA', [0, 0, 0, 255], 0.6, 0.2);
	const up = orientationUpright(6);
	const svg =
		'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" onload="alert(document.domain)"><script>alert(document.cookie)</script><rect width="200" height="100" fill="#fde68a"/><text x="10" y="55" font-size="20">SVG XSS test</text></svg>\n';
	const nfd = '한글 파일 이름.png'.normalize('NFD');
	return [
		{ id: 'cmyk', name: 'cmyk.jpg', bytes: E.encodeJpeg(base, { color: 'cmyk', quality: 90 }), note: 'CMYK JPEG (Adobe). Java 8 ImageIO.read 는 IIOException 「Unsupported Image Type」, Java 21 은 읽지만 TYPE_CUSTOM(0) 으로 옴. 인쇄용으로 저장한 사진에서 흔함' },
		{ id: 'gray16', name: 'gray-16bit.png', bytes: E.encodePng(base, { color: 'gray', depth16: true }), note: '16비트 회색 PNG. Pillow 는 I;16, Java ImageIO 는 TYPE_USHORT_GRAY 로 옴 — 8비트 RGB 만 생각한 처리에서 색이 틀어짐' },
		{ id: 'interlaced', name: 'interlaced.png', bytes: E.encodePng(base, { interlace: true }), note: 'Adam7 인터레이스 PNG. Pillow·ImageMagick·ImageIO 는 읽음 — 직접 짠 PNG 처리·한 줄씩 읽는 처리 시험용' },
		{ id: 'alpha', name: 'transparent.png', bytes: E.encodePng(alpha), note: '반투명 PNG (왼쪽 투명 → 오른쪽 불투명). JPEG 로 바꿀 때 투명한 곳이 검게 되는지 (배경 합성 누락)' },
		{ id: 'animated', name: 'animated.gif', bytes: E.encodeGif(frames, { delay: 500 }), note: '3장 애니메이션 GIF. Java ImageIO.read 는 첫 장만, 다시 저장하면 움직임이 사라짐' },
		{ id: 'exif6', name: 'exif-orientation-6.jpg', bytes: E.encodeJpeg(storeForOrientation(up, 6), { exif: E.exifOrientation(6), quality: 90 }), note: 'EXIF 방향 6 (휴대폰 세로 사진). 저장된 픽셀은 240×360 으로 누워 있음 — Java ImageIO 는 EXIF 를 보지 않아 그대로, Pillow 는 ImageOps.exif_transpose 를 불러야 똑바로' },
		{ id: 'bomb', name: 'bomb-20000x20000.png', bytes: E.encodePngSolid1(20000, 20000), note: '20000×20000 (4억 픽셀) 1비트 PNG, 파일은 약 350 KB. Pillow 는 DecompressionBombError, ImageMagick 은 자원 한도 초과, Java ImageIO 는 그대로 풂 — 크기 검사 없이 RGBA 로 바꾸면 1.6 GB' },
		{ id: 'mismatch', name: 'jpeg-named.png', bytes: jpg, note: '이름은 .png, 내용은 JPEG. 확장자만 믿는 검사·Content-Type 결정 시험' },
		{ id: 'truncated', name: 'truncated.jpg', bytes: jpg.subarray(0, Math.floor(jpg.length / 2)), note: '앞 절반만 있는 JPEG (업로드 중단). Pillow 는 「image file is truncated」 오류, Java ImageIO 는 오류 없이 크기 그대로 돌려줌' },
		{ id: 'truncated-png', name: 'truncated.png', bytes: png.subarray(0, Math.floor(png.length / 2)), note: '앞 절반만 있는 PNG. Pillow 는 「image file is truncated」, Java ImageIO 는 IIOException 「Error reading PNG image data」' },
		{ id: 'empty', name: 'empty.jpg', bytes: new Uint8Array(0), note: '0 바이트 파일. Java ImageIO.read 는 null (NullPointerException 주의), Pillow 는 UnidentifiedImageError' },
		{ id: 'text', name: 'not-an-image.png', bytes: new TextEncoder().encode('this is not an image\n'), note: '그림이 아닌 글. Java ImageIO.read 는 null, Pillow 는 UnidentifiedImageError' },
		{ id: 'svg', name: 'script.svg', bytes: new TextEncoder().encode(svg), note: '스크립트가 든 SVG. 올린 SVG 를 같은 도메인에서 image/svg+xml 로 그대로 보여 주면 XSS' },
		{ id: 'korean', name: '한글 파일 이름 (1).png', bytes: png, note: '한글·공백·괄호 파일 이름. multipart filename 인코딩(RFC 5987)·저장 경로 처리' },
		{ id: 'nfd', name: nfd, bytes: png, note: '같은 한글 이름을 NFD(자모 분리)로 — macOS 에서 온 이름은 NFD 일 수 있어 DB 비교·검색이 어긋남' },
		{ id: 'double', name: 'photo.jsp.png', bytes: png, note: '확장자가 둘. 앞 확장자로 실행되게 설정된 서버·검사 우회 시험' }
	];
}
