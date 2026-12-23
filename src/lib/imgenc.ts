/**
 * 이미지 파일 만들기 (테스트 이미지 생성 /image-gen, favicon 세트). 브라우저 canvas 인코더를 쓰지 않고 직접 쓴다:
 * 세 브라우저와 node 가 같은 RGBA 에서 바이트 하나 다르지 않은 파일을 만들고, 정확한 파일 크기(패딩)·EXIF·CMYK·16비트·인터레이스 같은
 * canvas 로는 못 만드는 파일도 만든다. tests/fixtures/imagegen 에서 Pillow·ImageMagick·exiftool 로 읽어 맞춘다.
 *  - PNG: RGBA·RGB·회색·1비트 회색, 8·16비트, Adam7 인터레이스, eXIf, 패딩 청크(paDd)
 *  - JPEG: 기준(baseline) 허프만, 품질(IJG 표), 4:4:4·4:2:0, 회색, CMYK(Adobe APP14, 반전 저장), APP1 Exif, COM 패딩
 *  - GIF: 256색 이하면 그대로, 넘으면 6×7×6 팔레트 + 4×4 Bayer 디더링, 투명, 여러 장(애니메이션), 주석 확장 패딩
 *  - BMP: 24비트 (투명은 배경색에 합성), 뒤에 덧붙여 패딩
 *  - WebP: 무손실(VP8L), 같은 색이 이어지면 왼쪽·위 픽셀 참조. 패딩은 알 수 없는 RIFF 청크 (RIFF 는 짝수 크기만)
 *  - ICO: 크기별 PNG
 */
import { adler32, crc32 } from './compress.js';
import { concatBytes } from './utils.js';

export type Rgba = { w: number; h: number; data: Uint8Array };

/** 그림만으로 이미 목표보다 클 때 */
const tooBig = (fmt: string, natural: number, want: number) => new SizeError(`${fmt} 는 그림만으로 ${natural.toLocaleString('en-US')} 바이트라 ${want.toLocaleString('en-US')} 바이트로 만들 수 없습니다 (그림을 줄이거나 JPEG 로)`, natural);

export class SizeError extends Error {
	constructor(
		message: string,
		/** 만들 수 있는 가장 작은 크기 */
		readonly min: number
	) {
		super(message);
	}
}

// ── 바이트 쓰기 ──

class Bytes {
	buf = new Uint8Array(1 << 16);
	n = 0;
	need(k: number) {
		if (this.n + k <= this.buf.length) return;
		let m = this.buf.length * 2;
		while (m < this.n + k) m *= 2;
		const b = new Uint8Array(m);
		b.set(this.buf.subarray(0, this.n));
		this.buf = b;
	}
	u8(v: number) {
		this.need(1);
		this.buf[this.n++] = v & 255;
	}
	u16be(v: number) {
		this.u8(v >> 8);
		this.u8(v);
	}
	u16le(v: number) {
		this.u8(v);
		this.u8(v >> 8);
	}
	u32be(v: number) {
		this.u16be(v >>> 16);
		this.u16be(v & 0xffff);
	}
	u32le(v: number) {
		this.u16le(v & 0xffff);
		this.u16le(v >>> 16);
	}
	bytes(b: ArrayLike<number>) {
		this.need(b.length);
		this.buf.set(b, this.n);
		this.n += b.length;
	}
	ascii(s: string) {
		for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i));
	}
	done() {
		return this.buf.slice(0, this.n);
	}
}

/** LSB 부터 채우는 비트 쓰기 (deflate·VP8L) */
class BitsLsb {
	out = new Bytes();
	acc = 0;
	nb = 0;
	put(v: number, n: number) {
		for (let i = 0; i < n; i++) {
			this.acc |= ((v >>> i) & 1) << this.nb;
			if (++this.nb === 8) {
				this.out.u8(this.acc);
				this.acc = 0;
				this.nb = 0;
			}
		}
	}
	/** 허프만 부호: 윗비트부터 */
	code(c: number, len: number) {
		for (let i = len - 1; i >= 0; i--) this.put((c >>> i) & 1, 1);
	}
	align() {
		if (this.nb) this.put(0, 8 - this.nb);
	}
	done() {
		this.align();
		return this.out.done();
	}
}

// ── deflate (고정 허프만 + LZ77). 결과가 늘 같고, 단색·줄무늬처럼 되풀이가 많은 그림은 잘 줄어든다 ──

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

function fixedLit(b: BitsLsb, s: number) {
	if (s < 144) b.code(0x30 + s, 8);
	else if (s < 256) b.code(0x190 + s - 144, 9);
	else if (s < 280) b.code(s - 256, 7);
	else b.code(0xc0 + s - 280, 8);
}
const findIdx = (base: number[], v: number) => {
	let i = base.length - 1;
	while (base[i] > v) i--;
	return i;
};

export function deflateRaw(src: Uint8Array): Uint8Array {
	const b = new BitsLsb();
	b.put(1, 1); // 마지막 블록
	b.put(1, 2); // 고정 허프만
	const WIN = 32768, HB = 15, HS = 1 << HB;
	const head = new Int32Array(HS).fill(-1);
	const prev = new Int32Array(WIN);
	const n = src.length;
	const hash = (i: number) => (((src[i] << 10) ^ (src[i + 1] << 5) ^ src[i + 2]) & (HS - 1));
	const insert = (i: number) => {
		if (i + 2 >= n) return;
		const h = hash(i);
		prev[i & (WIN - 1)] = head[h];
		head[h] = i;
	};
	let i = 0;
	while (i < n) {
		let best = 0, bestD = 0;
		if (i + 2 < n) {
			let j = head[hash(i)];
			let chain = 48;
			const max = Math.min(258, n - i);
			while (j >= 0 && i - j <= WIN && chain-- > 0) {
				if (src[j + best] === src[i + best]) {
					let l = 0;
					while (l < max && src[j + l] === src[i + l]) l++;
					if (l > best) {
						best = l;
						bestD = i - j;
						if (l === max) break;
					}
				}
				const pj = prev[j & (WIN - 1)];
				if (pj >= j) break;
				j = pj;
			}
		}
		if (best >= 3) {
			const li = findIdx(LEN_BASE, best);
			fixedLit(b, 257 + li);
			b.put(best - LEN_BASE[li], LEN_EXTRA[li]);
			const di = findIdx(DIST_BASE, bestD);
			b.code(di, 5);
			b.put(bestD - DIST_BASE[di], DIST_EXTRA[di]);
			// 긴 일치 안쪽은 앞 몇 자리만 사전에 넣는다 (큰 단색 그림을 빨리)
			const stop = i + best;
			const k = best > 32 ? 4 : best;
			for (let t = 0; t < k; t++) insert(i + t);
			insert(stop - 1);
			i = stop;
		} else {
			fixedLit(b, src[i]);
			insert(i);
			i++;
		}
	}
	fixedLit(b, 256);
	return b.done();
}

