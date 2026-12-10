/**
 * 옛 키스토어를 읽고 쓰기 위한 블록 암호: DES·3DES(DES-EDE3)·RC2 (RFC 2268), CBC + PKCS#5 패딩.
 * WebCrypto·@noble/ciphers 에 없어서 직접 구현한다. 새 데이터를 지키는 데 쓰지 말 것 (호환용).
 */

// ── DES (FIPS 46-3) ──

const PC1 = [57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36, 63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4];
const PC2 = [14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2, 41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32];
const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const IP = [58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4, 62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8, 57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3, 61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7];
const FP = [40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31, 38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29, 36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27, 34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25];
const E = [32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9, 8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17, 16, 17, 18, 19, 20, 21, 20, 21, 22, 23, 24, 25, 24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1];
const P = [16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10, 2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25];
const S = [
	[14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8, 4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13],
	[15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5, 0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9],
	[10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1, 13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12],
	[7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9, 10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14],
	[2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6, 4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3],
	[12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8, 9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13],
	[4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6, 1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12],
	[13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2, 7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11]
];

/** 비트 배열 (0/1) 로 다룬다: 느리지만 키스토어 몇 KB 정도면 충분하다 */
const toBits = (b: Uint8Array) => {
	const out = new Uint8Array(b.length * 8);
	for (let i = 0; i < out.length; i++) out[i] = (b[i >> 3] >> (7 - (i & 7))) & 1;
	return out;
};
const fromBits = (bits: Uint8Array) => {
	const out = new Uint8Array(bits.length / 8);
	for (let i = 0; i < bits.length; i++) out[i >> 3] |= bits[i] << (7 - (i & 7));
	return out;
};
const permute = (bits: Uint8Array, table: number[]) => Uint8Array.from(table, (p) => bits[p - 1]);

function desSubkeys(key: Uint8Array): Uint8Array[] {
	const k = permute(toBits(key), PC1);
	let c = k.slice(0, 28), d = k.slice(28);
	const out: Uint8Array[] = [];
	for (const s of SHIFTS) {
		c = Uint8Array.from([...c.slice(s), ...c.slice(0, s)]);
		d = Uint8Array.from([...d.slice(s), ...d.slice(0, s)]);
		out.push(permute(Uint8Array.from([...c, ...d]), PC2));
	}
	return out;
}

function desBlock(block: Uint8Array, keys: Uint8Array[]): Uint8Array {
	const bits = permute(toBits(block), IP);
	let l = bits.slice(0, 32), r = bits.slice(32);
	for (const k of keys) {
		const x = permute(r, E).map((b, i) => b ^ k[i]);
		const f = new Uint8Array(32);
		for (let s = 0; s < 8; s++) {
			const o = s * 6;
			const row = (x[o] << 1) | x[o + 5];
			const col = (x[o + 1] << 3) | (x[o + 2] << 2) | (x[o + 3] << 1) | x[o + 4];
			const v = S[s][row * 16 + col];
			for (let j = 0; j < 4; j++) f[s * 4 + j] = (v >> (3 - j)) & 1;
		}
		const pf = permute(f, P);
		const nr = l.map((b, i) => b ^ pf[i]);
		l = r;
		r = nr;
	}
	return fromBits(permute(Uint8Array.from([...r, ...l]), FP));
}

type Block = { size: number; enc: (b: Uint8Array) => Uint8Array; dec: (b: Uint8Array) => Uint8Array };

function tripleDes(key: Uint8Array): Block {
	if (key.length !== 24 && key.length !== 16 && key.length !== 8) throw new Error('3DES 키 길이가 잘못되었습니다');
	const k1 = key.subarray(0, 8), k2 = key.length >= 16 ? key.subarray(8, 16) : k1, k3 = key.length === 24 ? key.subarray(16, 24) : k1;
	const [e1, e2, e3] = [k1, k2, k3].map(desSubkeys);
	const [d1, d2, d3] = [e1, e2, e3].map((k) => [...k].reverse());
	return {
		size: 8,
		enc: (b) => desBlock(desBlock(desBlock(b, e1), d2), e3),
		dec: (b) => desBlock(desBlock(desBlock(b, d3), e2), d1)
	};
}

// ── RC2 (RFC 2268) ──

