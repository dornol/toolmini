// gzip·zlib·raw deflate 풀기·만들기 (브라우저·node 의 CompressionStream). 헤더(파일 이름·시각·OS·압축 수준) 읽기, 여러 멤버 gzip.
// Python gzip·zlib 과 GNU gzip 이 만든 것을 풀고, 우리가 만든 것을 그쪽이 푸는지 맞춘다 (tests/fixtures/compress)
import { decodeBase64 } from './base64';
import { concatBytes } from './utils.js';

export type Format = 'gzip' | 'zlib' | 'raw';
export type GzipHeader = { name?: string; comment?: string; mtime?: Date; os: string; level: string; text: boolean; extra: boolean; hcrc: boolean };
export type Inflated = { format: Format; bytes: Uint8Array; header?: GzipHeader; zlibLevel?: string; members: number; notes: string[] };

const OS: Record<number, string> = { 0: 'FAT (MS-DOS·Windows)', 1: 'Amiga', 3: 'Unix', 7: 'Macintosh', 10: 'TOPS-20', 11: 'NTFS (Windows)', 13: 'Acorn', 255: '모름' };

/** 앞 바이트로 형식 짐작: gzip 1F 8B, zlib CMF·FLG (78 01·5E·9C·DA, (CMF*256+FLG) % 31 == 0) */
export function sniff(b: Uint8Array): Format | null {
	if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) return 'gzip';
	if (b.length >= 2 && (b[0] & 0x0f) === 8 && b[0] >> 4 <= 7 && ((b[0] << 8) | b[1]) % 31 === 0) return 'zlib';
	return null;
}

export function gzipHeader(b: Uint8Array): { header: GzipHeader; size: number } {
	if (b.length < 10 || b[0] !== 0x1f || b[1] !== 0x8b) throw new Error('gzip 머리(1F 8B)가 아닙니다');
	if (b[2] !== 8) throw new Error(`gzip 압축 방식 ${b[2]} 은 deflate(8)가 아닙니다`);
	const flg = b[3];
	const mt = b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24);
	const xfl = b[8];
	let p = 10;
	const h: GzipHeader = { os: OS[b[9]] ?? `${b[9]}`, level: xfl === 2 ? '가장 작게 (-9)' : xfl === 4 ? '가장 빠르게 (-1)' : '보통', text: !!(flg & 1), extra: !!(flg & 4), hcrc: !!(flg & 2) };
	if (mt) h.mtime = new Date((mt >>> 0) * 1000);
	if (flg & 4) {
		if (p + 2 > b.length) throw new Error('gzip 머리가 잘렸습니다 (FEXTRA)');
		p += 2 + (b[p] | (b[p + 1] << 8));
	}
	const cstr = () => {
		const e = b.indexOf(0, p);
		if (e < 0) throw new Error('gzip 머리가 잘렸습니다 (이름·설명)');
		// 이름·설명은 ISO-8859-1 로 정해져 있지만 UTF-8 로 쓰는 프로그램이 많다
		const raw = b.subarray(p, e);
		p = e + 1;
		try {
			return new TextDecoder('utf-8', { fatal: true }).decode(raw);
		} catch {
			return new TextDecoder('latin1').decode(raw);
		}
	};
	if (flg & 8) h.name = cstr();
	if (flg & 16) h.comment = cstr();
	if (flg & 2) p += 2;
	if (p > b.length) throw new Error('gzip 머리가 잘렸습니다');
	return { header: h, size: p };
}

async function pipe(data: Uint8Array, stream: CompressionStream): Promise<Uint8Array> {
	const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
	return new Uint8Array(await out.arrayBuffer());
}

const ZLEVEL = ['가장 빠르게', '빠르게', '보통 (기본값)', '가장 작게'];

/** 풀기. format 을 주지 않으면 앞 바이트로 짐작하고, 모르면 raw deflate 로 해 본다.
 *  풀기는 직접 짠 inflate (RFC 1951) 로 한다: 쓴 바이트 수를 알아야 여러 멤버 gzip·뒤에 붙은 바이트를 브라우저와 상관없이 같게 다룬다 */
