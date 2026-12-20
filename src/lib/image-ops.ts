/**
 * 비파괴 이미지 편집: 원본 비트맵에 연산 목록을 순서대로 적용해 결과 캔버스를 만든다.
 * 각 연산의 좌표는 "그 연산을 적용하던 시점의 캔버스" 기준이다 (회전·자르기 뒤에도 그대로 재현됨).
 */

export type Rect = { x: number; y: number; w: number; h: number };
export type Pt = { x: number; y: number };

export type Op =
	| { t: 'crop'; r: Rect }
	| { t: 'rotate'; dir: 1 | -1 }
	| { t: 'flip'; axis: 'h' | 'v' }
	| { t: 'mosaic'; r: Rect; block: number }
	| { t: 'blur'; r: Rect; radius: number }
	| { t: 'redact'; r: Rect; color: string }
	| { t: 'box'; r: Rect; color: string; width: number }
	| { t: 'arrow'; from: Pt; to: Pt; color: string; width: number }
	| { t: 'text'; at: Pt; text: string; color: string; size: number; bg: boolean };

export function normRect(a: Pt, b: Pt): Rect {
	return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

/** 캔버스 안으로 자르고 정수 픽셀로 맞춘다 */
export function clampRect(r: Rect, w: number, h: number): Rect | null {
	const x0 = Math.max(0, Math.floor(r.x));
	const y0 = Math.max(0, Math.floor(r.y));
	const x1 = Math.min(w, Math.ceil(r.x + r.w));
	const y1 = Math.min(h, Math.ceil(r.y + r.h));
	return x1 - x0 >= 1 && y1 - y0 >= 1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

function canvas(w: number, h: number) {
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	return c;
}

// ── 픽셀 계산 (캔버스 기능에 기대지 않음: Safari 는 ctx.filter 가 없고, Firefox 는 90° 회전도 보간하며,
//    축소로 만든 모자이크는 브라우저마다 값이 달라서) ──

type Px = { w: number; h: number; d: Uint8ClampedArray };

export function rotatePixels(p: Px, dir: 1 | -1): Px {
	const { w, h, d } = p;
	const o = new Uint8ClampedArray(d.length);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			// 시계 방향(1): (x, y) → (h-1-y, x), 반시계(-1): (x, y) → (y, w-1-x). 결과 폭은 h
			const nx = dir === 1 ? h - 1 - y : y;
			const ny = dir === 1 ? x : w - 1 - x;
			o.set(d.subarray((y * w + x) * 4, (y * w + x) * 4 + 4), (ny * h + nx) * 4);
		}
	return { w: h, h: w, d: o };
}

export function flipPixels(p: Px, axis: 'h' | 'v'): Px {
	const { w, h, d } = p;
	const o = new Uint8ClampedArray(d.length);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const sx = axis === 'h' ? w - 1 - x : x;
			const sy = axis === 'h' ? y : h - 1 - y;
			o.set(d.subarray((sy * w + sx) * 4, (sy * w + sx) * 4 + 4), (y * w + x) * 4);
		}
	return { w, h, d: o };
}

/** 모자이크: 이미지 원점에 맞춘 b×b 격자의 블록 평균(알파 가중)을 r 안에 칠한다 */
export function mosaicPixels(p: Px, r: Rect, b: number) {
	const { w, h, d } = p;
	for (let by = Math.floor(r.y / b) * b; by < r.y + r.h; by += b)
		for (let bx = Math.floor(r.x / b) * b; bx < r.x + r.w; bx += b) {
			let sr = 0,
				sg = 0,
				sb = 0,
				sa = 0,
				n = 0;
			const x1 = Math.min(bx + b, w);
			const y1 = Math.min(by + b, h);
			for (let y = by; y < y1; y++)
				for (let x = bx; x < x1; x++) {
					const i = (y * w + x) * 4;
					const a = d[i + 3];
					sr += d[i] * a;
					sg += d[i + 1] * a;
					sb += d[i + 2] * a;
					sa += a;
					n++;
				}
			const c = sa ? [sr / sa, sg / sa, sb / sa, sa / n] : [0, 0, 0, 0];
			for (let y = Math.max(by, r.y); y < Math.min(y1, r.y + r.h); y++)
				for (let x = Math.max(bx, r.x); x < Math.min(x1, r.x + r.w); x++) d.set(c, (y * w + x) * 4);
		}
}

/** 가우스(σ)에 가까운 상자 3개의 폭 (Kutskir) */
function boxesForGauss(sigma: number): number[] {
	const n = 3;
	let wl = Math.floor(Math.sqrt((12 * sigma * sigma) / n + 1));
	if (wl % 2 === 0) wl--;
	const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
	return Array.from({ length: n }, (_, i) => (i < m ? wl : wl + 2));
}