const PITABLE = [
	0xd9, 0x78, 0xf9, 0xc4, 0x19, 0xdd, 0xb5, 0xed, 0x28, 0xe9, 0xfd, 0x79, 0x4a, 0xa0, 0xd8, 0x9d, 0xc6, 0x7e, 0x37, 0x83, 0x2b, 0x76, 0x53, 0x8e, 0x62, 0x4c, 0x64, 0x88, 0x44, 0x8b, 0xfb, 0xa2, 0x17, 0x9a, 0x59, 0xf5, 0x87, 0xb3, 0x4f, 0x13, 0x61, 0x45, 0x6d, 0x8d, 0x09, 0x81, 0x7d, 0x32, 0xbd, 0x8f, 0x40, 0xeb, 0x86, 0xb7, 0x7b, 0x0b, 0xf0, 0x95, 0x21, 0x22, 0x5c, 0x6b, 0x4e, 0x82, 0x54, 0xd6, 0x65, 0x93, 0xce, 0x60, 0xb2, 0x1c, 0x73, 0x56, 0xc0, 0x14, 0xa7, 0x8c, 0xf1, 0xdc, 0x12, 0x75, 0xca, 0x1f, 0x3b, 0xbe, 0xe4, 0xd1, 0x42, 0x3d, 0xd4, 0x30, 0xa3, 0x3c, 0xb6, 0x26, 0x6f, 0xbf, 0x0e, 0xda, 0x46, 0x69, 0x07, 0x57, 0x27, 0xf2, 0x1d, 0x9b, 0xbc, 0x94, 0x43, 0x03, 0xf8, 0x11, 0xc7, 0xf6, 0x90, 0xef, 0x3e, 0xe7, 0x06, 0xc3, 0xd5, 0x2f, 0xc8, 0x66, 0x1e, 0xd7, 0x08, 0xe8, 0xea, 0xde, 0x80, 0x52, 0xee, 0xf7, 0x84, 0xaa, 0x72, 0xac, 0x35, 0x4d, 0x6a, 0x2a, 0x96, 0x1a, 0xd2, 0x71, 0x5a, 0x15, 0x49, 0x74, 0x4b, 0x9f, 0xd0, 0x5e, 0x04, 0x18, 0xa4, 0xec, 0xc2, 0xe0, 0x41, 0x6e, 0x0f, 0x51, 0xcb, 0xcc, 0x24, 0x91, 0xaf, 0x50, 0xa1, 0xf4, 0x70, 0x39, 0x99, 0x7c, 0x3a, 0x85, 0x23, 0xb8, 0xb4, 0x7a, 0xfc, 0x02, 0x36, 0x5b, 0x25, 0x55, 0x97, 0x31, 0x2d, 0x5d, 0xfa, 0x98, 0xe3, 0x8a, 0x92, 0xae, 0x05, 0xdf, 0x29, 0x10, 0x67, 0x6c, 0xba, 0xc9, 0xd3, 0x00, 0xe6, 0xcf, 0xe1, 0x9e, 0xa8, 0x2c, 0x63, 0x16, 0x01, 0x3f, 0x58, 0xe2, 0x89, 0xa9, 0x0d, 0x38, 0x34, 0x1b, 0xab, 0x33, 0xff, 0xb0, 0xbb, 0x48, 0x0c, 0x5f, 0xb9, 0xb1, 0xcd, 0x2e, 0xc5, 0xf3, 0xdb, 0x47, 0xe5, 0xa5, 0x9c, 0x77, 0x0a, 0xa6, 0x20, 0x68, 0xfe, 0x7f, 0xc1, 0xad
];

