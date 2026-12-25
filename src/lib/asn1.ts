/** 최소한의 DER(ASN.1) 파서 — 인증서·CSR·PKCS#7 해석용 */
import { bytesToHex } from './utils.js';

export type Node = {
	cls: number; // 0 universal, 1 application, 2 context, 3 private
	constructed: boolean;
	tag: number;
	start: number; // 헤더 시작
	hlen: number; // 헤더 길이
	len: number; // 내용 길이
	end: number;
	bytes: Uint8Array; // 전체 버퍼
	children?: Node[];
};

export class Asn1Error extends Error {}

export function parse(bytes: Uint8Array, start = 0, end = bytes.length, depth = 0): Node {
	if (depth > 64) throw new Asn1Error('ASN.1 중첩이 너무 깊습니다');
	if (start + 2 > end) throw new Asn1Error('ASN.1 데이터가 잘렸습니다');
	let p = start;
	const b0 = bytes[p++];
	const cls = b0 >> 6;
	const constructed = !!(b0 & 0x20);
	let tag = b0 & 0x1f;
	if (tag === 0x1f) {
		tag = 0;
		let b: number;
		do {
			if (p >= end) throw new Asn1Error('ASN.1 태그가 잘렸습니다');
			b = bytes[p++];
			tag = tag * 128 + (b & 0x7f);
		} while (b & 0x80);
	}
	if (p >= end) throw new Asn1Error('ASN.1 길이가 잘렸습니다');
	let len = bytes[p++];
	if (len === 0x80) throw new Asn1Error('부정 길이(BER) 인코딩은 지원하지 않습니다 — DER로 변환하세요');
	if (len & 0x80) {
		const n = len & 0x7f;
		if (n > 4) throw new Asn1Error('ASN.1 길이가 너무 깁니다');
		len = 0;
		for (let i = 0; i < n; i++) len = len * 256 + bytes[p++];
	}
	const hlen = p - start;
	if (p + len > end) throw new Asn1Error('ASN.1 데이터가 잘렸습니다 (길이가 남은 바이트보다 큼)');
	const node: Node = { cls, constructed, tag, start, hlen, len, end: p + len, bytes };
	if (constructed) {
		node.children = [];
		let q = p;
		while (q < p + len) {
			const c = parse(bytes, q, p + len, depth + 1);
			node.children.push(c);
			q = c.end;
		}
	}
	return node;
}

/** 전체가 하나의 DER 값인지 확인하며 파싱 */
export function parseAll(bytes: Uint8Array): Node {
	const n = parse(bytes);
	if (n.end !== bytes.length) throw new Asn1Error(`DER 뒤에 ${bytes.length - n.end}바이트가 더 있습니다`);
	return n;
}

// 구조가 모자란 DER (kids(n)[2] 가 없음) 은 안내 오류로: 읽는 쪽마다 확인하지 않아도 되게
const need = (n: Node | undefined): Node => {
	if (!n) throw new Asn1Error('DER 구조가 모자랍니다 (있어야 할 값이 없음)');
	return n;
};
export const content = (n: Node | undefined) => {
	const { bytes, start, hlen, end } = need(n);
	return bytes.subarray(start + hlen, end);
};
export const raw = (n: Node | undefined) => {
	const { bytes, start, end } = need(n);
	return bytes.subarray(start, end);
};
export const kids = (n: Node) => n.children ?? [];
export const isCtx = (n: Node | undefined, tag: number) => !!n && n.cls === 2 && n.tag === tag;

export const UNIVERSAL: Record<number, string> = {
	1: 'BOOLEAN', 2: 'INTEGER', 3: 'BIT STRING', 4: 'OCTET STRING', 5: 'NULL', 6: 'OBJECT IDENTIFIER', 10: 'ENUMERATED', 12: 'UTF8String',
	16: 'SEQUENCE', 17: 'SET', 18: 'NumericString', 19: 'PrintableString', 20: 'T61String', 22: 'IA5String', 23: 'UTCTime', 24: 'GeneralizedTime', 26: 'VisibleString', 28: 'UniversalString', 30: 'BMPString'
};

export function oid(n: Node | undefined): string {
	const c = content(n);
	if (!c.length) return '';
	const parts: number[] = [];
	let v = 0;
	for (let i = 0; i < c.length; i++) {
		v = v * 128 + (c[i] & 0x7f);
		if (!(c[i] & 0x80)) {
			if (!parts.length) {
				const first = v < 40 ? 0 : v < 80 ? 1 : 2;
				parts.push(first, v - first * 40);
			} else parts.push(v);
			v = 0;
		}
	}
	return parts.join('.');
}

