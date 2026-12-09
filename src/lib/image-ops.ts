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
		case 'rotate': {
			const c = canvas(H, W);
			const ctx = c.getContext('2d')!;
			ctx.translate(op.dir === 1 ? H : 0, op.dir === 1 ? 0 : W);
			ctx.rotate((op.dir * Math.PI) / 2);
			ctx.drawImage(src, 0, 0);
			return c;
		}
		case 'flip': {
			const c = canvas(W, H);
			const ctx = c.getContext('2d')!;
			if (op.axis === 'h') ctx.setTransform(-1, 0, 0, 1, W, 0);
			else ctx.setTransform(1, 0, 0, -1, 0, H);
			ctx.drawImage(src, 0, 0);
			return c;
		}
		case 'mosaic': {
			const r = clampRect(op.r, W, H);
			if (!r) return src;
			const b = Math.max(2, Math.round(op.block));
			// 블록 격자를 이미지 원점에 맞춰, 겹치는 영역을 여러 번 칠해도 같은 결과가 되게 한다
			const gx = Math.floor(r.x / b) * b;
			const gy = Math.floor(r.y / b) * b;
			const gw = Math.ceil((r.x + r.w - gx) / b);
			const gh = Math.ceil((r.y + r.h - gy) / b);
			const small = canvas(gw, gh);
			const sctx = small.getContext('2d')!;
			sctx.imageSmoothingEnabled = true;
			sctx.imageSmoothingQuality = 'high';
			sctx.drawImage(src, gx, gy, gw * b, gh * b, 0, 0, gw, gh);
			const ctx = src.getContext('2d')!;
			ctx.save();
			ctx.beginPath();
			ctx.rect(r.x, r.y, r.w, r.h);
			ctx.clip();
			ctx.imageSmoothingEnabled = false;
			ctx.drawImage(small, 0, 0, gw, gh, gx, gy, gw * b, gh * b);
			ctx.restore();
			return src;
		}
		case 'blur': {
			const r = clampRect(op.r, W, H);
			if (!r) return src;
			const pad = Math.ceil(op.radius * 3);
			const tmp = canvas(W, H);
			const tctx = tmp.getContext('2d')!;
			tctx.filter = `blur(${op.radius}px)`;
			// 주변 픽셀까지 포함해 흐려야 가장자리가 투명하게 번지지 않는다
			tctx.drawImage(src, r.x - pad, r.y - pad, r.w + pad * 2, r.h + pad * 2, r.x - pad, r.y - pad, r.w + pad * 2, r.h + pad * 2);
			const ctx = src.getContext('2d')!;
			ctx.save();
			ctx.beginPath();
			ctx.rect(r.x, r.y, r.w, r.h);
			ctx.clip();
			ctx.drawImage(tmp, 0, 0);
			ctx.restore();
			return src;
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

/** 최종 출력: 보정(필터)과 배경 채우기(JPEG는 투명을 지원하지 않음)를 적용 */
export function finalize(src: HTMLCanvasElement, adjust: Adjust, fillBg: string | null): HTMLCanvasElement {
	const filter = cssFilter(adjust);
	if (filter === 'none' && !fillBg) return src;
	const c = canvas(src.width, src.height);
	const ctx = c.getContext('2d')!;
	if (fillBg) {
		ctx.fillStyle = fillBg;
		ctx.fillRect(0, 0, c.width, c.height);
	}
	ctx.filter = filter;
	ctx.drawImage(src, 0, 0);
	return c;
}
