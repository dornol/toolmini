/**
 * 이미지 편집 문서: 원본에 적용하는 기하 연산(자르기·회전·뒤집기·크기)과, 그 위에 올리는 객체(모자이크·도형·텍스트 …).
 * 객체는 항상 "현재 캔버스" 좌표로 저장한다. 기하 연산을 추가할 때 기존 객체 좌표를 함께 바꿔 주므로,
 * 회전·자르기 뒤에도 객체를 선택해 옮기고 고칠 수 있다.
 */
import { applyOp, textMetrics, FONT, normRect, type Rect, type Pt } from './image-ops.js';

export type { Rect, Pt };
export type Geo = { t: 'crop'; r: Rect } | { t: 'rotate'; dir: 1 | -1 } | { t: 'flip'; axis: 'h' | 'v' } | { t: 'resize'; w: number; h: number };
export type Fill = 'none' | 'semi' | 'solid';

type Base = { id: number };
export type Obj = Base &
	(
		| { t: 'mosaic'; r: Rect; block: number }
		| { t: 'blur'; r: Rect; radius: number }
		| { t: 'redact'; r: Rect; color: string }
		| { t: 'spotlight'; r: Rect; dim: number }
		| { t: 'rect'; r: Rect; color: string; width: number; fill: Fill; round: boolean }
		| { t: 'ellipse'; r: Rect; color: string; width: number; fill: Fill }
		| { t: 'arrow'; a: Pt; b: Pt; color: string; width: number }
		| { t: 'line'; a: Pt; b: Pt; color: string; width: number }
		| { t: 'pen'; pts: Pt[]; color: string; width: number }
		| { t: 'highlight'; pts: Pt[]; color: string; width: number }
		| { t: 'text'; at: Pt; text: string; color: string; size: number; bg: boolean; outline: boolean }
		| { t: 'step'; at: Pt; n: number; color: string; size: number }
		/** 돋보기: c 를 가운데로 한 원본 영역(렌즈 크기 / k)을 렌즈 r 에 k 배로 보여 준다 */
		| { t: 'zoom'; c: Pt; r: Rect; k: number; shape: ZoomShape; color: string; width: number }
	);
export type ZoomShape = 'rect' | 'circle';
export type ObjType = Obj['t'];
export type Doc = { geo: Geo[]; objs: Obj[] };

export const RECT_TYPES = new Set<ObjType>(['mosaic', 'blur', 'redact', 'spotlight', 'rect', 'ellipse', 'zoom']);
export const LINE_TYPES = new Set<ObjType>(['arrow', 'line']);
export const PATH_TYPES = new Set<ObjType>(['pen', 'highlight']);

// ── 그리기 ──

function canvas(w: number, h: number) {
	const c = document.createElement('canvas');
	c.width = Math.max(1, Math.round(w));
	c.height = Math.max(1, Math.round(h));
	return c;
}

export function renderBase(base: CanvasImageSource & { width: number; height: number }, geo: Geo[]): HTMLCanvasElement {
	let c = canvas(base.width, base.height);
	c.getContext('2d')!.drawImage(base, 0, 0);
	for (const g of geo) {
		if (g.t === 'resize') {
			const n = canvas(g.w, g.h);
			const ctx = n.getContext('2d')!;
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(c, 0, 0, n.width, n.height);
			c = n;
		} else c = applyOp(c, g);
	}
	return c;
}

const fillAlpha = (f: Fill) => (f === 'solid' ? 1 : f === 'semi' ? 0.25 : 0);