export function zlib(src: Uint8Array): Uint8Array {
	const a = adler32(src) >>> 0;
	return concatBytes(new Uint8Array([0x78, 0x01]), deflateRaw(src), new Uint8Array([a >>> 24, (a >>> 16) & 255, (a >>> 8) & 255, a & 255]));
}

// ── 공통 ──

/** 투명을 배경색에 합성 (Pillow alpha_composite 와 같은 반올림) */
export function flatten(img: Rgba, bg: [number, number, number] = [255, 255, 255]): Uint8Array {
	const { w, h, data } = img;
	const out = new Uint8Array(w * h * 3);
	for (let p = 0, q = 0; p < w * h * 4; p += 4, q += 3) {
		const a = data[p + 3];
		for (let c = 0; c < 3; c++) out[q + c] = a === 255 ? data[p + c] : Math.floor((data[p + c] * a + bg[c] * (255 - a) + 127) / 255);
	}
	return out;
}
/** ITU-R 601 밝기 (Pillow convert('L')) */
const luma = (r: number, g: number, b: number) => (r * 19595 + g * 38470 + b * 7471 + 0x8000) >> 16;

// ── EXIF (방향만) ──

/** TIFF(빅 엔디언) IFD0 에 Orientation 하나. JPEG APP1 은 앞에 "Exif\0\0" */
export function exifOrientation(o: number): Uint8Array {
	if (!(o >= 1 && o <= 8)) throw new Error('EXIF 방향은 1~8');
	const b = new Bytes();
	b.ascii('MM');
	b.u16be(42);
	b.u32be(8);
	b.u16be(1); // 항목 1개
	b.u16be(0x0112);
	b.u16be(3); // SHORT
	b.u32be(1);
	b.u16be(o);
	b.u16be(0);
	b.u32be(0); // 다음 IFD 없음
	return b.done();
}

// ── PNG ──

export type PngColor = 'rgba' | 'rgb' | 'gray' | 'gray1';
export type PngOptions = { color?: PngColor; depth16?: boolean; interlace?: boolean; exif?: Uint8Array; text?: Record<string, string>; padTo?: number };

function pngChunk(out: Bytes, type: string, data: Uint8Array) {
	out.u32be(data.length);
	const td = new Uint8Array(4 + data.length);
	for (let i = 0; i < 4; i++) td[i] = type.charCodeAt(i);
	td.set(data, 4);
	out.bytes(td);
	out.u32be(crc32(td) >>> 0);
}

const ADAM7 = [
	[0, 0, 8, 8],
	[4, 0, 8, 8],
	[0, 4, 4, 8],
	[2, 0, 4, 4],
	[0, 2, 2, 4],
	[1, 0, 2, 2],
	[0, 1, 1, 2]
];

