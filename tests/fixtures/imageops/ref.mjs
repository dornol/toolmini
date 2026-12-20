// image-ops.ts 의 결과를 견줄 기준: 캔버스를 쓰지 않고 픽셀 배열로 직접 계산한다 (RGBA, 불투명 원본)
export const W = 37;
export const H = 23;

/** 원본: 픽셀마다 다른 값 (불투명) */
export function source() {
	const d = new Uint8ClampedArray(W * H * 4);
	for (let y = 0; y < H; y++)
		for (let x = 0; x < W; x++) {
			const i = (y * W + x) * 4;
			d[i] = (x * 7 + y * 3) % 256;
			d[i + 1] = (y * 11 + x) % 256;
			d[i + 2] = (x * y * 5) % 256;
			d[i + 3] = 255;
		}
	return { w: W, h: H, d };
}

/** 이미지 연산 목록 (이름 → ops, 보정) */
export const CASES = {
	'crop-fractional': { ops: [{ t: 'crop', r: { x: 5.5, y: 3.2, w: 10.3, h: 7.7 } }] },
	'rotate-cw': { ops: [{ t: 'rotate', dir: 1 }] },
	'rotate-ccw': { ops: [{ t: 'rotate', dir: -1 }] },
	'flip-h': { ops: [{ t: 'flip', axis: 'h' }] },
	'flip-v': { ops: [{ t: 'flip', axis: 'v' }] },
	'rotate-crop-flip': { ops: [{ t: 'rotate', dir: 1 }, { t: 'crop', r: { x: 2, y: 4, w: 15, h: 20 } }, { t: 'flip', axis: 'h' }] },
	redact: { ops: [{ t: 'redact', r: { x: 4, y: 5, w: 9, h: 6 }, color: '#112233' }] },
	mosaic: { ops: [{ t: 'mosaic', r: { x: 3, y: 2, w: 27, h: 18 }, block: 6 }] },
	'blur-inside': { ops: [{ t: 'blur', r: { x: 10, y: 6, w: 14, h: 10 }, radius: 3 }] },
	'blur-edge': { ops: [{ t: 'blur', r: { x: 0, y: 0, w: 12, h: 23 }, radius: 3 }] },
	brightness: { adjust: { brightness: 150, contrast: 100, saturate: 100, grayscale: false } },
	contrast: { adjust: { brightness: 100, contrast: 60, saturate: 100, grayscale: false } },
	saturate: { adjust: { brightness: 100, contrast: 100, saturate: 40, grayscale: false } },
	grayscale: { adjust: { brightness: 100, contrast: 100, saturate: 100, grayscale: true } },
	'adjust-all': { adjust: { brightness: 120, contrast: 130, saturate: 70, grayscale: false } }
};