export function inflate(data: Uint8Array, format?: Format): Inflated {
	const f = format ?? sniff(data) ?? 'raw';
	const notes: string[] = [];
	const tail = (rest: Uint8Array) => {
		if (!rest.length) return;
		if (rest.every((x) => x === 0)) notes.push(`끝의 0 바이트 ${rest.length}개는 버렸습니다`);
		else notes.push(`압축 데이터 뒤의 다른 바이트 ${rest.length}개는 버렸습니다`);
	};
	if (f === 'raw') {
		const r = inflateRaw(data, 0);
		tail(data.subarray(r.end));
		return { format: f, bytes: r.out, members: 1, notes };
	}
	if (f === 'zlib') {
		if (data.length < 2 || ((data[0] << 8) | data[1]) % 31 !== 0 || (data[0] & 0x0f) !== 8) throw new Error('zlib 머리가 아닙니다');
		if (data[1] & 0x20) throw new Error('미리 정한 사전(FDICT)을 쓴 zlib 은 풀 수 없습니다');
		const r = inflateRaw(data, 2);
		if (r.end + 4 > data.length) throw new Error('zlib 꼬리(Adler-32 4바이트)가 잘렸습니다');
		const want = ((data[r.end] << 24) | (data[r.end + 1] << 16) | (data[r.end + 2] << 8) | data[r.end + 3]) >>> 0;
		if (adler32(r.out) !== want) throw new Error('Adler-32 가 맞지 않습니다 (데이터가 망가졌습니다)');
		tail(data.subarray(r.end + 4));
		return { format: f, bytes: r.out, zlibLevel: ZLEVEL[data[1] >> 6], members: 1, notes };
	}
	const { header } = gzipHeader(data);
	const parts: Uint8Array[] = [];
	let p = 0;
	let members = 0;
	while (p < data.length) {
		const rest = data.subarray(p);
		if (rest.length < 2 || rest[0] !== 0x1f || rest[1] !== 0x8b) {
			tail(rest);
			break;
		}
		const hs = gzipHeader(rest).size;
		const r = inflateRaw(rest, hs);
		const end = r.end;
		if (end + 8 > rest.length) throw new Error('gzip 꼬리(CRC32·길이 8바이트)가 잘렸습니다');
		const crc = (rest[end] | (rest[end + 1] << 8) | (rest[end + 2] << 16) | (rest[end + 3] << 24)) >>> 0;
		const size = (rest[end + 4] | (rest[end + 5] << 8) | (rest[end + 6] << 16) | (rest[end + 7] << 24)) >>> 0;
		if (crc32(r.out) !== crc) throw new Error('CRC32 가 맞지 않습니다 (파일이 망가졌습니다)');
		if (size !== r.out.length % 2 ** 32) throw new Error('gzip 꼬리의 원래 길이가 풀린 길이와 다릅니다');
		parts.push(r.out);
		members++;
		p += end + 8;
	}
	if (members > 1) notes.push(`gzip 멤버 ${members}개를 이어 붙인 파일입니다 (cat a.gz b.gz 꼴). 모두 풀어 이었습니다`);
	return { format: f, bytes: concat(parts), header, members, notes };
}