function paeth(a: number, b: number, c: number) {
	const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** 한 줄 필터: 0~4 중 절댓값 합이 가장 작은 것 (fast 면 앞 줄이 있을 때 Up, 없으면 None) */
function filterRow(row: Uint8Array, prior: Uint8Array | null, bpp: number, fast: boolean, out: Uint8Array, at: number, cand: Uint8Array[]): void {
	let bestF = 0, bestS = Infinity;
	const types = fast ? [prior ? 2 : 0] : [0, 1, 2, 3, 4];
	for (const f of types) {
		const c = cand[f];
		let s = 0;
		for (let i = 0; i < row.length; i++) {
			const a = i >= bpp ? row[i - bpp] : 0, b = prior ? prior[i] : 0, cc = prior && i >= bpp ? prior[i - bpp] : 0;
			const v = f === 0 ? row[i] : f === 1 ? row[i] - a : f === 2 ? row[i] - b : f === 3 ? row[i] - ((a + b) >> 1) : row[i] - paeth(a, b, cc);
			c[i] = v & 255;
			if (!fast) s += c[i] < 128 ? c[i] : 256 - c[i];
		}
		if (s < bestS) {
			bestS = s;
			bestF = f;
		}
	}
	out[at] = bestF;
	out.set(cand[bestF].subarray(0, row.length), at + 1);
}

/** 줄들(한 통로) → 필터한 바이트 */
function filterRows(h: number, rowLen: number, row: (y: number) => Uint8Array, bpp: number, fast: boolean): Uint8Array {
	const out = new Uint8Array(h * (rowLen + 1));
	const cand = Array.from({ length: 5 }, () => new Uint8Array(rowLen));
	let prior: Uint8Array | null = null;
	for (let y = 0; y < h; y++) {
		const r = row(y);
		filterRow(r, prior, bpp, fast, out, y * (rowLen + 1), cand);
		prior = r;
	}
	return out;
}

export type PngHeader = { w: number; h: number; depth: number; colorType: number; interlace: boolean };

/** 필터까지 끝난 바이트 → PNG 파일 (청크·패딩) */
function pngFile(hd: PngHeader, raw: Uint8Array, o: Pick<PngOptions, 'exif' | 'text' | 'padTo'>): Uint8Array {
	const out = new Bytes();
	out.bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const ihdr = new Bytes();
	ihdr.u32be(hd.w);
	ihdr.u32be(hd.h);
	ihdr.u8(hd.depth);
	ihdr.u8(hd.colorType);
	ihdr.u8(0);
	ihdr.u8(0);
	ihdr.u8(hd.interlace ? 1 : 0);
	pngChunk(out, 'IHDR', ihdr.done());
	if (o.exif) pngChunk(out, 'eXIf', o.exif);
	for (const [k, v] of Object.entries(o.text ?? {})) pngChunk(out, 'tEXt', new TextEncoder().encode(`${k}\0${v}`));
	pngChunk(out, 'IDAT', zlib(raw));
	const end = out.n + 12;
	if (o.padTo !== undefined && o.padTo !== end) {
		const gap = o.padTo - end;
		if (gap < 0) throw tooBig('PNG', end, o.padTo);
		if (gap < 12) throw new SizeError(`PNG 는 ${end} 바이트 그대로이거나 ${end + 12} 바이트 이상만 됩니다 (덧붙이는 청크 머리가 12바이트)`, end);
		pngChunk(out, 'paDd', new Uint8Array(gap - 12));
	}
	pngChunk(out, 'IEND', new Uint8Array(0));
	return out.done();
}

/** 1비트 회색 한 색으로 아주 큰 PNG (압축 폭탄 시험: 파일은 작고 풀면 w×h). RGBA 를 만들지 않는다 */
export function encodePngSolid1(w: number, h: number, white = true, o: Pick<PngOptions, 'padTo'> = {}): Uint8Array {
	const rowLen = Math.ceil(w / 8);
	const row = new Uint8Array(rowLen).fill(white ? 0xff : 0);
	if (white && w % 8) row[rowLen - 1] = (0xff << (8 - (w % 8))) & 0xff;
	const raw = new Uint8Array(h * (rowLen + 1));
	for (let y = 0; y < h; y++) raw.set(row, y * (rowLen + 1) + 1);
	return pngFile({ w, h, depth: 1, colorType: 0, interlace: false }, raw, o);
}

export function encodePng(img: Rgba, o: PngOptions = {}): Uint8Array {
	const { w, h, data } = img;
	if (w < 1 || h < 1 || w > 2 ** 31 - 1 || h > 2 ** 31 - 1) throw new Error('크기가 맞지 않습니다');
	// 정하지 않으면 다 불투명할 때 RGB (파일이 작다)
	let opaque = true;
	if (!o.color) for (let i = 3; i < data.length && opaque; i += 4) opaque = data[i] === 255;
	const color = o.color ?? (opaque ? 'rgb' : 'rgba');
	const d16 = !!o.depth16 && color !== 'gray1';
	const ch = color === 'rgba' ? 4 : color === 'rgb' ? 3 : 1;
	const bpp = color === 'gray1' ? 1 : ch * (d16 ? 2 : 1);
	const sample = (x: number, y: number, out: Uint8Array, at: number) => {
		const p = (y * w + x) * 4;
		const vals = color === 'rgba' ? [data[p], data[p + 1], data[p + 2], data[p + 3]] : color === 'rgb' ? [data[p], data[p + 1], data[p + 2]] : [luma(data[p], data[p + 1], data[p + 2])];
		for (let c = 0; c < vals.length; c++) {
			if (d16) {
				out[at++] = vals[c];
				out[at++] = vals[c];
			} else out[at++] = vals[c];
		}
		return at;
	};
	const rowOf = (xs: number[], y: number) => {
		if (color === 'gray1') {
			const r = new Uint8Array(Math.ceil(xs.length / 8));
			xs.forEach((x, i) => {
				const p = (y * w + x) * 4;
				if (luma(data[p], data[p + 1], data[p + 2]) >= 128) r[i >> 3] |= 0x80 >> (i & 7);
			});
			return r;
		}
		const r = new Uint8Array(xs.length * bpp);
		let at = 0;
		for (const x of xs) at = sample(x, y, r, at);
		return r;
	};
	const range = (from: number, step: number, to: number) => {
		const a: number[] = [];
		for (let v = from; v < to; v += step) a.push(v);
		return a;
	};
	const rowLen = (n: number) => (color === 'gray1' ? Math.ceil(n / 8) : n * bpp);
	const fast = h * rowLen(w) > 16 * 1024 * 1024 || color === 'gray1';
	const passes = o.interlace ? ADAM7 : [[0, 0, 1, 1]];
	const parts: Uint8Array[] = [];
	for (const [x0, y0, dx, dy] of passes) {
		const xs = range(x0, dx, w), ys = range(y0, dy, h);
		if (!xs.length || !ys.length) continue;
		parts.push(filterRows(ys.length, rowLen(xs.length), (i) => rowOf(xs, ys[i]), color === 'gray1' ? 1 : bpp, fast));
	}
	const raw = parts.length === 1 ? parts[0] : concatBytes(...parts);
	return pngFile({ w, h, depth: color === 'gray1' ? 1 : d16 ? 16 : 8, colorType: color === 'rgba' ? 6 : color === 'rgb' ? 2 : 0, interlace: !!o.interlace }, raw, o);
}

// ── BMP (24비트) ──

export function encodeBmp(img: Rgba, o: { bg?: [number, number, number]; padTo?: number } = {}): Uint8Array {
	const { w, h } = img;
	const rgb = flatten(img, o.bg);
	const stride = Math.ceil((w * 3) / 4) * 4;
	const size = 54 + stride * h;
	const total = o.padTo ?? size;
	if (total < size) throw tooBig('BMP', size, total);
	const out = new Bytes();
	out.ascii('BM');
	out.u32le(total);
	out.u32le(0);
	out.u32le(54);
	out.u32le(40);
	out.u32le(w);
	out.u32le(h);
	out.u16le(1);
	out.u16le(24);
	out.u32le(0);
	out.u32le(stride * h);
	out.u32le(2835);
	out.u32le(2835);
	out.u32le(0);
	out.u32le(0);
	const row = new Uint8Array(stride);
	for (let y = h - 1; y >= 0; y--) {
		for (let x = 0; x < w; x++) {
			const p = (y * w + x) * 3;
			row[x * 3] = rgb[p + 2];
			row[x * 3 + 1] = rgb[p + 1];
			row[x * 3 + 2] = rgb[p];
		}
		out.bytes(row);
	}
	if (total > size) out.bytes(new Uint8Array(total - size));
	return out.done();
}

// ── GIF ──

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
export type GifOptions = { delay?: number; loop?: boolean; padTo?: number };

/** 프레임들 → 팔레트 하나 (256색 이하면 그대로, 넘으면 6×7×6). 투명(알파<128)은 마지막 칸 */
function gifPalette(frames: Rgba[]): { pal: number[][]; index: (f: Rgba, x: number, y: number) => number; transparent: number | null } {
	const seen = new Map<number, number>();
	let hasT = false;
	let over = false;
	for (const f of frames)
		for (let p = 0; p < f.data.length && !over; p += 4) {
			if (f.data[p + 3] < 128) {
				hasT = true;
				continue;
			}
			const k = (f.data[p] << 16) | (f.data[p + 1] << 8) | f.data[p + 2];
			if (!seen.has(k)) {
				if (seen.size >= 255) over = true;
				else seen.set(k, seen.size);
			}
		}
	if (!over) {
		const keys = [...seen.keys()];
		const pal = keys.map((k) => [k >> 16, (k >> 8) & 255, k & 255]);
		const t = hasT ? pal.length : null;
		if (hasT) pal.push([0, 0, 0]);
		return {
			pal,
			transparent: t,
			index: (f, x, y) => {
				const p = (y * f.w + x) * 4;
				return f.data[p + 3] < 128 ? t! : seen.get((f.data[p] << 16) | (f.data[p + 1] << 8) | f.data[p + 2])!;
			}
		};
	}
	const pal: number[][] = [];
	for (let r = 0; r < 6; r++) for (let g = 0; g < 7; g++) for (let b = 0; b < 6; b++) pal.push([Math.round((r * 255) / 5), Math.round((g * 255) / 6), Math.round((b * 255) / 5)]);
	const t = hasT ? pal.length : null;
	if (hasT) pal.push([0, 0, 0]);
	const q = (v: number, levels: number, th: number) => Math.min(levels - 1, Math.floor((v * (levels - 1) + th * 255) / 255));
	return {
		pal,
		transparent: t,
		index: (f, x, y) => {
			const p = (y * f.w + x) * 4;
			if (f.data[p + 3] < 128) return t!;
			const th = (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
			return q(f.data[p], 6, th) * 42 + q(f.data[p + 1], 7, th) * 6 + q(f.data[p + 2], 6, th);
		}
	};
}

/** GIF LZW (omggif 와 같은 순서: 처음에 clear, 표가 4096 이 차면 clear, 끝에 eoi) */
function lzw(indices: Uint8Array, minCode: number): Uint8Array {
	const b = new BitsLsb();
	const clear = 1 << minCode, eoi = clear + 1;
	let size = minCode + 1;
	let next = eoi + 1;
	let dict = new Map<number, number>();
	b.put(clear, size);
	let cur = indices[0];
	for (let i = 1; i < indices.length; i++) {
		const k = indices[i];
		const key = cur * 4096 + k;
		const hit = dict.get(key);
		if (hit !== undefined) {
			cur = hit;
			continue;
		}
		b.put(cur, size);
		if (next === 4096) {
			b.put(clear, size);
			dict = new Map();
			size = minCode + 1;
			next = eoi + 1;
		} else {
			if (next >= 1 << size) size++;
			dict.set(key, next++);
		}
		cur = k;
	}
	b.put(cur, size);
	b.put(eoi, size);
	return b.done();
}

/** 주석 확장 하나의 크기: 21 FE + (길이+데이터)… + 00 */
const commentSize = (d: number) => 3 + d + Math.ceil(d / 255);

function writeComment(out: Bytes, d: number) {
	out.u8(0x21);
	out.u8(0xfe);
	for (let left = d; left > 0; ) {
		const n = Math.min(255, left);
		out.u8(n);
		out.bytes(new Uint8Array(n).fill(0x20));
		left -= n;
	}
	out.u8(0);
}

export function encodeGif(frames: Rgba[], o: GifOptions = {}): Uint8Array {
	if (!frames.length) throw new Error('프레임이 없습니다');
	const { w, h } = frames[0];
	const { pal, index, transparent } = gifPalette(frames);
	let bits = 1;
	while (1 << bits < pal.length) bits++;
	const out = new Bytes();
	out.ascii('GIF89a');
	out.u16le(w);
	out.u16le(h);
	out.u8(0x80 | ((bits - 1) << 4) | (bits - 1));
	out.u8(0);
	out.u8(0);
	for (let i = 0; i < 1 << bits; i++) out.bytes(pal[i] ?? [0, 0, 0]);
	if (frames.length > 1 && o.loop !== false) {
		out.bytes([0x21, 0xff, 0x0b]);
		out.ascii('NETSCAPE2.0');
		out.bytes([3, 1, 0, 0, 0]);
	}
	const minCode = Math.max(2, bits);
	for (const f of frames) {
		if (transparent !== null || frames.length > 1) {
			const delay = Math.round((o.delay ?? 500) / 10);
			out.bytes([0x21, 0xf9, 4, (frames.length > 1 ? 2 << 2 : 0) | (transparent !== null ? 1 : 0), delay & 255, delay >> 8, transparent ?? 0, 0]);
		}
		out.u8(0x2c);
		out.u16le(0);
		out.u16le(0);
		out.u16le(w);
		out.u16le(h);
		out.u8(0);
		const idx = new Uint8Array(w * h);
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) idx[y * w + x] = index(f, x, y);
		out.u8(minCode);
		const data = lzw(idx, minCode);
		for (let i = 0; i < data.length; i += 255) {
			const n = Math.min(255, data.length - i);
			out.u8(n);
			out.bytes(data.subarray(i, i + n));
		}
		out.u8(0);
	}
	if (o.padTo !== undefined) {
		const gap = o.padTo - (out.n + 1);
		if (gap !== 0) {
			// 주석 확장은 3바이트(빈 것)·5바이트부터라 +1·+2·+4 는 못 맞춘다
			if (gap < 0) throw tooBig('GIF', out.n + 1, o.padTo);
			if (gap < 3 || gap === 4) throw new SizeError(`GIF 는 ${out.n + 1} 바이트 그대로이거나 +3, +5 바이트 이상만 됩니다 (주석 확장)`, out.n + 1);
			// 주석 확장 하나로 맞지 않는 크기(255 바이트마다 길이 칸이 하나 더)는 빈 주석(3바이트)을 하나 더
			let done = false;
			for (const extra of [0, 3, 6]) {
				const want = gap - extra;
				if (want < 3) continue;
				let d = Math.max(0, Math.floor(((want - 3) * 255) / 256));
				while (commentSize(d) < want) d++;
				if (commentSize(d) === want) {
					writeComment(out, d);
					for (let k = 0; k < extra / 3; k++) writeComment(out, 0);
					done = true;
					break;
				}
			}
			if (!done) throw new SizeError('GIF 크기를 맞추지 못했습니다', out.n + 1);
		}
	}
	out.u8(0x3b);
	return out.done();
}

// ── JPEG (baseline) ──

const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const Q_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const Q_CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, ...Array(32).fill(99)];
// Annex K.3 표준 허프만 표
const DC_L_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_L_VAL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const DC_C_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_C_VAL = DC_L_VAL;
const AC_L_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_L_VAL = [
	0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29,
	0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93,
	0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6,
	0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa
];
const AC_C_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const AC_C_VAL = [
	0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27,
	0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
	0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4,
	0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa
];