function strokePath(ctx: CanvasRenderingContext2D, pts: Pt[]) {
	ctx.beginPath();
	if (pts.length === 1) {
		ctx.arc(pts[0].x, pts[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
		ctx.fillStyle = ctx.strokeStyle;
		ctx.fill();
		return;
	}
	ctx.moveTo(pts[0].x, pts[0].y);
	// 중점을 잇는 2차 곡선으로 부드럽게
	for (let i = 1; i < pts.length - 1; i++) {
		const m = { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 };
		ctx.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y);
	}
	const last = pts[pts.length - 1];
	ctx.lineTo(last.x, last.y);
	ctx.stroke();
}

export function arrowHead(width: number) {
	return Math.max(10, width * 3.5);
}

function drawArrow(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, color: string, width: number) {
	const ang = Math.atan2(b.y - a.y, b.x - a.x);
	const head = arrowHead(width);
	ctx.strokeStyle = color;
	ctx.fillStyle = color;
	ctx.lineWidth = width;
	ctx.lineCap = 'round';
	ctx.beginPath();
	ctx.moveTo(a.x, a.y);
	ctx.lineTo(b.x - Math.cos(ang) * head * 0.8, b.y - Math.sin(ang) * head * 0.8);
	ctx.stroke();
	ctx.beginPath();
	ctx.moveTo(b.x, b.y);
	ctx.lineTo(b.x - head * Math.cos(ang - Math.PI / 7), b.y - head * Math.sin(ang - Math.PI / 7));
	ctx.lineTo(b.x - head * Math.cos(ang + Math.PI / 7), b.y - head * Math.sin(ang + Math.PI / 7));
	ctx.closePath();
	ctx.fill();
}

/** 밝은 글자에는 검은 테두리, 어두운 글자에는 흰 테두리 */
export function contrastInk(hex: string): string {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex);
	if (!m) return '#000';
	const n = parseInt(m[1], 16);
	const l = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
	return l > 140 ? '#000000' : '#ffffff';
}

let measureCtx: CanvasRenderingContext2D | null = null;
export function textBox(o: Extract<Obj, { t: 'text' }>) {
	measureCtx ??= document.createElement('canvas').getContext('2d')!;
	const m = textMetrics(measureCtx, o.text || ' ', o.size);
	return { ...m, x: o.at.x, y: o.at.y, w: Math.max(m.width, o.size * 0.3), h: m.height };
}

/** src: 돋보기가 확대해 보여 줄 그림 (없으면 c 자신) */
export function drawObj(c: HTMLCanvasElement, o: Obj, src?: HTMLCanvasElement): void {
	const ctx = c.getContext('2d')!;
	ctx.save();
	switch (o.t) {
		case 'mosaic':
			applyOp(c, { t: 'mosaic', r: o.r, block: o.block });
			break;
		case 'blur':
			applyOp(c, { t: 'blur', r: o.r, radius: o.radius });
			break;
		case 'redact':
			ctx.fillStyle = o.color;
			ctx.fillRect(o.r.x, o.r.y, o.r.w, o.r.h);
			break;
		case 'spotlight':
			ctx.fillStyle = `rgba(0,0,0,${o.dim})`;
			ctx.beginPath();
			ctx.rect(0, 0, c.width, c.height);
			ctx.roundRect(o.r.x, o.r.y, o.r.w, o.r.h, Math.min(12, o.r.w / 4, o.r.h / 4));
			ctx.fill('evenodd');
			break;
		case 'rect':
		case 'ellipse': {
			const path = new Path2D();
			if (o.t === 'rect') path.roundRect(o.r.x, o.r.y, o.r.w, o.r.h, o.round ? Math.min(o.width * 3 + 4, o.r.w / 2, o.r.h / 2) : 0);
			else path.ellipse(o.r.x + o.r.w / 2, o.r.y + o.r.h / 2, o.r.w / 2, o.r.h / 2, 0, 0, Math.PI * 2);
			const a = fillAlpha(o.fill);
			if (a) {
				ctx.globalAlpha = a;
				ctx.fillStyle = o.color;
				ctx.fill(path);
				ctx.globalAlpha = 1;
			}
			if (o.fill !== 'solid' || o.width > 0) {
				ctx.strokeStyle = o.color;
				ctx.lineWidth = o.width;
				ctx.lineJoin = 'round';
				ctx.stroke(path);
			}
			break;
		}
		case 'arrow':
			drawArrow(ctx, o.a, o.b, o.color, o.width);
			break;
		case 'line':
			ctx.strokeStyle = o.color;
			ctx.lineWidth = o.width;
			ctx.lineCap = 'round';
			ctx.beginPath();
			ctx.moveTo(o.a.x, o.a.y);
			ctx.lineTo(o.b.x, o.b.y);
			ctx.stroke();
			break;
		case 'pen':
		case 'highlight':
			ctx.strokeStyle = o.color;
			ctx.lineWidth = o.width;
			ctx.lineCap = 'round';
			ctx.lineJoin = 'round';
			// 형광펜: 곱하기 합성으로 밑의 글자가 비친다
			if (o.t === 'highlight') ctx.globalCompositeOperation = 'multiply';
			strokePath(ctx, o.pts);
			break;
		case 'text': {
			if (!o.text) break;
			const m = textBox(o);
			if (o.bg) {
				const p = o.size * 0.3;
				ctx.fillStyle = 'rgba(0,0,0,0.6)';
				ctx.beginPath();
				ctx.roundRect(o.at.x - p, o.at.y - p, m.w + p * 2, m.h + p * 2, p);
				ctx.fill();
			}
			ctx.font = `600 ${o.size}px ${FONT}`;
			ctx.textBaseline = 'top';
			if (o.outline) {
				ctx.strokeStyle = contrastInk(o.color);
				ctx.lineWidth = Math.max(2, o.size * 0.16);
				ctx.lineJoin = 'round';
				m.lines.forEach((l, i) => ctx.strokeText(l, o.at.x, o.at.y + i * m.lh + o.size * 0.1));
			}
			ctx.fillStyle = o.color;
			m.lines.forEach((l, i) => ctx.fillText(l, o.at.x, o.at.y + i * m.lh + o.size * 0.1));
			break;
		}
		case 'step': {
			ctx.fillStyle = o.color;
			ctx.beginPath();
			ctx.arc(o.at.x, o.at.y, o.size, 0, Math.PI * 2);
			ctx.fill();
			ctx.lineWidth = Math.max(1.5, o.size * 0.12);
			ctx.strokeStyle = '#ffffff';
			ctx.stroke();
			ctx.fillStyle = contrastInk(o.color) === '#000000' ? '#000000' : '#ffffff';
			ctx.font = `700 ${o.size * (String(o.n).length > 1 ? 1 : 1.2)}px ${FONT}`;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillText(String(o.n), o.at.x, o.at.y + o.size * 0.06);
			break;
		}
		case 'zoom':
			drawZoom(ctx, o, src ?? c);
			break;
	}
	ctx.restore();
}