export const hex = (b: Uint8Array, sep = '') => bytesToHex(b, sep);

/** INTEGER → 부호 없는 바이트 (앞의 0x00 제거) */
export function uintBytes(n: Node): Uint8Array {
	const c = content(n);
	let i = 0;
	while (i < c.length - 1 && c[i] === 0) i++;
	return c.subarray(i);
}

export function bigint(n: Node | Uint8Array): bigint {
	const b = n instanceof Uint8Array ? n : uintBytes(n);
	return b.length ? BigInt('0x' + hex(b)) : 0n;
}

export function int(n: Node): number {
	const c = content(n);
	let v = c[0] & 0x80 ? -1 : 0;
	for (const x of c) v = v * 256 + x;
	return v;
}

export function bool(n: Node) {
	return content(n)[0] !== 0;
}

/** BIT STRING 내용 (앞의 unused-bits 바이트 제외) */
export function bitString(n: Node): { bytes: Uint8Array; unused: number } {
	const c = content(n);
	return { bytes: c.subarray(1), unused: c[0] };
}

export function str(n: Node): string {
	const c = content(n);
	switch (n.tag) {
		case 30: {
			// BMPString (UTF-16BE)
			let s = '';
			for (let i = 0; i + 1 < c.length; i += 2) s += String.fromCharCode((c[i] << 8) | c[i + 1]);
			return s;
		}
		case 28: {
			let s = '';
			for (let i = 0; i + 3 < c.length; i += 4) s += String.fromCodePoint(((c[i] << 24) | (c[i + 1] << 16) | (c[i + 2] << 8) | c[i + 3]) >>> 0);
			return s;
		}
		case 20: // T61 — 실제로는 대부분 Latin-1
			return String.fromCharCode(...c);
		default:
			return new TextDecoder('utf-8', { fatal: false }).decode(c);
	}
}

export function time(n: Node): Date {
	const s = str(n);
	let m: RegExpMatchArray | null;
	if (n.tag === 23 && (m = s.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/))) {
		const yy = Number(m[1]);
		return new Date(Date.UTC(yy < 50 ? 2000 + yy : 1900 + yy, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)));
	}
	if (n.tag === 24 && (m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d+))?Z$/))) {
		return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), Math.round(Number('0.' + (m[7] ?? '0')) * 1000)));
	}
	throw new Asn1Error(`시간 형식을 해석할 수 없습니다: ${s}`);
}

/** 트리 보기용 한 줄 요약 */
export function summary(n: Node, oidName: (o: string) => string | undefined = () => undefined): string {
	if (n.cls === 2) return n.constructed ? '' : hex(content(n).subarray(0, 32)) + (n.len > 32 ? '…' : '');
	if (n.cls !== 0) return '';
	switch (n.tag) {
		case 1:
			return bool(n) ? 'TRUE' : 'FALSE';
		case 2:
			return n.len <= 6 ? String(int(n)) : `${hex(uintBytes(n)).slice(0, 48)}${n.len > 24 ? '…' : ''} (${uintBytes(n).length * 8}비트)`;
		case 3:
			return `${n.len - 1}바이트${n.children ? '' : ' ' + hex(bitString(n).bytes.subarray(0, 24)) + (n.len > 25 ? '…' : '')}`;
		case 4:
			return n.children ? `${n.len}바이트` : `${hex(content(n).subarray(0, 24))}${n.len > 24 ? '…' : ''}`;
		case 5:
			return '';
		case 6: {
			const o = oid(n);
			const nm = oidName(o);
			return nm ? `${o} (${nm})` : o;
		}
		case 23:
		case 24:
			try {
				return time(n).toISOString().replace('.000', '');
			} catch {
				return str(n);
			}
		case 12:
		case 18:
		case 19:
		case 20:
		case 22:
		case 26:
		case 28:
		case 30:
			return str(n);
		default:
			return '';
	}
}

/** 바이트 안에 DER가 들어 있는지 (OCTET/BIT STRING 안쪽 구조 보기용) */
export function tryParseInner(b: Uint8Array): Node | null {
	if (b.length < 2 || !(b[0] === 0x30 || b[0] === 0x31 || b[0] === 0x04 || b[0] === 0x03)) return null;
	try {
		return parseAll(b);
	} catch {
		return null;
	}
}