function huffTable(bits: number[], vals: number[]): { code: number[]; len: number[] } {
	const code: number[] = [], len: number[] = [];
	let c = 0, k = 0;
	for (let l = 1; l <= 16; l++) {
		for (let i = 0; i < bits[l - 1]; i++) {
			code[vals[k]] = c++;
			len[vals[k]] = l;
			k++;
		}
		c <<= 1;
	}
	return { code, len };
}
const HT = { dcL: huffTable(DC_L_BITS, DC_L_VAL), dcC: huffTable(DC_C_BITS, DC_C_VAL), acL: huffTable(AC_L_BITS, AC_L_VAL), acC: huffTable(AC_C_BITS, AC_C_VAL) };

/** JPEG 엔트로피 부호 쓰기 (윗비트부터, FF 뒤에 00) */
class BitsMsb {
	out = new Bytes();
	acc = 0;
	nb = 0;
	put(v: number, n: number) {
		for (let i = n - 1; i >= 0; i--) {
			this.acc = (this.acc << 1) | ((v >>> i) & 1);
			if (++this.nb === 8) {
				this.out.u8(this.acc);
				if (this.acc === 0xff) this.out.u8(0);
				this.acc = 0;
				this.nb = 0;
			}
		}
	}
	flush() {
		if (this.nb) this.put((1 << (8 - this.nb)) - 1, 8 - this.nb);
	}
}