/** 돋보기의 원본 영역 */
export function zoomSrc(o: Extract<Obj, { t: 'zoom' }>): Rect {
	const w = o.r.w / o.k;
	const h = o.r.h / o.k;
	return { x: o.c.x - w / 2, y: o.c.y - h / 2, w, h };
}

function shapePath(r: Rect, shape: ZoomShape, round: number): Path2D {
	const p = new Path2D();
	if (shape === 'circle') p.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
	else p.roundRect(r.x, r.y, r.w, r.h, Math.min(round, r.w / 4, r.h / 4));
	return p;
}

/** 모양(사각형·타원)의 가운데에서 to 쪽으로 나간 반직선이 테두리와 만나는 점 */
function edgeToward(r: Rect, shape: ZoomShape, to: Pt): Pt {
	const cx = r.x + r.w / 2;
	const cy = r.y + r.h / 2;
	const dx = to.x - cx;
	const dy = to.y - cy;
	if (!dx && !dy) return { x: cx, y: cy };
	let t: number;
	if (shape === 'circle') t = 1 / Math.hypot(dx / Math.max(r.w / 2, 1e-6), dy / Math.max(r.h / 2, 1e-6));
	else t = Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity);
	return { x: cx + dx * t, y: cy + dy * t };
}

function drawZoom(ctx: CanvasRenderingContext2D, o: Extract<Obj, { t: 'zoom' }>, src: HTMLCanvasElement) {
	const s = zoomSrc(o);
	const round = o.width * 2 + 4;
	// 렌즈 안: 원본 영역을 렌즈 크기로 (캔버스 밖은 비워 둔다)
	const lens = document.createElement('canvas');
	lens.width = Math.max(1, Math.round(o.r.w));
	lens.height = Math.max(1, Math.round(o.r.h));
	const lc = lens.getContext('2d')!;
	lc.imageSmoothingQuality = 'high';
	const sx = Math.max(0, s.x);
	const sy = Math.max(0, s.y);
	const sw = Math.min(src.width, s.x + s.w) - sx;
	const sh = Math.min(src.height, s.y + s.h) - sy;
	if (sw > 0 && sh > 0) lc.drawImage(src, sx, sy, sw, sh, (sx - s.x) * o.k, (sy - s.y) * o.k, sw * o.k, sh * o.k);

	// 원본 영역 표시와 이어 주는 선 (렌즈 밑에)
	const lw = Math.max(1, o.width * 0.6);
	ctx.strokeStyle = o.color;
	ctx.lineWidth = lw;
	ctx.setLineDash([lw * 3, lw * 2]);
	ctx.stroke(shapePath(s, o.shape, round / o.k));
	ctx.setLineDash([]);
	const lc0 = { x: o.r.x + o.r.w / 2, y: o.r.y + o.r.h / 2 };
	const sc0 = { x: s.x + s.w / 2, y: s.y + s.h / 2 };
	const a = edgeToward(s, o.shape, lc0);
	const b = edgeToward(o.r, o.shape, sc0);
	// 둘이 겹치면 선을 긋지 않는다
	if ((b.x - a.x) * (lc0.x - sc0.x) + (b.y - a.y) * (lc0.y - sc0.y) > 0) {
		ctx.beginPath();
		ctx.moveTo(a.x, a.y);
		ctx.lineTo(b.x, b.y);
		ctx.stroke();
	}

	// 렌즈: 그림자 → 확대한 그림 → 테두리
	const path = shapePath(o.r, o.shape, round);
	ctx.save();
	ctx.shadowColor = 'rgba(0,0,0,0.35)';
	ctx.shadowBlur = Math.max(6, o.width * 3);
	ctx.shadowOffsetY = Math.max(2, o.width);
	ctx.fillStyle = '#ffffff';
	ctx.fill(path);
	ctx.restore();
	ctx.save();
	ctx.clip(path);
	ctx.drawImage(lens, o.r.x, o.r.y, o.r.w, o.r.h);
	ctx.restore();
	if (o.width > 0) {
		ctx.strokeStyle = o.color;
		ctx.lineWidth = o.width;
		ctx.stroke(path);
	}
}