// ── inflate (RFC 1951) ──
const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
type Huff = { count: Uint16Array; symbol: Uint16Array };
function huff(lengths: ArrayLike<number>, n: number): Huff {
	const count = new Uint16Array(16);
	for (let i = 0; i < n; i++) count[lengths[i]]++;
	count[0] = 0;
	const offs = new Uint16Array(16);
	for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
	const symbol = new Uint16Array(n);
	for (let i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
	return { count, symbol };
}
let FIXED: [Huff, Huff] | null = null;

/** at 부터 raw deflate 를 풀어 결과와 끝난 바이트 위치(다음 바이트) */
export function inflateRaw(src: Uint8Array, at: number): { out: Uint8Array; end: number } {
	let pos = at;
	let bitbuf = 0;
	let bitcnt = 0;
	let out = new Uint8Array(Math.max(1024, src.length * 4));
	let n = 0;
	const need = (k: number) => {
		while (n + k > out.length) {
			const o = new Uint8Array(out.length * 2);
			o.set(out.subarray(0, n));
			out = o;
		}
	};
	const bits = (k: number) => {
		let v = bitbuf;
		while (bitcnt < k) {
			if (pos >= src.length) throw new Error('압축된 데이터가 잘렸습니다');
			v |= src[pos++] << bitcnt;
			bitcnt += 8;
		}
		bitbuf = v >>> k;
		bitcnt -= k;
		return v & ((1 << k) - 1);
	};
	const decode = (h: Huff) => {
		let code = 0;
		let first = 0;
		let index = 0;
		for (let len = 1; len < 16; len++) {
			code |= bits(1);
			const c = h.count[len];
			if (code - c < first) return h.symbol[index + (code - first)];
			index += c;
			first += c;
			first <<= 1;
			code <<= 1;
		}
		throw new Error('망가진 허프만 부호');
	};
	const codes = (lit: Huff, dist: Huff) => {
		for (;;) {
			let sym = decode(lit);
			if (sym < 256) {
				need(1);
				out[n++] = sym;
			} else if (sym === 256) return;
			else {
				sym -= 257;
				if (sym >= 29) throw new Error('망가진 길이 부호');
				const len = LBASE[sym] + bits(LEXT[sym]);
				const ds = decode(dist);
				if (ds >= 30) throw new Error('망가진 거리 부호');
				const d = DBASE[ds] + bits(DEXT[ds]);
				if (d > n) throw new Error('거리가 데이터 앞을 넘어갑니다 (망가진 데이터)');
				need(len);
				for (let i = 0; i < len; i++, n++) out[n] = out[n - d];
			}
		}
	};
	let last = 0;
	do {
		last = bits(1);
		const type = bits(2);
		if (type === 0) {
			bitbuf = 0;
			bitcnt = 0;
			if (pos + 4 > src.length) throw new Error('압축된 데이터가 잘렸습니다');
			const len = src[pos] | (src[pos + 1] << 8);
			const nlen = src[pos + 2] | (src[pos + 3] << 8);
			if (len !== (~nlen & 0xffff)) throw new Error('저장 블록의 길이가 맞지 않습니다');
			pos += 4;
			if (pos + len > src.length) throw new Error('압축된 데이터가 잘렸습니다');
			need(len);
			out.set(src.subarray(pos, pos + len), n);
			n += len;
			pos += len;
		} else if (type === 1) {
			if (!FIXED) {
				const l = new Uint8Array(288);
				l.fill(8, 0, 144);
				l.fill(9, 144, 256);
				l.fill(7, 256, 280);
				l.fill(8, 280, 288);
				FIXED = [huff(l, 288), huff(new Uint8Array(30).fill(5), 30)];
			}
			codes(FIXED[0], FIXED[1]);
		} else if (type === 2) {
			const nlen = bits(5) + 257;
			const ndist = bits(5) + 1;
			const ncode = bits(4) + 4;
			if (nlen > 286 || ndist > 30) throw new Error('망가진 동적 블록 머리');
			const cl = new Uint8Array(19);
			for (let i = 0; i < ncode; i++) cl[CLORDER[i]] = bits(3);
			const clh = huff(cl, 19);
			const lengths = new Uint8Array(nlen + ndist);
			for (let i = 0; i < nlen + ndist; ) {
				const sym = decode(clh);
				if (sym < 16) lengths[i++] = sym;
				else {
					let len = 0;
					let rep = 0;
					if (sym === 16) {
						if (!i) throw new Error('망가진 동적 블록 (앞 길이 없이 되풀이)');
						len = lengths[i - 1];
						rep = 3 + bits(2);
					} else if (sym === 17) rep = 3 + bits(3);
					else rep = 11 + bits(7);
					if (i + rep > nlen + ndist) throw new Error('망가진 동적 블록 (길이가 넘침)');
					lengths.fill(len, i, i + rep);
					i += rep;
				}
			}
			if (!lengths[256]) throw new Error('망가진 동적 블록 (끝 부호 없음)');
			codes(huff(lengths, nlen), huff(lengths.subarray(nlen), ndist));
		} else throw new Error('잘못된 블록 형식 (3)');
	} while (!last);
	return { out: out.slice(0, n), end: pos };
}

export function adler32(b: Uint8Array): number {
	let a = 1;
	let c = 0;
	for (let i = 0; i < b.length; ) {
		const end = Math.min(i + 3800, b.length);
		for (; i < end; i++) {
			a += b[i];
			c += a;
		}
		a %= 65521;
		c %= 65521;
	}
	return ((c << 16) | a) >>> 0;
}

export const concat = (parts: Uint8Array[]): Uint8Array => concatBytes(...parts);

let CRC: Uint32Array | null = null;
export function crc32(b: Uint8Array): number {
	if (!CRC) {
		CRC = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			CRC[n] = c >>> 0;
		}
	}
	let c = 0xffffffff;
	for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/** 압축. gzip 은 CompressionStream 이 만든 머리(시각 0, OS 모름)를 그대로 쓴다 */
export async function deflate(data: Uint8Array, format: Format): Promise<Uint8Array> {
	return pipe(data, new CompressionStream(format === 'gzip' ? 'gzip' : format === 'zlib' ? 'deflate' : 'deflate-raw'));
}

/** 붙여 넣은 글 → 바이트: 16진수(1F 8B·78 로 시작하거나 16진수 글자만), 아니면 Base64(URL-safe·data: URL 포함, base64.ts) */
export function readInput(s: string): { bytes: Uint8Array; as: 'base64' | 'hex' } {
	const t = s.trim();
	const hex = t.replace(/^0x/i, '').replace(/[\s:]/g, '');
	if (/^([0-9a-fA-F]{2})+$/.test(hex) && (/^1f8b/i.test(hex) || /^78/i.test(hex) || /[\s:]/.test(t))) return { bytes: Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16)), as: 'hex' };
	try {
		return { bytes: decodeBase64(t).bytes, as: 'base64' };
	} catch (e) {
		throw new Error(`Base64 나 16진수가 아닙니다 (${(e as Error).message})`);
	}
}

/** 압축률 글 */
export function ratio(from: number, to: number): string {
	if (!from) return '';
	return `${Math.round((to / from) * 1000) / 10}%`;
}