// cos(kπ/16), k = 0~8 를 숫자로 적어 둔다 (Math.cos 는 엔진마다 끝자리가 다를 수 있어 세 브라우저의 JPEG 가 갈린다)
const COS16 = [1, 0.9807852804032304, 0.9238795325112867, 0.8314696123025452, 0.7071067811865476, 0.5555702330196022, 0.3826834323650898, 0.19509032201612825, 0];
const cos16 = (a: number) => {
	a %= 32;
	return a <= 8 ? COS16[a] : a <= 16 ? -COS16[16 - a] : a <= 24 ? -COS16[a - 16] : COS16[32 - a];
};
const COS = (() => {
	const t = new Float64Array(64);
	for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) t[x * 8 + u] = cos16((2 * x + 1) * u) * (u === 0 ? Math.SQRT1_2 : 1);
	return t;
})();

function fdct(block: Float64Array, out: Float64Array) {
	const tmp = new Float64Array(64);
	for (let y = 0; y < 8; y++)
		for (let u = 0; u < 8; u++) {
			let s = 0;
			for (let x = 0; x < 8; x++) s += block[y * 8 + x] * COS[x * 8 + u];
			tmp[y * 8 + u] = s / 2;
		}
	for (let u = 0; u < 8; u++)
		for (let v = 0; v < 8; v++) {
			let s = 0;
			for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * COS[y * 8 + v];
			out[v * 8 + u] = s / 2;
		}
}

function scaleQ(base: number[], quality: number): number[] {
	const q = Math.min(100, Math.max(1, Math.round(quality)));
	const s = q < 50 ? Math.floor(5000 / q) : 200 - q * 2;
	return base.map((v) => Math.min(255, Math.max(1, Math.floor((v * s + 50) / 100))));
}

export type JpegColor = 'ycc' | 'gray' | 'cmyk';
export type JpegOptions = { quality?: number; color?: JpegColor; subsample?: boolean; exif?: Uint8Array; bg?: [number, number, number]; padTo?: number; comment?: string };

/** RGB → CMYK (단순 변환: K = 255 − max) */
export function rgbToCmyk(r: number, g: number, b: number): [number, number, number, number] {
	const k = 255 - Math.max(r, g, b);
	if (k === 255) return [0, 0, 0, 255];
	const d = 255 - k;
	return [Math.round(((d - r) * 255) / d), Math.round(((d - g) * 255) / d), Math.round(((d - b) * 255) / d), k];
}