/**
 * 돋보기는 순서와 상관없이 "돋보기를 뺀 모든 객체를 그린 그림"을 확대한다.
 * 그래서 돋보기를 먼저 만들고 나중에 그 영역을 가리기·모자이크해도 렌즈 속 원본이 드러나지 않는다.
 */
export function renderDoc(baseCanvas: HTMLCanvasElement, objs: Obj[], hide?: number): HTMLCanvasElement {
	const shown = objs.filter((o) => o.id !== hide);
	const paint = (list: Obj[], src?: HTMLCanvasElement) => {
		const c = canvas(baseCanvas.width, baseCanvas.height);
		c.getContext('2d')!.drawImage(baseCanvas, 0, 0);
		for (const o of list) drawObj(c, o, src);
		return c;
	};
	if (!shown.some((o) => o.t === 'zoom')) return paint(shown);
	return paint(shown, paint(shown.filter((o) => o.t !== 'zoom')));
}

// ── 경계 상자 · 선택 ──

export function bbox(o: Obj): Rect {
	if (o.t === 'zoom') {
		const s = zoomSrc(o);
		const x = Math.min(s.x, o.r.x);
		const y = Math.min(s.y, o.r.y);
		return { x, y, w: Math.max(s.x + s.w, o.r.x + o.r.w) - x, h: Math.max(s.y + s.h, o.r.y + o.r.h) - y };
	}
	if ('r' in o) return o.r;
	if (o.t === 'arrow' || o.t === 'line') {
		const p = o.width / 2 + (o.t === 'arrow' ? arrowHead(o.width) / 2 : 0);
		const r = normRect(o.a, o.b);
		return { x: r.x - p, y: r.y - p, w: r.w + p * 2, h: r.h + p * 2 };
	}
	if (o.t === 'pen' || o.t === 'highlight') {
		const xs = o.pts.map((p) => p.x);
		const ys = o.pts.map((p) => p.y);
		const p = o.width / 2;
		return { x: Math.min(...xs) - p, y: Math.min(...ys) - p, w: Math.max(...xs) - Math.min(...xs) + p * 2, h: Math.max(...ys) - Math.min(...ys) + p * 2 };
	}
	if (o.t === 'text') {
		const m = textBox(o);
		const p = o.bg ? o.size * 0.3 : 0;
		return { x: o.at.x - p, y: o.at.y - p, w: m.w + p * 2, h: m.h + p * 2 };
	}
	return { x: o.at.x - o.size, y: o.at.y - o.size, w: o.size * 2, h: o.size * 2 };
}

