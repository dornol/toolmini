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
