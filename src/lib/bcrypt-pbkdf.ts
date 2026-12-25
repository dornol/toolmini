/**
 * OpenSSH 개인키(openssh-key-v1)의 키 유도 bcrypt_pbkdf (OpenBSD lib/libutil/bcrypt_pbkdf.c 를 그대로 옮김).
 * Blowfish 초기 표(P 18개 · S 4×256개)는 π 의 16진 소수 자리 그대로라 표를 싣지 않고 처음 쓸 때 계산한다 (약 40ms, 한 번).
 * 정답: 표는 bcryptjs 의 표, 키 유도는 ssh-keygen 이 암호를 건 키 (tests/unit/bcrypt-pbkdf.test.mjs)
 */
import { sha512 } from '@noble/hashes/sha2.js';

let PI: Uint32Array | undefined;
/** π 의 소수점 아래 16진 자리를 32비트씩 1042개: 앞 18개가 P, 나머지가 S0..S3 */
export function piWords(): Uint32Array {
	if (PI) return PI;
	const words = 18 + 1024;
	const bits = BigInt(words * 32 + 64); // 64비트 여유: 급수를 자르며 생기는 끝자리 오차가 남지 않게
	const one = 1n << bits;
	// 마친 공식 π = 16·atan(1/5) − 4·atan(1/239)
	const atan = (inv: bigint) => {
		const x2 = inv * inv;
		let term = one / inv,
			sum = term,
			k = 1n,
			neg = true;
		while (term) {
			term /= x2;
			const d = term / (2n * k + 1n);
			sum = neg ? sum - d : sum + d;
			neg = !neg;
			k++;
		}
		return sum;
	};
	const frac = (16n * atan(5n) - 4n * atan(239n) - (3n << bits)) >> 64n;
	const out = new Uint32Array(words);
	for (let i = 0; i < words; i++) out[i] = Number((frac >> BigInt((words - 1 - i) * 32)) & 0xffffffffn);
	return (PI = out);
}

type State = { P: Uint32Array; S: Uint32Array };

function encipher(st: State, lr: Uint32Array, off: number) {
	const { P, S } = st;
	let l = lr[off],
		r = lr[off + 1];
	const F = (x: number) => (((S[x >>> 24] + S[256 | ((x >>> 16) & 0xff)]) ^ S[512 | ((x >>> 8) & 0xff)]) + S[768 | (x & 0xff)]) | 0;
	l ^= P[0];
	for (let i = 1; i <= 16; i += 2) {
		r ^= F(l) ^ P[i];
		l ^= F(r) ^ P[i + 1];
	}
	lr[off] = r ^ P[17];
	lr[off + 1] = l;
}

/** 바이트 배열을 돌아가며 32비트씩 (Blowfish_stream2word) */
function stream(data: Uint8Array) {
	let j = 0;
	return () => {
		let w = 0;
		for (let i = 0; i < 4; i++) {
			w = (w << 8) | data[j];
			j = (j + 1) % data.length;
		}
		return w;
	};
}

/** Blowfish_expandstate (data 있음) / Blowfish_expand0state (data 없음) */
function expand(st: State, key: Uint8Array, data?: Uint8Array) {
	const k = stream(key);
	for (let i = 0; i < 18; i++) st.P[i] ^= k();
	const d = data ? stream(data) : () => 0;
	const lr = new Uint32Array(2);
	const fill = (arr: Uint32Array) => {
		for (let i = 0; i < arr.length; i += 2) {
			lr[0] ^= d();
			lr[1] ^= d();
			encipher(st, lr, 0);
			arr[i] = lr[0];
			arr[i + 1] = lr[1];
		}
	};
	fill(st.P);
	fill(st.S);
}

const MAGIC = new TextEncoder().encode('OxychromaticBlowfishSwatDynamite');

function bcryptHash(sha2pass: Uint8Array, sha2salt: Uint8Array): Uint8Array {
	const pi = piWords();
	const st: State = { P: pi.slice(0, 18), S: pi.slice(18) };
	expand(st, sha2pass, sha2salt);
	for (let i = 0; i < 64; i++) {
		expand(st, sha2salt);
		expand(st, sha2pass);
	}
	const c = new Uint32Array(8);
	const w = stream(MAGIC);
	for (let i = 0; i < 8; i++) c[i] = w();
	for (let i = 0; i < 64; i++) for (let j = 0; j < 8; j += 2) encipher(st, c, j);
	const out = new Uint8Array(32);
	for (let i = 0; i < 8; i++) {
		out[4 * i + 3] = c[i] >>> 24;
		out[4 * i + 2] = c[i] >>> 16;
		out[4 * i + 1] = c[i] >>> 8;
		out[4 * i] = c[i];
	}
	return out;
}

/** bcrypt_pbkdf(pass, salt, keylen, rounds): 출력 바이트를 32바이트 블록마다 건너뛰며 흩어 놓는다 (OpenBSD 와 같게) */
export function bcryptPbkdf(pass: Uint8Array, salt: Uint8Array, keylen: number, rounds: number): Uint8Array {
	if (rounds < 1 || keylen < 1 || keylen > 1024 || salt.length === 0 || salt.length > 1 << 20) throw new Error('bcrypt_pbkdf 값이 맞지 않습니다');
	const key = new Uint8Array(keylen);
	const stride = Math.ceil(keylen / 32);
	let amt = Math.ceil(keylen / stride);
	const sha2pass = sha512(pass);
	const countsalt = new Uint8Array(salt.length + 4);
	countsalt.set(salt);
	let left = keylen;
	for (let count = 1; left > 0; count++) {
		countsalt.set([count >>> 24, count >>> 16, count >>> 8, count].map((x) => x & 0xff), salt.length);
		let tmp = bcryptHash(sha2pass, sha512(countsalt));
		const out = Uint8Array.from(tmp);
		for (let i = 1; i < rounds; i++) {
			tmp = bcryptHash(sha2pass, sha512(tmp));
			for (let j = 0; j < 32; j++) out[j] ^= tmp[j];
		}
		amt = Math.min(amt, left);
		let i = 0;
		for (; i < amt; i++) {
			const dest = i * stride + (count - 1);
			if (dest >= keylen) break;
			key[dest] = out[i];
		}
		left -= i;
	}
	return key;
}