function segDist(p: Pt, a: Pt, b: Pt): number {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const L = dx * dx + dy * dy;
	const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
	return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
const inRect = (p: Pt, r: Rect, pad = 0) => p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;

/** tol은 이미지 픽셀 단위의 여유 (확대 배율에 맞춰 넘긴다) */
export function hit(o: Obj, p: Pt, tol: number): boolean {
	switch (o.t) {
		case 'rect':
		case 'ellipse': {
			if (o.fill !== 'none') return inRect(p, o.r, tol);
			const w = o.width / 2 + tol;
			if (o.t === 'rect') return inRect(p, o.r, w) && !inRect({ x: p.x, y: p.y }, { x: o.r.x + w, y: o.r.y + w, w: o.r.w - 2 * w, h: o.r.h - 2 * w });
			const rx = o.r.w / 2;
			const ry = o.r.h / 2;
			const cx = o.r.x + rx;
			const cy = o.r.y + ry;
			const d = Math.hypot((p.x - cx) / Math.max(rx, 1), (p.y - cy) / Math.max(ry, 1));
			return Math.abs(d - 1) * Math.min(rx, ry) <= w;
		}
		case 'mosaic':
		case 'blur':
		case 'redact':
			return inRect(p, o.r, tol);
		case 'spotlight':
			return inRect(p, o.r, tol) && !inRect(p, { x: o.r.x + tol * 2, y: o.r.y + tol * 2, w: o.r.w - tol * 4, h: o.r.h - tol * 4 });
		case 'arrow':
		case 'line':
			return segDist(p, o.a, o.b) <= o.width / 2 + tol;
		case 'pen':
		case 'highlight':
			if (o.pts.length === 1) return Math.hypot(p.x - o.pts[0].x, p.y - o.pts[0].y) <= o.width / 2 + tol;
			return o.pts.some((q, i) => i > 0 && segDist(p, o.pts[i - 1], q) <= o.width / 2 + tol);
		case 'text':
			return inRect(p, bbox(o), tol);
		case 'step':
			return Math.hypot(p.x - o.at.x, p.y - o.at.y) <= o.size + tol;
		case 'zoom':
			return zoomPart(o, p, tol) !== null;
	}
}

function inShape(p: Pt, r: Rect, shape: ZoomShape, tol: number): boolean {
	if (shape === 'rect') return inRect(p, r, tol);
	const rx = r.w / 2 + tol;
	const ry = r.h / 2 + tol;
	return ((p.x - r.x - r.w / 2) / rx) ** 2 + ((p.y - r.y - r.h / 2) / ry) ** 2 <= 1;
}

/** 돋보기의 어느 쪽을 눌렀나: 렌즈가 위에 그려지므로 렌즈를 먼저 본다 */
export function zoomPart(o: Extract<Obj, { t: 'zoom' }>, p: Pt, tol: number): 'lens' | 'src' | null {
	if (inShape(p, o.r, o.shape, tol)) return 'lens';
	if (inShape(p, zoomSrc(o), o.shape, tol)) return 'src';
	return null;
}

/** 렌즈나 원본 영역 하나만 옮기기 */
export function moveZoomPart(o: Extract<Obj, { t: 'zoom' }>, part: 'lens' | 'src', dx: number, dy: number): Obj {
	if (part === 'lens') return { ...o, r: { ...o.r, x: o.r.x + dx, y: o.r.y + dy } };
	return { ...o, c: { x: o.c.x + dx, y: o.c.y + dy } };
}

/**
 * 원본 영역 src 를 k 배로 보여 줄 렌즈 자리를 고른다: 오른쪽 → 왼쪽 → 아래 → 위 중 원본과 겹치지 않고 캔버스 안에 들어가는 첫 자리.
 * 렌즈가 캔버스의 60% 를 넘으면 배율을 줄인다 (최소 1배).
 */
export function placeZoom(src: Rect, k: number, W: number, H: number): { c: Pt; r: Rect; k: number } {
	const kk = Math.max(1, Math.min(k, (W * 0.6) / Math.max(1, src.w), (H * 0.6) / Math.max(1, src.h)));
	const w = src.w * kk;
	const h = src.h * kk;
	const c = { x: src.x + src.w / 2, y: src.y + src.h / 2 };
	const gap = Math.max(12, Math.min(W, H) * 0.03);
	const clampR = (x: number, y: number): Rect => ({ x: Math.max(0, Math.min(W - w, x)), y: Math.max(0, Math.min(H - h, y)), w, h });
	const cands = [clampR(src.x + src.w + gap, c.y - h / 2), clampR(src.x - gap - w, c.y - h / 2), clampR(c.x - w / 2, src.y + src.h + gap), clampR(c.x - w / 2, src.y - gap - h)];
	const overlap = (r: Rect) => Math.max(0, Math.min(r.x + r.w, src.x + src.w) - Math.max(r.x, src.x)) * Math.max(0, Math.min(r.y + r.h, src.y + src.h) - Math.max(r.y, src.y));
	let best = cands[0];
	for (const r of cands) {
		if (overlap(r) === 0) {
			best = r;
			break;
		}
		if (overlap(r) < overlap(best)) best = r;
	}
	return { c, r: best, k: Math.round(kk * 100) / 100 };
}

export function pick(objs: Obj[], p: Pt, tol: number): Obj | undefined {
	for (let i = objs.length - 1; i >= 0; i--) if (hit(objs[i], p, tol)) return objs[i];
}

/** 사각 선택 안에 경계 상자가 완전히 들어오는 객체들 */
export function inMarquee(objs: Obj[], r: Rect): Obj[] {
	return objs.filter((o) => {
		const b = bbox(o);
		return b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h;
	});
}

// ── 이동 · 크기 조절 ──

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'a' | 'b';

export function handles(o: Obj): { h: Handle; p: Pt }[] {
	if (LINE_TYPES.has(o.t)) {
		const l = o as Extract<Obj, { t: 'arrow' | 'line' }>;
		return [
			{ h: 'a', p: l.a },
			{ h: 'b', p: l.b }
		];
	}
	if (PATH_TYPES.has(o.t)) return [];
	// 돋보기는 렌즈 크기만 바꾼다 (원본 영역은 렌즈 / 배율)
	const r = o.t === 'zoom' ? o.r : bbox(o);
	if (o.t === 'text' || o.t === 'step') return [{ h: 'se', p: { x: r.x + r.w, y: r.y + r.h } }];
	const { x, y, w, h } = r;
	return [
		{ h: 'nw', p: { x, y } },
		{ h: 'n', p: { x: x + w / 2, y } },
		{ h: 'ne', p: { x: x + w, y } },
		{ h: 'e', p: { x: x + w, y: y + h / 2 } },
		{ h: 'se', p: { x: x + w, y: y + h } },
		{ h: 's', p: { x: x + w / 2, y: y + h } },
		{ h: 'sw', p: { x, y: y + h } },
		{ h: 'w', p: { x, y: y + h / 2 } }
	];
}

const mv = (p: Pt, dx: number, dy: number) => ({ x: p.x + dx, y: p.y + dy });

export function moveObj(o: Obj, dx: number, dy: number): Obj {
	if (o.t === 'zoom') return { ...o, r: { ...o.r, x: o.r.x + dx, y: o.r.y + dy }, c: mv(o.c, dx, dy) };
	if ('r' in o) return { ...o, r: { ...o.r, x: o.r.x + dx, y: o.r.y + dy } } as Obj;
	if ('a' in o) return { ...o, a: mv(o.a, dx, dy), b: mv(o.b, dx, dy) };
	if ('pts' in o) return { ...o, pts: o.pts.map((p) => mv(p, dx, dy)) };
	return { ...o, at: mv(o.at, dx, dy) };
}

/** 45° 단위로 붙이기 */
export function snapAngle(a: Pt, b: Pt): Pt {
	const ang = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) * (Math.PI / 4);
	const len = Math.hypot(b.x - a.x, b.y - a.y);
	return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
}