function segment(out: Bytes, marker: number, data: ArrayLike<number>) {
	if (data.length + 2 > 0xffff) throw new Error('JPEG 세그먼트가 너무 큽니다');
	out.u16be(marker);
	out.u16be(data.length + 2);
	out.bytes(data);
}

export function encodeJpeg(img: Rgba, o: JpegOptions = {}): Uint8Array {
	const { w, h } = img;
	if (w > 65535 || h > 65535) throw new Error('JPEG 는 한 변이 65535 픽셀까지');
	const color = o.color ?? 'ycc';
	const quality = o.quality ?? 85;
	const sub = color === 'ycc' && o.subsample !== false;
	const rgb = flatten(img, o.bg);
	const nc = color === 'gray' ? 1 : color === 'cmyk' ? 4 : 3;
	// 성분 평면 (CMYK 는 Adobe 관례대로 반전해서 저장)
	const planes = Array.from({ length: nc }, () => new Float64Array(w * h));
	for (let i = 0; i < w * h; i++) {
		const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
		if (color === 'gray') planes[0][i] = luma(r, g, b);
		else if (color === 'cmyk') {
			const c = rgbToCmyk(r, g, b);
			for (let k = 0; k < 4; k++) planes[k][i] = 255 - c[k];
		} else {
			planes[0][i] = 0.299 * r + 0.587 * g + 0.114 * b;
			planes[1][i] = -0.168735892 * r - 0.331264108 * g + 0.5 * b + 128;
			planes[2][i] = 0.5 * r - 0.418687589 * g - 0.081312411 * b + 128;
		}
	}
	const qL = scaleQ(Q_LUMA, quality), qC = scaleQ(Q_CHROMA, quality);
	const usesChroma = color === 'ycc';
	const out = new Bytes();
	out.u16be(0xffd8);
	if (color !== 'cmyk') segment(out, 0xffe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
	if (o.exif) segment(out, 0xffe1, concatBytes(new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0]), o.exif));
	if (color === 'cmyk') segment(out, 0xffee, [0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 0]);
	if (o.comment) segment(out, 0xfffe, new TextEncoder().encode(o.comment));
	const padAt = out.n;
	const dqt = [0, ...ZIGZAG.map((z) => qL[z])];
	if (usesChroma) dqt.push(1, ...ZIGZAG.map((z) => qC[z]));
	segment(out, 0xffdb, dqt);
	const hs = sub ? 2 : 1;
	const sof = [8, h >> 8, h & 255, w >> 8, w & 255, nc];
	for (let c = 0; c < nc; c++) sof.push(c + 1, c === 0 && sub ? (hs << 4) | hs : 0x11, usesChroma && c > 0 ? 1 : 0);
	segment(out, 0xffc0, sof);
	const dht = (cls: number, id: number, bits: number[], vals: number[]) => [(cls << 4) | id, ...bits, ...vals];
	segment(out, 0xffc4, [...dht(0, 0, DC_L_BITS, DC_L_VAL), ...dht(1, 0, AC_L_BITS, AC_L_VAL), ...(usesChroma ? [...dht(0, 1, DC_C_BITS, DC_C_VAL), ...dht(1, 1, AC_C_BITS, AC_C_VAL)] : [])]);
	const sos = [nc];
	for (let c = 0; c < nc; c++) sos.push(c + 1, usesChroma && c > 0 ? 0x11 : 0);
	sos.push(0, 63, 0);
	segment(out, 0xffda, sos);

	const bits = new BitsMsb();
	const pred = new Array(nc).fill(0);
	const blk = new Float64Array(64), coef = new Float64Array(64);
	const at = (p: Float64Array, x: number, y: number) => p[Math.min(h - 1, y) * w + Math.min(w - 1, x)];
	const encodeBlock = (c: number, get: (x: number, y: number) => number) => {
		for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) blk[y * 8 + x] = get(x, y) - 128;
		fdct(blk, coef);
		const chroma = usesChroma && c > 0;
		const q = chroma ? qC : qL;
		const dc = chroma ? HT.dcC : HT.dcL, ac = chroma ? HT.acC : HT.acL;
		const zz = ZIGZAG.map((z) => Math.round(coef[z] / q[z]));
		const cat = (v: number) => {
			let a = Math.abs(v), n = 0;
			while (a) {
				n++;
				a >>= 1;
			}
			return n;
		};
		const valBits = (v: number, n: number) => (v < 0 ? v + (1 << n) - 1 : v);
		const diff = zz[0] - pred[c];
		pred[c] = zz[0];
		const dn = cat(diff);
		bits.put(dc.code[dn], dc.len[dn]);
		if (dn) bits.put(valBits(diff, dn), dn);
		let run = 0;
		for (let k = 1; k < 64; k++) {
			if (zz[k] === 0) {
				run++;
				continue;
			}
			while (run > 15) {
				bits.put(ac.code[0xf0], ac.len[0xf0]);
				run -= 16;
			}
			const n = cat(zz[k]);
			const sym = (run << 4) | n;
			bits.put(ac.code[sym], ac.len[sym]);
			bits.put(valBits(zz[k], n), n);
			run = 0;
		}
		if (run) bits.put(ac.code[0], ac.len[0]);
	};
	const mcu = 8 * hs;
	for (let my = 0; my < h; my += mcu)
		for (let mx = 0; mx < w; mx += mcu) {
			for (let by = 0; by < hs; by++) for (let bx = 0; bx < hs; bx++) encodeBlock(0, (x, y) => at(planes[0], mx + bx * 8 + x, my + by * 8 + y));
			for (let c = 1; c < nc; c++) {
				if (sub)
					encodeBlock(c, (x, y) => {
						const X = mx + x * 2, Y = my + y * 2;
						return (at(planes[c], X, Y) + at(planes[c], X + 1, Y) + at(planes[c], X, Y + 1) + at(planes[c], X + 1, Y + 1)) / 4;
					});
				else encodeBlock(c, (x, y) => at(planes[c], mx + x, my + y));
			}
		}
	bits.flush();
	const scan = bits.out.done();
	const head = out.done();
	const total = head.length + scan.length + 2;
	let pad = new Uint8Array(0);
	if (o.padTo !== undefined && o.padTo !== total) {
		const gap = o.padTo - total;
		if (gap < 0) throw tooBig('JPEG', total, o.padTo);
		if (gap < 4) throw new SizeError(`JPEG 는 ${total} 바이트 그대로이거나 ${total + 4} 바이트 이상만 됩니다 (주석 세그먼트 머리가 4바이트)`, total);
		// COM 세그먼트 하나는 65537 바이트까지. 마지막 조각이 4 바이트보다 작아지지 않게 나눈다
		const pb = new Bytes();
		let left = gap;
		while (left > 0) {
			let n = Math.min(65537, left);
			if (left - n > 0 && left - n < 4) n -= 4;
			pb.u16be(0xfffe);
			pb.u16be(n - 2);
			pb.bytes(new Uint8Array(n - 4).fill(0x20));
			left -= n;
		}
		pad = pb.done();
	}
	return concatBytes(head.subarray(0, padAt), pad, head.subarray(padAt), scan, new Uint8Array([0xff, 0xd9]));
}