/** 한 줄 상자 흐림 (가장자리 밖은 가장자리 값으로) */
function boxLine(src: Float32Array, dst: Float32Array, start: number, step: number, len: number, br: number) {
	const k = 1 / (br * 2 + 1);
	for (let ch = 0; ch < 4; ch++) {
		const at = (i: number) => src[start + Math.min(len - 1, Math.max(0, i)) * step + ch];
		let acc = 0;
		for (let i = -br; i <= br; i++) acc += at(i);
		for (let i = 0; i < len; i++) {
			dst[start + i * step + ch] = acc * k;
			acc += at(i + br + 1) - at(i - br);
		}
	}
}

/** 흐림: CSS blur(radius) 처럼 σ = radius 인 가우스(상자 3번)로 r 안을 흐린다. 이미지 밖은 가장자리 픽셀로 늘린다 */
export function blurPixels(p: Px, r: Rect, radius: number) {
	const { w, h, d } = p;
	if (radius < 0.5) return;
	const pad = Math.ceil(radius * 3);
	// 주변까지 잘라 계산 (알파 곱한 값으로)
	const x0 = Math.max(0, r.x - pad);
	const y0 = Math.max(0, r.y - pad);
	const cw = Math.min(w, r.x + r.w + pad) - x0;
	const ch = Math.min(h, r.y + r.h + pad) - y0;
	const a = new Float32Array(cw * ch * 4);
	const b = new Float32Array(cw * ch * 4);
	for (let y = 0; y < ch; y++)
		for (let x = 0; x < cw; x++) {
			const i = ((y0 + y) * w + x0 + x) * 4;
			const o = (y * cw + x) * 4;
			const al = d[i + 3] / 255;
			a[o] = d[i] * al;
			a[o + 1] = d[i + 1] * al;
			a[o + 2] = d[i + 2] * al;
			a[o + 3] = d[i + 3];
		}
	for (const size of boxesForGauss(radius)) {
		const br = (size - 1) / 2;
		for (let y = 0; y < ch; y++) boxLine(a, b, y * cw * 4, 4, cw, br);
		for (let x = 0; x < cw; x++) boxLine(b, a, x * 4, cw * 4, ch, br);
	}
	for (let y = r.y; y < r.y + r.h; y++)
		for (let x = r.x; x < r.x + r.w; x++) {
			const o = ((y - y0) * cw + x - x0) * 4;
			const i = (y * w + x) * 4;
			const al = a[o + 3] / 255;
			d[i] = al ? a[o] / al : 0;
			d[i + 1] = al ? a[o + 1] / al : 0;
			d[i + 2] = al ? a[o + 2] / al : 0;
			d[i + 3] = a[o + 3];
		}
}

/** 보정: CSS 필터 함수(Filter Effects 1)의 식을 같은 순서로 (brightness → contrast → saturate → grayscale) */
export function adjustPixels(p: Px, a: Adjust) {
	const fs: ((v: number[]) => number[])[] = [];
	if (a.brightness !== 100) fs.push((v) => v.map((x) => x * (a.brightness / 100)));
	if (a.contrast !== 100) fs.push((v) => v.map((x) => (x - 0.5) * (a.contrast / 100) + 0.5));
	const sat = (s: number) => (v: number[]) => [
		(0.213 + 0.787 * s) * v[0] + (0.715 - 0.715 * s) * v[1] + (0.072 - 0.072 * s) * v[2],
		(0.213 - 0.213 * s) * v[0] + (0.715 + 0.285 * s) * v[1] + (0.072 - 0.072 * s) * v[2],
		(0.213 - 0.213 * s) * v[0] + (0.715 - 0.715 * s) * v[1] + (0.072 + 0.928 * s) * v[2]
	];
	if (a.saturate !== 100) fs.push(sat(a.saturate / 100));
	if (a.grayscale) fs.push(sat(0));
	if (!fs.length) return;
	const d = p.d;
	for (let i = 0; i < d.length; i += 4) {
		let v = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255];
		for (const f of fs) v = f(v).map((x) => Math.min(1, Math.max(0, x)));
		d[i] = v[0] * 255;
		d[i + 1] = v[1] * 255;
		d[i + 2] = v[2] * 255;
	}
}

const pixelsOf = (c: HTMLCanvasElement): Px => ({ w: c.width, h: c.height, d: c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data });
function toCanvas(p: Px, into?: HTMLCanvasElement): HTMLCanvasElement {
	const c = into ?? canvas(p.w, p.h);
	c.getContext('2d')!.putImageData(new ImageData(p.d as Uint8ClampedArray<ArrayBuffer>, p.w, p.h), 0, 0);
	return c;
}

export const FONT = "-apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";

function drawArrow(ctx: CanvasRenderingContext2D, from: Pt, to: Pt, color: string, width: number) {
	const ang = Math.atan2(to.y - from.y, to.x - from.x);
	const head = Math.max(10, width * 3.5);
	ctx.strokeStyle = color;
	ctx.fillStyle = color;
	ctx.lineWidth = width;
	ctx.lineCap = 'round';
	ctx.beginPath();
	ctx.moveTo(from.x, from.y);
	// 선이 화살촉 끝을 뚫고 나오지 않게 촉 길이만큼 덜 그린다
	ctx.lineTo(to.x - Math.cos(ang) * head * 0.8, to.y - Math.sin(ang) * head * 0.8);
	ctx.stroke();
	ctx.beginPath();
	ctx.moveTo(to.x, to.y);
	ctx.lineTo(to.x - head * Math.cos(ang - Math.PI / 7), to.y - head * Math.sin(ang - Math.PI / 7));
	ctx.lineTo(to.x - head * Math.cos(ang + Math.PI / 7), to.y - head * Math.sin(ang + Math.PI / 7));
	ctx.closePath();
	ctx.fill();
}