function rc2(key: Uint8Array, effectiveBits: number): Block {
	const L = new Uint8Array(128);
	L.set(key);
	const T = key.length;
	for (let i = T; i < 128; i++) L[i] = PITABLE[(L[i - 1] + L[i - T]) & 0xff];
	const T8 = (effectiveBits + 7) >> 3;
	const TM = 0xff % 2 ** (8 + effectiveBits - 8 * T8);
	L[128 - T8] = PITABLE[L[128 - T8] & TM];
	for (let i = 127 - T8; i >= 0; i--) L[i] = PITABLE[L[i + 1] ^ L[i + T8]];
	const K = Uint16Array.from({ length: 64 }, (_, i) => L[2 * i] | (L[2 * i + 1] << 8));
	const rol = (x: number, s: number) => ((x << s) | (x >> (16 - s))) & 0xffff;
	const ror = (x: number, s: number) => ((x >> s) | (x << (16 - s))) & 0xffff;
	const words = (b: Uint8Array) => [0, 1, 2, 3].map((i) => b[2 * i] | (b[2 * i + 1] << 8));
	const bytes = (R: number[]) => Uint8Array.from(R.flatMap((w) => [w & 0xff, w >> 8]));
	const S = [1, 2, 3, 5];
	return {
		size: 8,
		enc: (b) => {
			const R = words(b);
			let j = 0;
			const mix = () => {
				for (let i = 0; i < 4; i++) {
					R[i] = (R[i] + K[j++] + (R[(i + 3) & 3] & R[(i + 2) & 3]) + (~R[(i + 3) & 3] & R[(i + 1) & 3])) & 0xffff;
					R[i] = rol(R[i], S[i]);
				}
			};
			const mash = () => {
				for (let i = 0; i < 4; i++) R[i] = (R[i] + K[R[(i + 3) & 3] & 63]) & 0xffff;
			};
			for (let r = 0; r < 16; r++) {
				mix();
				if (r === 4 || r === 10) mash();
			}
			return bytes(R);
		},
		dec: (b) => {
			const R = words(b);
			let j = 63;
			const rmix = () => {
				for (let i = 3; i >= 0; i--) {
					R[i] = ror(R[i], S[i]);
					R[i] = (R[i] - K[j--] - (R[(i + 3) & 3] & R[(i + 2) & 3]) - (~R[(i + 3) & 3] & R[(i + 1) & 3])) & 0xffff;
				}
			};
			const rmash = () => {
				for (let i = 3; i >= 0; i--) R[i] = (R[i] - K[R[(i + 3) & 3] & 63]) & 0xffff;
			};
			for (let r = 15; r >= 0; r--) {
				rmix();
				if (r === 5 || r === 11) rmash();
			}
			return bytes(R);
		}
	};
}

// ── CBC ──

function cbcEncrypt(c: Block, iv: Uint8Array, data: Uint8Array): Uint8Array {
	const pad = c.size - (data.length % c.size);
	const p = new Uint8Array(data.length + pad);
	p.set(data);
	p.fill(pad, data.length);
	const out = new Uint8Array(p.length);
	let prev = iv;
	for (let i = 0; i < p.length; i += c.size) {
		const x = p.subarray(i, i + c.size).map((v, k) => v ^ prev[k]);
		prev = c.enc(x);
		out.set(prev, i);
	}
	return out;
}

export class BadDecrypt extends Error {}

function cbcDecrypt(c: Block, iv: Uint8Array, data: Uint8Array): Uint8Array {
	if (!data.length || data.length % c.size) throw new BadDecrypt('암호문 길이가 블록 크기의 배수가 아닙니다');
	const out = new Uint8Array(data.length);
	let prev = iv;
	for (let i = 0; i < data.length; i += c.size) {
		const blk = data.subarray(i, i + c.size);
		out.set(c.dec(blk).map((v, k) => v ^ prev[k]), i);
		prev = blk;
	}
	const pad = out[out.length - 1];
	if (pad < 1 || pad > c.size || out.subarray(out.length - pad).some((v) => v !== pad)) throw new BadDecrypt('패딩이 맞지 않습니다 (비밀번호가 틀렸을 가능성)');
	return out.subarray(0, out.length - pad);
}

export const des3CbcEncrypt = (key: Uint8Array, iv: Uint8Array, data: Uint8Array) => cbcEncrypt(tripleDes(key), iv, data);
export const des3CbcDecrypt = (key: Uint8Array, iv: Uint8Array, data: Uint8Array) => cbcDecrypt(tripleDes(key), iv, data);
export const rc2CbcEncrypt = (key: Uint8Array, bits: number, iv: Uint8Array, data: Uint8Array) => cbcEncrypt(rc2(key, bits), iv, data);
export const rc2CbcDecrypt = (key: Uint8Array, bits: number, iv: Uint8Array, data: Uint8Array) => cbcDecrypt(rc2(key, bits), iv, data);
/** 테스트용: 한 블록 */
export const desEcbBlock = (key: Uint8Array, block: Uint8Array) => desBlock(block, desSubkeys(key));
export const rc2EcbBlock = (key: Uint8Array, bits: number, block: Uint8Array) => rc2(key, bits).enc(block);