// ── WebP 무손실 (VP8L) ──

/** 길이 제한 허프만 (빈도 → 부호 길이). 쓰인 기호가 둘 이상일 때 */
function huffLengths(freq: number[], limit: number): number[] {
	const n = freq.length;
	const used = freq.map((f, i) => [f, i]).filter(([f]) => f > 0);
	const len = new Array(n).fill(0);
	if (used.length === 1) {
		len[used[0][1]] = 1;
		return len;
	}
	// 꾸러미 합치기(package-merge) 로 길이 제한
	type Item = { w: number; syms: number[] };
	const leaves: Item[] = used.map(([f, i]) => ({ w: f, syms: [i] })).sort((a, b) => a.w - b.w || a.syms[0] - b.syms[0]);
	let list: Item[] = leaves.slice();
	for (let l = 1; l < limit; l++) {
		const pk: Item[] = [];
		for (let i = 0; i + 1 < list.length; i += 2) pk.push({ w: list[i].w + list[i + 1].w, syms: list[i].syms.concat(list[i + 1].syms) });
		list = [...leaves, ...pk].sort((a, b) => a.w - b.w || a.syms.length - b.syms.length);
	}
	for (const it of list.slice(0, 2 * leaves.length - 2)) for (const s of it.syms) len[s]++;
	return len;
}
/** deflate 와 같은 정준 부호 (짧은 길이부터, 같은 길이는 기호 순) */
function canonical(len: number[]): number[] {
	const max = Math.max(0, ...len);
	const count = new Array(max + 1).fill(0);
	for (const l of len) if (l) count[l]++;
	const next = new Array(max + 1).fill(0);
	let code = 0;
	for (let l = 1; l <= max; l++) {
		code = (code + (l > 1 ? count[l - 1] : 0)) << 1;
		next[l] = code;
	}
	return len.map((l) => (l ? next[l]++ : 0));
}

const CL_ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

type Prefix = { len: number[]; codes: number[] };
function writePrefixCode(b: BitsLsb, freq: number[]): Prefix {
	const used = freq.map((f, i) => (f > 0 ? i : -1)).filter((i) => i >= 0);
	if (used.length <= 2 && used.every((s) => s < 256)) {
		const syms = (used.length ? used : [0]).slice().sort((a, b) => a - b);
		b.put(1, 1);
		b.put(syms.length - 1, 1);
		const big = syms[0] > 1;
		b.put(big ? 1 : 0, 1);
		b.put(syms[0], big ? 8 : 1);
		if (syms.length === 2) b.put(syms[1], 8);
		const len = new Array(freq.length).fill(0), codes = new Array(freq.length).fill(0);
		if (syms.length === 2) {
			len[syms[0]] = 1;
			len[syms[1]] = 1;
			codes[syms[1]] = 1;
		}
		return { len, codes };
	}
	const f2 = freq.slice();
	if (used.length === 1) f2[used[0] === 0 ? 1 : 0] = 1;
	const len = huffLengths(f2, 15);
	// 길이들을 부호 길이 부호(0~15, 17·18 = 0 이어짐)로
	const syms: [number, number, number][] = [];
	for (let i = 0; i < len.length; ) {
		if (len[i] === 0) {
			let r = 0;
			while (i + r < len.length && len[i + r] === 0 && r < 138) r++;
			if (r >= 11) {
				syms.push([18, r - 11, 7]);
				i += r;
				continue;
			}
			if (r >= 3) {
				syms.push([17, r - 3, 3]);
				i += r;
				continue;
			}
		}
		syms.push([len[i], 0, 0]);
		i++;
	}
	const clFreq = new Array(19).fill(0);
	for (const [s] of syms) clFreq[s]++;
	const clUsed = clFreq.filter((f) => f > 0).length;
	if (clUsed === 1) clFreq[clFreq.findIndex((f) => f === 0)] = 1;
	const clLen = huffLengths(clFreq, 7);
	const clCodes = canonical(clLen);
	let num = 19;
	while (num > 4 && clLen[CL_ORDER[num - 1]] === 0) num--;
	b.put(0, 1);
	b.put(num - 4, 4);
	for (let i = 0; i < num; i++) b.put(clLen[CL_ORDER[i]], 3);
	b.put(0, 1); // max_symbol 없음
	for (const [s, extra, n] of syms) {
		b.code(clCodes[s], clLen[s]);
		if (n) b.put(extra, n);
	}
	return { len, codes: canonical(len) };
}