/** a에서 b로 끈 사각형. square면 정사각형, ratio가 있으면 그 비율 */
export function dragRect(a: Pt, b: Pt, square: boolean, ratio?: number): Rect {
	if (!square && !ratio) return normRect(a, b);
	const k = ratio ?? 1;
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	let w = Math.abs(dx);
	let h = Math.abs(dy);
	if (w / k > h) h = w / k;
	else w = h * k;
	return normRect(a, { x: a.x + Math.sign(dx || 1) * w, y: a.y + Math.sign(dy || 1) * h });
}

export function resizeObj(o: Obj, start: Obj, h: Handle, p: Pt, shift: boolean): Obj {
	if (LINE_TYPES.has(o.t)) {
		const l = start as Extract<Obj, { t: 'arrow' | 'line' }>;
		if (h === 'a') return { ...l, a: shift ? snapAngle(l.b, p) : p };
		return { ...l, b: shift ? snapAngle(l.a, p) : p };
	}
	if (start.t === 'text') {
		const b = bbox(start);
		const k = Math.max(0.1, (p.y - start.at.y) / Math.max(1, b.h));
		return { ...start, size: Math.max(8, Math.round(start.size * k)) };
	}
	if (start.t === 'step') return { ...start, size: Math.max(6, Math.round(Math.max(Math.abs(p.x - start.at.x), Math.abs(p.y - start.at.y)) / 1.2)) };
	if (!('r' in start)) return o;
	const r = start.r;
	let x0 = r.x;
	let y0 = r.y;
	let x1 = r.x + r.w;
	let y1 = r.y + r.h;
	if (h.includes('w')) x0 = p.x;
	if (h.includes('e')) x1 = p.x;
	if (h.includes('n')) y0 = p.y;
	if (h.includes('s')) y1 = p.y;
	let nr = normRect({ x: x0, y: y0 }, { x: x1, y: y1 });
	if (shift && h.length === 2) {
		// 모서리 손잡이 + Shift: 원래 비율 유지
		const fixed = { x: h.includes('w') ? r.x + r.w : r.x, y: h.includes('n') ? r.y + r.h : r.y };
		nr = dragRect(fixed, p, false, r.w / Math.max(1, r.h));
	}
	return { ...start, r: nr } as Obj;
}

