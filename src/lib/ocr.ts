/**
 * 글자 인식(OCR): PaddleOCR PP-OCRv5 (mobile) 의 ONNX 모델로.
 * 1) 글자 영역 찾기(DB): 확률 지도 → 이진화 → 연결 요소 → 최소 넓이 사각형 → 넓히기(unclip)
 * 2) 영역마다 잘라 높이 48 로 맞춰 글자 인식(SVTR) → CTC 로 풀기
 * 3) 줄 단위로 묶기
 * 화면(캔버스)에 의존하는 부분은 워커에서 하고, 여기는 숫자 계산만 한다.
 */

export type Point = { x: number; y: number };
/** 회전된 사각형: 중심·너비·높이·각도(라디안, 너비 방향) */
export type RotRect = { cx: number; cy: number; w: number; h: number; angle: number };
export type Box = RotRect & { score: number };
export type Line = { text: string; score: number; box: RotRect; quad: Point[] };

// ── 글자 영역 찾기 (DB 후처리) ──

export const DET = { thresh: 0.3, boxThresh: 0.6, unclip: 1.5, minSize: 3, maxCandidates: 1000 };

/** 큰 이미지는 긴 변을 maxSide 로 줄이고, 32 의 배수로 맞춘다 */
export function detSize(w: number, h: number, maxSide = 1920, minSide = 64): { w: number; h: number; ratio: number } {
	let ratio = 1;
	if (Math.max(w, h) > maxSide) ratio = maxSide / Math.max(w, h);
	if (Math.min(w, h) * ratio < minSide) ratio = minSide / Math.min(w, h);
	const rw = Math.max(32, Math.round((w * ratio) / 32) * 32);
	const rh = Math.max(32, Math.round((h * ratio) / 32) * 32);
	return { w: rw, h: rh, ratio };
}

/** RGBA → [1,3,H,W] float32, BGR 순서, ImageNet 평균·표준편차 (PaddleOCR 학습 설정) */
export function detTensor(rgba: Uint8ClampedArray, w: number, h: number): Float32Array {
	const out = new Float32Array(3 * w * h);
	const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
	const plane = w * h;
	for (let i = 0; i < plane; i++) {
		const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
		out[i] = (b / 255 - mean[0]) / std[0];
		out[plane + i] = (g / 255 - mean[1]) / std[1];
		out[2 * plane + i] = (r / 255 - mean[2]) / std[2];
	}
	return out;
}