const prefixOf = (v: number): [number, number, number] => {
	const d = v - 1;
	if (d < 4) return [d, 0, 0];
	let hb = 31 - Math.clz32(d);
	const second = (d >> (hb - 1)) & 1;
	const eb = hb - 1;
	return [2 * hb + second, eb, d & ((1 << eb) - 1)];
};

export function encodeWebp(img: Rgba, o: { padTo?: number } = {}): Uint8Array {
	const { w, h, data } = img;
	if (w > 16384 || h > 16384) throw new Error('WebP 는 한 변이 16384 픽셀까지');
	const px = new Uint32Array(w * h);
	let alpha = false;
	for (let i = 0; i < w * h; i++) {
		const p = i * 4;
		px[i] = ((data[p + 3] << 24) | (data[p] << 16) | (data[p + 1] << 8) | data[p + 2]) >>> 0;
		if (data[p + 3] !== 255) alpha = true;
	}
	// 기호 목록: 픽셀 그대로, 또는 (왼쪽 = 거리 부호 2, 위 = 거리 부호 1) 에서 길이만큼 복사
	type Tok = { lit: number } | { len: number; dcode: number };
	const toks: Tok[] = [];
	for (let i = 0; i < w * h; ) {
		let left = 0, up = 0;
		if (i > 0) while (left < 4096 && i + left < w * h && px[i + left] === px[i + left - 1]) left++;
		if (i >= w) while (up < 4096 && i + up < w * h && px[i + up] === px[i + up - w]) up++;
		const best = Math.max(left, up);
		if (best >= 3) {
			toks.push({ len: best, dcode: up >= left ? 1 : 2 });
			i += best;
		} else toks.push({ lit: px[i++] });
	}
	const fG = new Array(256 + 24).fill(0), fR = new Array(256).fill(0), fB = new Array(256).fill(0), fA = new Array(256).fill(0), fD = new Array(40).fill(0);
	for (const t of toks) {
		if ('lit' in t) {
			fG[(t.lit >>> 8) & 255]++;
			fR[(t.lit >>> 16) & 255]++;
			fB[t.lit & 255]++;
			fA[t.lit >>> 24]++;
		} else {
			fG[256 + prefixOf(t.len)[0]]++;
			fD[prefixOf(t.dcode)[0]]++;
		}
	}
	const b = new BitsLsb();
	b.put(0x2f, 8);
	b.put(w - 1, 14);
	b.put(h - 1, 14);
	b.put(alpha ? 1 : 0, 1);
	b.put(0, 3);
	b.put(0, 1); // 변환 없음
	b.put(0, 1); // 색 캐시 없음
	b.put(0, 1); // 메타 접두 부호 없음
	const G = writePrefixCode(b, fG), R = writePrefixCode(b, fR), B = writePrefixCode(b, fB), A = writePrefixCode(b, fA), D = writePrefixCode(b, fD);
	for (const t of toks) {
		if ('lit' in t) {
			const g = (t.lit >>> 8) & 255, r = (t.lit >>> 16) & 255, bl = t.lit & 255, a = t.lit >>> 24;
			b.code(G.codes[g], G.len[g]);
			b.code(R.codes[r], R.len[r]);
			b.code(B.codes[bl], B.len[bl]);
			b.code(A.codes[a], A.len[a]);
		} else {
			const [lc, le, lx] = prefixOf(t.len);
			b.code(G.codes[256 + lc], G.len[256 + lc]);
			b.put(lx, le);
			const [dc, de, dx] = prefixOf(t.dcode);
			b.code(D.codes[dc], D.len[dc]);
			b.put(dx, de);
		}
	}
	const vp8l = b.done();
	const natural = 20 + vp8l.length + (vp8l.length & 1);
	let pad = -1;
	if (o.padTo !== undefined && o.padTo !== natural) {
		if (o.padTo < natural) throw tooBig('WebP', natural, o.padTo);
		if (o.padTo & 1) throw new SizeError('WebP(RIFF) 파일은 짝수 바이트만 됩니다', natural);
		if (o.padTo < natural + 8) throw new SizeError(`WebP 는 ${natural} 바이트 그대로이거나 ${natural + 8} 바이트 이상만 됩니다`, natural);
		pad = o.padTo - natural - 8;
	}
	const out = new Bytes();
	out.ascii('RIFF');
	out.u32le((pad >= 0 ? o.padTo! : natural) - 8);
	out.ascii('WEBP');
	out.ascii('VP8L');
	out.u32le(vp8l.length);
	out.bytes(vp8l);
	if (vp8l.length & 1) out.u8(0);
	// 알 수 없는 청크는 디코더가 건너뛴다 (단순 형식 VP8L 뒤)
	if (pad >= 0) {
		out.ascii('paDd');
		out.u32le(pad);
		out.bytes(new Uint8Array(pad));
	}
	return out.done();
}

// ── ICO (크기별 PNG) ──

export function encodeIco(images: Rgba[]): Uint8Array {
	const pngs = images.map((im) => {
		if (im.w > 256 || im.h > 256) throw new Error('ICO 안의 그림은 256 픽셀까지');
		return encodePng(im, { color: 'rgba' });
	});
	const out = new Bytes();
	out.u16le(0);
	out.u16le(1);
	out.u16le(images.length);
	let off = 6 + 16 * images.length;
	images.forEach((im, i) => {
		out.u8(im.w === 256 ? 0 : im.w);
		out.u8(im.h === 256 ? 0 : im.h);
		out.u8(0);
		out.u8(0);
		out.u16le(1);
		out.u16le(32);
		out.u32le(pngs[i].length);
		out.u32le(off);
		off += pngs[i].length;
	});
	for (const p of pngs) out.bytes(p);
	return out.done();
}

// ── 형식 알아보기 (첫 바이트) ──

export { sniffImage } from './imgsniff.js';
