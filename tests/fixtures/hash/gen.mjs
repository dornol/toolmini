// /hash 시험 입력: 블록 경계(55·56·63·64·65·127·128·129·135·136·137 바이트) 앞뒤, 빈 것, 한글, 1 MiB+1 바이트. 바이트는 시드 고정 의사난수
import fs from 'node:fs';
import path from 'node:path';

function bytes(n, seed) {
	const out = new Uint8Array(n);
	let x = seed >>> 0 || 1;
	for (let i = 0; i < n; i++) {
		x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
		out[i] = x & 0xff;
	}
	return out;
}
const enc = (s) => new TextEncoder().encode(s);
export const INPUTS = {
	empty: new Uint8Array(0),
	abc: enc('abc'),
	korean: enc('한글 해시 😀\n줄바꿈'),
	crlf: enc('a\r\nb\r\n'),
	...Object.fromEntries([1, 55, 56, 63, 64, 65, 111, 112, 127, 128, 129, 135, 136, 137, 1000, 4096, 65537].map((n) => [`r${n}`, bytes(n, n)])),
	big: bytes(1024 * 1024 + 1, 7)
};
export const KEYS = {
	key: enc('key'),
	korean: enc('비밀 키'),
	long200: enc('k'.repeat(200)),
	exact64: bytes(64, 64),
	exact136: bytes(136, 136),
	exact128: bytes(128, 128)
};
export function writeGen(dir) {
	fs.mkdirSync(path.join(dir, 'in'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'key'), { recursive: true });
	for (const [n, b] of Object.entries(INPUTS)) fs.writeFileSync(path.join(dir, 'in', n), b);
	for (const [n, b] of Object.entries(KEYS)) fs.writeFileSync(path.join(dir, 'key', n), b);
}