function convexHull(pts: Point[]): Point[] {
	const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
	if (p.length < 3) return p;
	const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
	const lower: Point[] = [];
	for (const q of p) {
		while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
		lower.push(q);
	}
	const upper: Point[] = [];
	for (let i = p.length - 1; i >= 0; i--) {
		const q = p[i];
		while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
		upper.push(q);
	}
	return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** 볼록 껍질의 각 변 방향으로 돌려 보며 가장 작은 사각형 (rotating calipers) */
export function minAreaRect(pts: Point[]): RotRect {
	const hull = convexHull(pts);
	if (hull.length === 1) return { cx: hull[0].x, cy: hull[0].y, w: 0, h: 0, angle: 0 };
	let best: RotRect | null = null, bestArea = Infinity;
	for (let i = 0; i < hull.length; i++) {
		const a = hull[i], b = hull[(i + 1) % hull.length];
		const ang = Math.atan2(b.y - a.y, b.x - a.x);
		const c = Math.cos(ang), s = Math.sin(ang);
		let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
		for (const q of hull) {
			const u = q.x * c + q.y * s, v = -q.x * s + q.y * c;
			if (u < minU) minU = u;
			if (u > maxU) maxU = u;
			if (v < minV) minV = v;
			if (v > maxV) maxV = v;
		}
		const area = (maxU - minU) * (maxV - minV);
		if (area < bestArea) {
			bestArea = area;
			const mu = (minU + maxU) / 2, mv = (minV + maxV) / 2;
			best = { cx: mu * c - mv * s, cy: mu * s + mv * c, w: maxU - minU, h: maxV - minV, angle: ang };
		}
	}
	// 너비가 긴 쪽이 되게 (가로 글줄), 각도는 -45°~45° 근처로
	let r = best!;
	if (r.h > r.w) r = { ...r, w: r.h, h: r.w, angle: r.angle + Math.PI / 2 };
	while (r.angle > Math.PI / 2) r.angle -= Math.PI;
	while (r.angle <= -Math.PI / 2) r.angle += Math.PI;
	return r;
}

export function rectCorners(r: RotRect): Point[] {
	const c = Math.cos(r.angle), s = Math.sin(r.angle);
	const hw = r.w / 2, hh = r.h / 2;
	return [
		[-hw, -hh],
		[hw, -hh],
		[hw, hh],
		[-hw, hh]
	].map(([u, v]) => ({ x: r.cx + u * c - v * s, y: r.cy + u * s + v * c }));
}

/** 확률 지도(prob, w×h) → 글자 영역 (원본 좌표로: 지도 좌표 / ratioX·ratioY) */
export function dbBoxes(prob: Float32Array, w: number, h: number, scaleX: number, scaleY: number, imgW: number, imgH: number): Box[] {
	const seen = new Uint8Array(w * h);
	const boxes: Box[] = [];
	const stack: number[] = [];
	for (let start = 0; start < w * h && boxes.length < DET.maxCandidates; start++) {
		if (seen[start] || prob[start] <= DET.thresh) continue;
		// 8방향 연결 요소
		const pts: Point[] = [];
		let sum = 0;
		stack.push(start);
		seen[start] = 1;
		while (stack.length) {
			const i = stack.pop()!;
			const x = i % w, y = (i - x) / w;
			pts.push({ x, y });
			sum += prob[i];
			for (let dy = -1; dy <= 1; dy++)
				for (let dx = -1; dx <= 1; dx++) {
					const nx = x + dx, ny = y + dy;
					if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
					const j = ny * w + nx;
					if (!seen[j] && prob[j] > DET.thresh) {
						seen[j] = 1;
						stack.push(j);
					}
				}
		}
		if (pts.length < 4) continue;
		const score = sum / pts.length;
		if (score < DET.boxThresh) continue;
		// 화소 모서리까지 넣어 사각형을 구한다
		const corners = pts.flatMap((p) => [p, { x: p.x + 1, y: p.y }, { x: p.x, y: p.y + 1 }, { x: p.x + 1, y: p.y + 1 }]);
		const r = minAreaRect(corners);
		if (Math.min(r.w, r.h) < DET.minSize) continue;
		// 넓히기: 넓이×비율/둘레 만큼 사방으로
		const d = (r.w * r.h * DET.unclip) / (2 * (r.w + r.h));
		const grown: RotRect = { ...r, w: r.w + 2 * d, h: r.h + 2 * d };
		if (Math.min(grown.w, grown.h) < DET.minSize + 2) continue;
		// 원본 좌표로 (가로·세로 비율이 다를 수 있음)
		const cs = rectCorners(grown).map((p) => ({ x: Math.min(imgW, Math.max(0, p.x / scaleX)), y: Math.min(imgH, Math.max(0, p.y / scaleY)) }));
		const back = minAreaRect(cs);
		boxes.push({ ...back, score });
	}
	return boxes;
}

// ── 글자 인식 ──

export const REC_H = 48;

/** 잘라 낸 글줄의 너비 (높이 48 기준, 최소 320 으로 채움) */
export function recWidth(cropW: number, cropH: number, maxW = 3200): { w: number; padded: number } {
	const w = Math.min(maxW, Math.max(1, Math.ceil((REC_H * cropW) / Math.max(1, cropH))));
	return { w, padded: Math.max(320, w) };
}

/** RGBA(w×48) → [1,3,48,padded], BGR, (x/255-0.5)/0.5, 남는 오른쪽은 0 */
export function recTensor(rgba: Uint8ClampedArray, w: number, padded: number): Float32Array {
	const out = new Float32Array(3 * REC_H * padded);
	const plane = REC_H * padded;
	for (let y = 0; y < REC_H; y++)
		for (let x = 0; x < w; x++) {
			const i = (y * w + x) * 4, o = y * padded + x;
			out[o] = (rgba[i + 2] / 255 - 0.5) / 0.5;
			out[plane + o] = (rgba[i + 1] / 255 - 0.5) / 0.5;
			out[2 * plane + o] = (rgba[i] / 255 - 0.5) / 0.5;
		}
	return out;
}

/**
 * CTC 그리디: [T, C] 확률에서 최댓값, 같은 글자 반복·빈칸(0) 빼기. 사전 끝 다음 칸은 공백.
 * 한국어 모델은 띄어쓰기를 자주 빠뜨려서, 글자가 나온 시간 칸의 간격이 보통보다 크게 벌어지면 공백을 넣는다 (inferSpaces).
 */
export function ctcDecode(probs: Float32Array, T: number, C: number, dict: string[], inferSpaces = true): { text: string; score: number } {
	const chars: { ch: string; t: number; p: number }[] = [];
	let last = -1;
	for (let t = 0; t < T; t++) {
		let best = 0, bp = -Infinity;
		const off = t * C;
		for (let c = 0; c < C; c++) {
			const p = probs[off + c];
			if (p > bp) {
				bp = p;
				best = c;
			}
		}
		if (best !== 0 && best !== last) chars.push({ ch: best - 1 < dict.length ? dict[best - 1] : ' ', t, p: bp });
		last = best;
	}
	const score = chars.length ? chars.reduce((a, c) => a + c.p, 0) / chars.length : 0;
	if (!inferSpaces || chars.length < 4) return { text: chars.map((c) => c.ch).join(''), score };
	// 공백이 아닌 글자 사이 간격의 가운데값
	const gaps: number[] = [];
	for (let i = 1; i < chars.length; i++) if (chars[i].ch !== ' ' && chars[i - 1].ch !== ' ') gaps.push(chars[i].t - chars[i - 1].t);
	const sorted = [...gaps].sort((a, b) => a - b);
	const median = sorted[Math.floor(sorted.length / 2)] || 1;
	let text = chars[0].ch;
	for (let i = 1; i < chars.length; i++) {
		const a = chars[i - 1], b = chars[i];
		const wide = (ch: string) => /[\u3131-\u318e\uac00-\ud7a3]/.test(ch);
		// 한글 사이에서만 판단 (영문·숫자·기호는 모델이 공백을 잘 낸다)
		const pair = SPACE_MIXED ? (wide(a.ch) || wide(b.ch)) && /[\p{L}\p{N}]/u.test(a.ch) && /[\p{L}\p{N}]/u.test(b.ch) : wide(a.ch) && wide(b.ch);
		if (b.ch !== ' ' && a.ch !== ' ' && pair && b.t - a.t >= Math.max(median * SPACE_GAP, median + 2)) text += ' ';
		text += b.ch;
	}
	return { text, score };
}
/**
 * 가운데 간격의 몇 배면 띄어쓰기로 볼지. 한글과 영문·숫자 사이도 판단한다.
 * 시험 이미지(스크린샷 9장·사진 흉내 7장)로 1.15~2.0 을 비교해 고른 값
 */
const SPACE_GAP = 1.3;
const SPACE_MIXED = true;

// ── 줄로 묶기 ──

export type Piece = { text: string; score: number; box: RotRect };

/** 세로로 절반 이상 겹치면 같은 줄. keepIndent 면 왼쪽 여백을 공백으로 (코드·로그) */
export function assemble(pieces: Piece[], keepIndent = false): { text: string; lines: { text: string; pieces: Piece[] }[] } {
	const ps = pieces.filter((p) => p.text.trim()).sort((a, b) => a.box.cy - b.box.cy);
	const rows: Piece[][] = [];
	for (const p of ps) {
		const row = rows.find((r) => {
			const ref = r[0].box;
			const overlap = Math.min(ref.cy + ref.h / 2, p.box.cy + p.box.h / 2) - Math.max(ref.cy - ref.h / 2, p.box.cy - p.box.h / 2);
			return overlap > Math.min(ref.h, p.box.h) * 0.5;
		});
		if (row) row.push(p);
		else rows.push([p]);
	}
	rows.forEach((r) => r.sort((a, b) => a.box.cx - a.box.w / 2 - (b.box.cx - b.box.w / 2)));
	rows.sort((a, b) => a[0].box.cy - b[0].box.cy);
	// 글자 하나의 평균 너비 (들여쓰기·간격 계산용)
	const charW = (() => {
		let w = 0, n = 0;
		for (const p of ps) {
			w += p.box.w;
			n += [...p.text].length;
		}
		return n ? w / n : 10;
	})();
	const left = Math.min(...rows.map((r) => r[0].box.cx - r[0].box.w / 2));
	const lines = rows.map((r) => {
		let text = '';
		if (keepIndent) text += ' '.repeat(Math.max(0, Math.round((r[0].box.cx - r[0].box.w / 2 - left) / charW)));
		r.forEach((p, i) => {
			if (i) {
				const prev = r[i - 1];
				const gap = p.box.cx - p.box.w / 2 - (prev.box.cx + prev.box.w / 2);
				text += keepIndent ? ' '.repeat(Math.max(1, Math.round(gap / charW))) : ' ';
			}
			text += p.text.trim();
		});
		return { text, pieces: r };
	});
	return { text: lines.map((l) => l.text).join('\n'), lines };
}

// ── 평가 ──

/** 문자 오류율: 편집 거리 / 정답 길이 (공백은 하나로) */
export function cer(ref: string, hyp: string): number {
	const norm = (s: string) => [...s.replace(/\s+/g, ' ').trim()];
	const a = norm(ref), b = norm(hyp);
	let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const cur = [i];
		for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		prev = cur;
	}
	return a.length ? prev[b.length] / a.length : b.length ? 1 : 0;
}