const px = (img, x, y) => img.d.subarray((y * img.w + x) * 4, (y * img.w + x) * 4 + 4);
const blank = (w, h) => ({ w, h, d: new Uint8ClampedArray(w * h * 4) });
const map = (img, w, h, f) => {
	const o = blank(w, h);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o.d.set(px(img, ...f(x, y)), (y * w + x) * 4);
	return o;
};
const clamp = (r, w, h) => {
	const x0 = Math.max(0, Math.floor(r.x));
	const y0 = Math.max(0, Math.floor(r.y));
	const x1 = Math.min(w, Math.ceil(r.x + r.w));
	const y1 = Math.min(h, Math.ceil(r.y + r.h));
	return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

/** 기준 결과. blur 는 가우스(σ = radius) — 이미지 밖은 가장자리 픽셀로 늘린다(사용자가 기대하는 흐림) */
export function expected(name) {
	let img = source();
	const c = CASES[name];
	for (const op of c.ops ?? []) {
		const { w, h } = img;
		if (op.t === 'crop') {
			const r = clamp(op.r, w, h);
			img = map(img, r.w, r.h, (x, y) => [x + r.x, y + r.y]);
		} else if (op.t === 'rotate') img = op.dir === 1 ? map(img, h, w, (x, y) => [y, h - 1 - x]) : map(img, h, w, (x, y) => [w - 1 - y, x]);
		else if (op.t === 'flip') img = op.axis === 'h' ? map(img, w, h, (x, y) => [w - 1 - x, y]) : map(img, w, h, (x, y) => [x, h - 1 - y]);
		else if (op.t === 'redact') {
			const r = clamp(op.r, w, h);
			const rgb = [1, 3, 5].map((i) => parseInt(op.color.slice(i, i + 2), 16));
			for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) px(img, x, y).set([...rgb, 255]);
		} else if (op.t === 'mosaic') {
			// 블록(이미지 원점에 맞춘 격자) 평균을 블록 안 영역에 칠한다
			const r = clamp(op.r, w, h);
			const b = op.block;
			const out = { w, h, d: img.d.slice() };
			for (let y = r.y; y < r.y + r.h; y++)
				for (let x = r.x; x < r.x + r.w; x++) {
					const bx = Math.floor(x / b) * b;
					const by = Math.floor(y / b) * b;
					const s = [0, 0, 0];
					let n = 0;
					for (let yy = by; yy < Math.min(by + b, h); yy++)
						for (let xx = bx; xx < Math.min(bx + b, w); xx++) {
							const p = px(img, xx, yy);
							s[0] += p[0];
							s[1] += p[1];
							s[2] += p[2];
							n++;
						}
					px(out, x, y).set([...s.map((v) => Math.round(v / n)), 255]);
				}
			img = out;
		} else if (op.t === 'blur') {
			const r = clamp(op.r, w, h);
			const sigma = op.radius;
			const rad = Math.ceil(sigma * 3);
			const k = Array.from({ length: rad * 2 + 1 }, (_, i) => Math.exp(-((i - rad) ** 2) / (2 * sigma * sigma)));
			const ks = k.reduce((a, b) => a + b);
			const at = (x, y) => px(img, Math.min(w - 1, Math.max(0, x)), Math.min(h - 1, Math.max(0, y)));
			const tmp = new Float64Array(w * h * 3);
			for (let y = 0; y < h; y++)
				for (let x = 0; x < w; x++)
					for (let ch = 0; ch < 3; ch++) {
						let s = 0;
						for (let i = -rad; i <= rad; i++) s += at(x + i, y)[ch] * k[i + rad];
						tmp[(y * w + x) * 3 + ch] = s / ks;
					}
			const out = { w, h, d: img.d.slice() };
			for (let y = r.y; y < r.y + r.h; y++)
				for (let x = r.x; x < r.x + r.w; x++)
					for (let ch = 0; ch < 3; ch++) {
						let s = 0;
						for (let i = -rad; i <= rad; i++) s += tmp[(Math.min(h - 1, Math.max(0, y + i)) * w + x) * 3 + ch] * k[i + rad];
						out.d[(y * w + x) * 4 + ch] = Math.round(s / ks);
					}
			img = out;
		}
	}
	if (c.adjust) {
		// CSS 필터 함수 (Filter Effects 1): sRGB 값에 그대로, 순서대로
		const a = c.adjust;
		const fs = [];
		if (a.brightness !== 100) fs.push((v) => v.map((x) => x * (a.brightness / 100)));
		if (a.contrast !== 100) fs.push((v) => v.map((x) => (x - 0.5) * (a.contrast / 100) + 0.5));
		const sat = (s) => (v) => {
			const m = [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s];
			return [0, 1, 2].map((i) => m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2]);
		};
		if (a.saturate !== 100) fs.push(sat(a.saturate / 100));
		if (a.grayscale) fs.push(sat(0));
		const out = { w: img.w, h: img.h, d: img.d.slice() };
		for (let i = 0; i < out.d.length; i += 4) {
			let v = [0, 1, 2].map((ch) => img.d[i + ch] / 255);
			for (const f of fs) v = f(v).map((x) => Math.min(1, Math.max(0, x)));
			v.forEach((x, ch) => (out.d[i + ch] = Math.round(x * 255)));
		}
		img = out;
	}
	return img;
}

/** 결과와 기준의 차이: 크기, 채널 최대·평균 차이, 원본(같은 크기일 때)과의 평균 차이, 알파가 255 가 아닌 픽셀 수 */
export function compare(got, want) {
	if (got.w !== want.w || got.h !== want.h) return { size: `${got.w}x${got.h} ≠ ${want.w}x${want.h}` };
	let max = 0;
	let sum = 0;
	let alpha = 0;
	const src = source();
	let fromSrc = 0;
	for (let i = 0; i < got.d.length; i++) {
		const dlt = Math.abs(got.d[i] - want.d[i]);
		max = Math.max(max, dlt);
		sum += dlt;
		if (i % 4 === 3 && got.d[i] !== 255) alpha++;
		if (got.w === src.w && got.h === src.h) fromSrc += Math.abs(got.d[i] - src.d[i]);
	}
	return { max, mean: +(sum / got.d.length).toFixed(3), alphaNot255: alpha, meanFromSource: +(fromSrc / got.d.length).toFixed(3) };
}
