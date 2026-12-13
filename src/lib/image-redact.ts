/**
 * 이미지 속 민감정보 찾기: OCR 로 읽은 글자 상자들을 줄로 묶어 글로 만들고, 민감정보 가리기(redact.ts)와 같은 규칙으로 찾은 뒤
 * 찾은 글자 범위를 다시 이미지 좌표의 사각형으로 되돌린다.
 *
 * OCR 상자는 보통 단어나 글줄 하나라서, 상자 안의 일부만 걸리면 글자 폭을 어림해 그 부분만 자른다.
 * 어림이 틀려 덜 가리는 것보다 조금 더 가리는 쪽이 낫기 때문에 앞뒤로 여유를 두고,
 * 상자가 정사각형에 가까워 글자 방향을 알기 어려우면 상자 전체를 가린다.
 */
import { findAll, KINDS, type Kind } from './redact.js';
import { assemble, rectCorners, type RotRect } from './ocr.js';
import type { Rect } from './image-ops.js';

export type TextPiece = { text: string; score: number; box: RotRect };
export type ImageHit = { kind: Kind; label: string; value: string; rects: Rect[] };
export type FindOptions = { kinds: Set<Kind>; custom: string[] };
/** 찾은 곳을 덮는 방식 (편집기의 가리기·모자이크·블러 객체) */
export type CoverStyle = 'redact' | 'mosaic' | 'blur';

const LABEL = new Map(KINDS.map((k) => [k.kind, k.label]));

// 한글·한자·전각 글자는 영문·숫자보다 넓다 (비례 글꼴에서 약 1.6~1.8배, 고정폭 글꼴에서 2배)
const WIDE = /[ᄀ-ᇿ⺀-〿㄰-㆏㐀-鿿가-힣豈-﫿＀-｠￠-￦]/;

export function charWeight(ch: string): number {
	if (ch === ' ') return 0.6;
	return WIDE.test(ch) ? 1.75 : 1;
}

/** text 의 [start, end) 글자가 상자 너비에서 차지하는 비율 [f0, f1] (UTF-16 위치 기준) */
export function spanFraction(text: string, start: number, end: number): [number, number] {
	let total = 0;
	let a = 0;
	let b = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		// 서로게이트 짝의 뒷부분은 앞부분이 이미 셌다
		const w = code >= 0xdc00 && code <= 0xdfff ? 0 : charWeight(text[i]);
		if (i < start) a += w;
		if (i < end) b += w;
		total += w;
	}
	if (!total) return [0, 1];
	return [a / total, b / total];
}

/** 기울어진 상자의 [f0, f1] 부분을 감싸는 똑바른 사각형. 글자 방향으로 글자 높이의 padX 배, 위아래로 padY 배 여유 */
export function sliceBox(b: RotRect, f0: number, f1: number, padX = 0.3, padY = 0.12): Rect {
	let lo = f0;
	let hi = f1;
	// 상자가 정사각형에 가까우면 글자 방향을 믿을 수 없다 → 전체
	if (b.w < b.h * 1.5) {
		lo = 0;
		hi = 1;
	}
	const full = lo <= 0 && hi >= 1;
	const px = full ? b.h * 0.1 : b.h * padX;
	const u0 = Math.max(-b.w / 2 - b.h * 0.1, -b.w / 2 + lo * b.w - px);
	const u1 = Math.min(b.w / 2 + b.h * 0.1, -b.w / 2 + hi * b.w + px);
	const sub: RotRect = { cx: 0, cy: 0, w: u1 - u0, h: b.h * (1 + padY * 2), angle: b.angle };
	const c = Math.cos(b.angle);
	const s = Math.sin(b.angle);
	const mu = (u0 + u1) / 2;
	sub.cx = b.cx + mu * c;
	sub.cy = b.cy + mu * s;
	const pts = rectCorners(sub);
	const xs = pts.map((p) => p.x);
	const ys = pts.map((p) => p.y);
	const x = Math.min(...xs);
	const y = Math.min(...ys);
	return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function union(a: Rect, b: Rect): Rect {
	const x = Math.min(a.x, b.x);
	const y = Math.min(a.y, b.y);
	return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

function clip(r: Rect, W: number, H: number): Rect | null {
	const x0 = Math.max(0, Math.floor(r.x));
	const y0 = Math.max(0, Math.floor(r.y));
	const x1 = Math.min(W, Math.ceil(r.x + r.w));
	const y1 = Math.min(H, Math.ceil(r.y + r.h));
	return x1 - x0 >= 1 && y1 - y0 >= 1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/**
 * OCR 이 헷갈려 읽는 글자를 규칙이 아는 글자로: 하이픈을 en dash(–)·마이너스(−) 등으로 읽는 일이 잦다 (010–1234–5678).
 * 한 글자를 한 글자로만 바꿔서 글 속 위치가 그대로다.
 */
export function normalizeOcr(t: string): string {
	return t.replace(/[\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g, '-');
}

/** 상자들을 줄로 묶어 하나의 글로 (상자 사이는 공백, 줄 사이는 줄바꿈). 상자마다 글 속 위치를 함께 */
export function layout(pieces: TextPiece[]): { text: string; spans: { piece: TextPiece; line: number; start: number; end: number }[] } {
	const { lines } = assemble(pieces);
	const spans: { piece: TextPiece; line: number; start: number; end: number }[] = [];
	let text = '';
	lines.forEach((l, li) => {
		if (li) text += '\n';
		l.pieces.forEach((p, pi) => {
			if (pi) text += ' ';
			const t = normalizeOcr(p.text.trim());
			spans.push({ piece: p as TextPiece, line: li, start: text.length, end: text.length + t.length });
			text += t;
		});
	});
	return { text, spans };
}

/** a 가 b 넓이의 ratio 이상을 덮는가 (크기를 바꾼 뒤 다시 찾으면 좌표가 1~2px 어긋나므로 완전히 포함할 필요는 없다) */
export function mostlyCovers(a: Rect, b: Rect, ratio = 0.9): boolean {
	const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
	const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
	return w > 0 && h > 0 && w * h >= ratio * b.w * b.h;
}

/** OCR 상자들에서 민감정보를 찾아, 찾은 것마다 가릴 사각형(줄마다 하나)을 돌려준다 */
export function findInImage(pieces: TextPiece[], o: FindOptions, W: number, H: number): ImageHit[] {
	const { text, spans } = layout(pieces);
	const out: ImageHit[] = [];
	for (const h of findAll(text, { kinds: o.kinds, custom: o.custom, keepDomains: [] })) {
		const perLine = new Map<number, Rect>();
		for (const sp of spans) {
			if (sp.end <= h.start || sp.start >= h.end) continue;
			const t = sp.piece.text.trim();
			const [f0, f1] = spanFraction(t, Math.max(h.start, sp.start) - sp.start, Math.min(h.end, sp.end) - sp.start);
			const r = sliceBox(sp.piece.box, f0, f1);
			const prev = perLine.get(sp.line);
			perLine.set(sp.line, prev ? union(prev, r) : r);
		}
		const rects = [...perLine.values()].map((r) => clip(r, W, H)).filter((r): r is Rect => !!r);
		if (rects.length) out.push({ kind: h.kind, label: LABEL.get(h.kind) ?? h.kind, value: h.value, rects });
	}
	return out;
}
