export function bytesToBase64(bytes: Uint8Array): string {
	let bin = '';
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) {
		bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
	}
	return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
	let s = b64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
	while (s.length % 4) s += '=';
	const bin = atob(s);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

export function toUrlSafe(b64: string): string {
	return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 바이트 → 16진수 (sep 로 바이트 사이를 나눔) */
export const bytesToHex = (b: Uint8Array, sep = '') => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(sep);

/** 바이트 배열 여러 개를 하나로 */
export function concatBytes(...parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

/** HTML·XML 본문에 넣을 글자 (< > &) */
export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 터미널 색·커서 이스케이프(ESC [ … 글자) 빼기 */
export const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');

export function hexToBytes(hex: string): Uint8Array {
	const out = new Uint8Array(hex.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
}

export function formatBytes(n: number): string {
	if (n < 1024) return `${n} B`;
	if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
	return `${(n / 1024 ** 2).toFixed(2)} MB`;
}

/** Math.max(...arr) 는 원소가 십몇만 개를 넘으면 호출 스택을 넘는다 (RangeError): 큰 배열은 이걸로. 비면 -Infinity */
export function maxOf(xs: Iterable<number>): number {
	let m = -Infinity;
	for (const x of xs) if (x > m) m = x;
	return m;
}
export function minOf(xs: Iterable<number>): number {
	let m = Infinity;
	for (const x of xs) if (x < m) m = x;
	return m;
}

/** map 의 k 배열에 v 를 더한다 (없으면 만든다). map.set(k, [...(map.get(k) ?? []), v]) 는 열쇠 하나에 쌓일수록 제곱으로 느려진다 (GC 멈춤 10만 개에 7초) */
export function pushTo<K, V>(map: Map<K, V[]>, k: K, v: V): void {
	const xs = map.get(k);
	if (xs) xs.push(v);
	else map.set(k, [v]);
}

