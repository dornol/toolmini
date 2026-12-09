/** PKCS#8 / SPKI를 만들기 위한 최소한의 DER 인코더 */

function concat(...parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

function length(n: number): Uint8Array {
	if (n < 0x80) return new Uint8Array([n]);
	const bytes: number[] = [];
	for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
	return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

export function tlv(tag: number, ...content: Uint8Array[]): Uint8Array {
	const body = concat(...content);
	return concat(new Uint8Array([tag]), length(body.length), body);
}

export const sequence = (...c: Uint8Array[]) => tlv(0x30, ...c);
export const octetString = (b: Uint8Array) => tlv(0x04, b);
export const bitString = (b: Uint8Array) => tlv(0x03, new Uint8Array([0]), b);
export const integer0 = () => new Uint8Array([0x02, 0x01, 0x00]);

export function oid(dotted: string): Uint8Array {
	const [a, b, ...rest] = dotted.split('.').map(Number);
	const out = [a * 40 + b];
	for (const n of rest) {
		const chunk: number[] = [];
		let v = n;
		do {
			chunk.unshift(v & 0x7f);
			v = Math.floor(v / 128);
		} while (v > 0);
		for (let i = 0; i < chunk.length - 1; i++) chunk[i] |= 0x80;
		out.push(...chunk);
	}
	return tlv(0x06, new Uint8Array(out));
}

/** SubjectPublicKeyInfo (파라미터 없는 알고리즘) */
export function spki(algOid: string, publicKey: Uint8Array): Uint8Array {
	return sequence(sequence(oid(algOid)), bitString(publicKey));
}

/** OneAsymmetricKey v0 (PKCS#8) — privateKey 필드에는 알고리즘별 인코딩을 그대로 넣는다 */
export function pkcs8(algOid: string, privateKeyField: Uint8Array): Uint8Array {
	return sequence(integer0(), sequence(oid(algOid)), octetString(privateKeyField));
}