// ── 기하 연산에 맞춰 객체 좌표 바꾸기 ──

export function geoSize(W: number, H: number, g: Geo): { w: number; h: number } {
	if (g.t === 'crop') return { w: Math.round(g.r.w), h: Math.round(g.r.h) };
	if (g.t === 'rotate') return { w: H, h: W };
	if (g.t === 'resize') return { w: g.w, h: g.h };
	return { w: W, h: H };
}

export function transformObj(o: Obj, g: Geo, W: number, H: number): Obj {
	let f: (p: Pt) => Pt;
	let s = 1;
	switch (g.t) {
		case 'crop':
			f = (p) => ({ x: p.x - Math.round(g.r.x), y: p.y - Math.round(g.r.y) });
			break;
		case 'rotate':
			f = g.dir === 1 ? (p) => ({ x: H - p.y, y: p.x }) : (p) => ({ x: p.y, y: W - p.x });
			break;
		case 'flip':
			f = g.axis === 'h' ? (p) => ({ x: W - p.x, y: p.y }) : (p) => ({ x: p.x, y: H - p.y });
			break;
		case 'resize': {
			const sx = g.w / W;
			const sy = g.h / H;
			s = Math.sqrt(sx * sy);
			f = (p) => ({ x: p.x * sx, y: p.y * sy });
			break;
		}
	}
	const sz = (n: number) => Math.max(1, Math.round(n * s * 100) / 100);
	if ('r' in o) {
		const r = normRect(f({ x: o.r.x, y: o.r.y }), f({ x: o.r.x + o.r.w, y: o.r.y + o.r.h }));
		const extra =
			o.t === 'mosaic' ? { block: sz(o.block) } : o.t === 'blur' ? { radius: sz(o.radius) } : o.t === 'rect' || o.t === 'ellipse' ? { width: sz(o.width) } : o.t === 'zoom' ? { width: sz(o.width), c: f(o.c) } : {};
		return { ...o, r, ...extra } as Obj;
	}
	if ('a' in o) return { ...o, a: f(o.a), b: f(o.b), width: sz(o.width) };
	if ('pts' in o) return { ...o, pts: o.pts.map(f), width: sz(o.width) };
	if (o.t === 'step') return { ...o, at: f(o.at), size: sz(o.size) };
	// 텍스트는 똑바로 선 채로 가운데만 옮긴다
	const b = bbox(o);
	const size = sz(o.size);
	const c = f({ x: o.at.x + b.w / 2, y: o.at.y + b.h / 2 });
	const nb = textBox({ ...o, size });
	return { ...o, size, at: { x: c.x - nb.w / 2, y: c.y - nb.h / 2 } };
}

export function applyGeo(doc: Doc, g: Geo, W: number, H: number): Doc {
	return { geo: [...doc.geo, g], objs: doc.objs.map((o) => transformObj(o, g, W, H)) };
}

/** 다음 번호 (지금 있는 번호 중 가장 큰 수 + 1) */
export function nextStep(objs: Obj[]): number {
	return objs.reduce((m, o) => (o.t === 'step' ? Math.max(m, o.n) : m), 0) + 1;
}
