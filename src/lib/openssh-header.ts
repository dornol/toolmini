/**
 * OpenSSH 개인키(openssh-key-v1) 머리말: 암호·kdf 이름과 공개 키의 종류. 암호가 걸려도 이 부분은 평문이다.
 * 암호 라이브러리를 부르지 않아 /jwt 첫 화면에서도 쓴다 (풀기는 ssh-decrypt.ts, JWK 는 openssh-jwk.ts)
 *   "openssh-key-v1\0" · string 암호 · string kdf · string kdf 옵션 · uint32 키 개수 · string 공개 키(string 종류 …) · string 개인 부분
 */
export type OpenSshHeader = { cipher: string; kdf: string; keyType: string | null };

const BLOCK = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]*?)-----END OPENSSH PRIVATE KEY-----/;
const MAGIC = 'openssh-key-v1\0';

/** OpenSSH 개인키 블록이 없거나 머리말을 읽지 못하면 null. 공개 키가 잘려 종류를 못 읽으면 keyType 만 null */
export function openSshHeader(text: string): OpenSshHeader | null {
	const m = BLOCK.exec(text);
	if (!m) return null;
	let b: Uint8Array;
	try {
		b = Uint8Array.from(atob(m[1].replace(/[^A-Za-z0-9+/=]/g, '')), (c) => c.charCodeAt(0));
	} catch {
		return null;
	}
	const dec = new TextDecoder();
	if (dec.decode(b.subarray(0, MAGIC.length)) !== MAGIC) return null;
	let o = MAGIC.length;
	const str = (): Uint8Array | null => {
		if (o + 4 > b.length) return null;
		const n = ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
		if (o + 4 + n > b.length) return null;
		const v = b.subarray(o + 4, o + 4 + n);
		o += 4 + n;
		return v;
	};
	const cipher = str();
	const kdf = str();
	if (!cipher || !kdf || !str()) return null;
	o += 4; // 키 개수
	const pub = str();
	let keyType: string | null = null;
	if (pub && pub.length >= 4) {
		const n = ((pub[0] << 24) | (pub[1] << 16) | (pub[2] << 8) | pub[3]) >>> 0;
		if (4 + n <= pub.length) keyType = dec.decode(pub.subarray(4, 4 + n));
	}
	return { cipher: dec.decode(cipher), kdf: dec.decode(kdf), keyType };
}