export function textMetrics(ctx: CanvasRenderingContext2D, text: string, size: number) {
	ctx.font = `600 ${size}px ${FONT}`;
	const lines = text.split('\n');
	const lh = size * 1.25;
	return { lines, lh, width: Math.max(...lines.map((l) => ctx.measureText(l).width)), height: lines.length * lh };
}

/** 연산 하나를 적용한 새 캔버스(크기가 바뀌는 연산) 또는 같은 캔버스를 돌려준다 */
export function applyOp(src: HTMLCanvasElement, op: Op): HTMLCanvasElement {
	const W = src.width;
	const H = src.height;
	switch (op.t) {
		case 'crop': {
			const r = clampRect(op.r, W, H);
			if (!r) return src;
			const c = canvas(r.w, r.h);
			c.getContext('2d')!.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
			return c;
		}
		case 'rotate':
			return toCanvas(rotatePixels(pixelsOf(src), op.dir));
		case 'flip':
			return toCanvas(flipPixels(pixelsOf(src), op.axis));
		case 'mosaic': {
			const r = clampRect(op.r, W, H);
			if (!r) return src;
			const p = pixelsOf(src);
			mosaicPixels(p, r, Math.max(2, Math.round(op.block)));
			return toCanvas(p, src);
		}
		case 'blur': {
			const r = clampRect(op.r, W, H);
			if (!r) return src;
			const p = pixelsOf(src);
			blurPixels(p, r, op.radius);
			return toCanvas(p, src);
		}
		case 'redact': {
			const ctx = src.getContext('2d')!;
			ctx.fillStyle = op.color;
			ctx.fillRect(op.r.x, op.r.y, op.r.w, op.r.h);
			return src;
		}
		case 'box': {
			const ctx = src.getContext('2d')!;
			ctx.strokeStyle = op.color;
			ctx.lineWidth = op.width;
			ctx.lineJoin = 'round';
			ctx.strokeRect(op.r.x, op.r.y, op.r.w, op.r.h);
			return src;
		}
		case 'arrow':
			drawArrow(src.getContext('2d')!, op.from, op.to, op.color, op.width);
			return src;
		case 'text': {
			const ctx = src.getContext('2d')!;
			const m = textMetrics(ctx, op.text, op.size);
			if (op.bg) {
				const p = op.size * 0.3;
				ctx.fillStyle = 'rgba(0,0,0,0.6)';
				ctx.beginPath();
				ctx.roundRect(op.at.x - p, op.at.y - p, m.width + p * 2, m.height + p * 2, p);
				ctx.fill();
			}
			ctx.fillStyle = op.color;
			ctx.textBaseline = 'top';
			m.lines.forEach((l, i) => ctx.fillText(l, op.at.x, op.at.y + i * m.lh + op.size * 0.1));
			return src;
		}
	}
}

export function render(base: ImageBitmap | HTMLCanvasElement, ops: Op[]): HTMLCanvasElement {
	let c = canvas(base.width, base.height);
	c.getContext('2d')!.drawImage(base, 0, 0);
	for (const op of ops) c = applyOp(c, op);
	return c;
}

export type Adjust = { brightness: number; contrast: number; saturate: number; grayscale: boolean };
export const NO_ADJUST: Adjust = { brightness: 100, contrast: 100, saturate: 100, grayscale: false };

export function cssFilter(a: Adjust) {
	const f = [];
	if (a.brightness !== 100) f.push(`brightness(${a.brightness}%)`);
	if (a.contrast !== 100) f.push(`contrast(${a.contrast}%)`);
	if (a.saturate !== 100) f.push(`saturate(${a.saturate}%)`);
	if (a.grayscale) f.push('grayscale(100%)');
	return f.join(' ') || 'none';
}

/** 최종 출력: 보정과 배경 채우기(JPEG는 투명을 지원하지 않음). 보정은 픽셀로 계산한다 (Safari 는 ctx.filter 가 없어 무시됨) */
export function finalize(src: HTMLCanvasElement, adjust: Adjust, fillBg: string | null): HTMLCanvasElement {
	if (cssFilter(adjust) === 'none' && !fillBg) return src;
	const p = pixelsOf(src);
	adjustPixels(p, adjust);
	const adjusted = toCanvas(p);
	if (!fillBg) return adjusted;
	const c = canvas(src.width, src.height);
	const ctx = c.getContext('2d')!;
	ctx.fillStyle = fillBg;
	ctx.fillRect(0, 0, c.width, c.height);
	ctx.drawImage(adjusted, 0, 0);
	return c;
}
