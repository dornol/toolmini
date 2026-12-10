/**
 * Protobuf 원시 디코더: .proto 없이 바이트를 필드 번호·와이어 타입·값으로.
 * protoc --decode_raw 와 같은 결과 문자열(toDecodeRaw)도 만든다. gRPC·gRPC-Web 프레임(5바이트 머리)을 벗긴다.
 */

export class ProtoError extends Error {
	offset: number;
	constructor(msg: string, offset: number) {
		super(msg);
		this.offset = offset;
	}
}

export type Wire = 0 | 1 | 2 | 3 | 5;
export const WIRE_NAME: Record<Wire, string> = { 0: 'varint', 1: 'i64', 2: 'len', 3: 'group', 5: 'i32' };

export type Field = {
	no: number;
	wire: Wire;
	/** 태그 시작 위치 */
	offset: number;
	/** 값 시작·끝 */
	start: number;
	end: number;
	varint?: bigint;
	bytes?: Uint8Array;
	/** len: 메시지로 읽히면 */
	message?: Field[];
	/** group 의 필드 */
	group?: Field[];
};

const MAX_DEPTH = 64;

function readVarint(b: Uint8Array, p: number, end: number): [bigint, number] {
	let v = 0n, shift = 0n;
	for (let i = 0; i < 10; i++) {
		if (p >= end) throw new ProtoError('varint 가 잘렸습니다', p);
		const x = b[p++];
		v |= BigInt(x & 0x7f) << shift;
		if (!(x & 0x80)) return [v & 0xffffffffffffffffn, p];
		shift += 7n;
	}
	throw new ProtoError('varint 가 10바이트를 넘습니다', p);
}

/** 필드 목록으로 읽기. 끝까지 정확히 읽히지 않으면 ProtoError */
export function parseFields(b: Uint8Array, start = 0, end = b.length, depth = 0, groupNo?: number): { fields: Field[]; end: number } {
	if (depth > MAX_DEPTH) throw new ProtoError('너무 깊이 중첩되었습니다', start);
	const fields: Field[] = [];
	let p = start;
	while (p < end) {
		const offset = p;
		const [tag, q] = readVarint(b, p, end);
		p = q;
		const no = Number(tag >> 3n);
		const wire = Number(tag & 7n);
		if (no < 1 || no > 536870911) throw new ProtoError(`잘못된 필드 번호 ${no}`, offset);
		if (wire === 4) {
			if (groupNo === no) return { fields, end: p };
			throw new ProtoError('짝 없는 그룹 끝(EGROUP)', offset);
		}
		const f: Field = { no, wire: wire as Wire, offset, start: p, end: p };
		switch (wire) {
			case 0: {
				const [v, r] = readVarint(b, p, end);
				f.varint = v;
				p = r;
				break;
			}
			case 1:
			case 5: {
				const n = wire === 1 ? 8 : 4;
				if (p + n > end) throw new ProtoError(`${wire === 1 ? 8 : 4}바이트 값이 잘렸습니다`, p);
				f.bytes = b.subarray(p, p + n);
				p += n;
				break;
			}
			case 2: {
				const [len, r] = readVarint(b, p, end);
				p = r;
				if (len > BigInt(end - p)) throw new ProtoError(`길이 ${len} 가 남은 바이트(${end - p})보다 깁니다`, p);
				f.start = p;
				f.bytes = b.subarray(p, p + Number(len));
				p += Number(len);
				if (f.bytes.length) {
					try {
						f.message = parseFields(b, f.start, p, depth + 1).fields;
					} catch {
						/* 메시지가 아님 */
					}
				}
				break;
			}
			case 3: {
				const g = parseFields(b, p, end, depth + 1, no);
				if (g.end === -1) throw new ProtoError('그룹이 닫히지 않았습니다', offset);
				f.group = g.fields;
				p = g.end;
				break;
			}
			default:
				throw new ProtoError(`잘못된 와이어 타입 ${wire}`, offset);
		}
		f.start = f.wire === 2 ? f.start : f.start;
		f.end = p;
		fields.push(f);
	}
	if (groupNo !== undefined) throw new ProtoError('그룹이 닫히지 않았습니다', start);
	return { fields, end: p };
}

// ── protoc --decode_raw 형식 ──

function cEscape(b: Uint8Array): string {
	let s = '';
	for (const x of b) {
		if (x === 0x0a) s += '\\n';
		else if (x === 0x0d) s += '\\r';
		else if (x === 0x09) s += '\\t';
		else if (x === 0x22) s += '\\"';
		else if (x === 0x27) s += "\\'";
		else if (x === 0x5c) s += '\\\\';
		else if (x < 0x20 || x >= 0x7f) s += '\\' + x.toString(8).padStart(3, '0');
		else s += String.fromCharCode(x);
	}
	return s;
}
const hexLE = (b: Uint8Array) => [...b].reverse().map((x) => x.toString(16).padStart(2, '0')).join('');

export function toDecodeRaw(fields: Field[], indent = ''): string {
	let out = '';
	for (const f of fields) {
		if (f.wire === 0) out += `${indent}${f.no}: ${f.varint}\n`;
		else if (f.wire === 1 || f.wire === 5) out += `${indent}${f.no}: 0x${hexLE(f.bytes!)}\n`;
		else if (f.wire === 3) out += `${indent}${f.no} {\n${toDecodeRaw(f.group!, indent + '  ')}${indent}}\n`;
		else if (f.message && f.bytes!.length) out += `${indent}${f.no} {\n${toDecodeRaw(f.message, indent + '  ')}${indent}}\n`;
		else out += `${indent}${f.no}: "${cEscape(f.bytes!)}"\n`;
	}
	return out;
}

// ── 해석 ──

export function asInt64(v: bigint) {
	return BigInt.asIntN(64, v);
}
export function zigzag(v: bigint) {
	return (v >> 1n) ^ -(v & 1n);
}
export function f32(b: Uint8Array) {
	return new DataView(b.buffer, b.byteOffset, 4).getFloat32(0, true);
}
export function f64(b: Uint8Array) {
	return new DataView(b.buffer, b.byteOffset, 8).getFloat64(0, true);
}
export function u32(b: Uint8Array) {
	return new DataView(b.buffer, b.byteOffset, 4).getUint32(0, true);
}
export function u64(b: Uint8Array) {
	return new DataView(b.buffer, b.byteOffset, 8).getBigUint64(0, true);
}

/** 사람이 읽을 수 있는 UTF-8 문자열인지 */
export function asText(b: Uint8Array): string | null {
	let s: string;
	try {
		s = new TextDecoder('utf-8', { fatal: true }).decode(b);
	} catch {
		return null;
	}
	if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s)) return null;
	return s;
}

/** packed repeated 로 읽기 */
export function asPackedVarints(b: Uint8Array): bigint[] | null {
	const out: bigint[] = [];
	let p = 0;
	try {
		while (p < b.length) {
			const [v, q] = readVarint(b, p, b.length);
			out.push(v);
			p = q;
		}
	} catch {
		return null;
	}
	return out.length ? out : null;
}

export type Kind = 'message' | 'string' | 'packed' | 'bytes';
/** len 필드를 어떻게 보여 줄지: 읽을 수 있는 글자면 문자열, 아니면 메시지, 아니면 packed·바이트 */
export function lenKind(f: Field): Kind {
	const b = f.bytes!;
	if (!b.length) return 'string';
	const text = asText(b);
	const textLooksReal = text !== null && (/[\p{L}\p{N}]/u.test(text) || /^[\x20-\x7e]+$/.test(text));
	if (f.message && !(textLooksReal && looksLikeAccidentalMessage(f.message, b))) return 'message';
	if (textLooksReal) return 'string';
	// 출력 가능한 글자가 4개 이상 이어지면 숫자 배열이 아니라 바이트로 본다
	if (asPackedVarints(b) && b.length > 1 && !/[\x20-\x7e]{4}/.test(String.fromCharCode(...b))) return 'packed';
	return 'bytes';
}
/** 짧은 글자가 우연히 메시지로 읽힌 경우 (필드 번호가 크고 값이 글자처럼 생김) */
function looksLikeAccidentalMessage(fields: Field[], b: Uint8Array): boolean {
	const text = asText(b);
	if (text === null) return false;
	// 모든 바이트가 출력 가능한 ASCII·한글이면 글자로 본다
	return /^[\x20-\x7e -￿]+$/.test(text) && fields.every((f) => f.no >= 4 || f.wire !== 2);
}

// ── 입력 ──

export type Frame = { compressed: boolean; trailer: boolean; data: Uint8Array };

export function parseInput(text: string): { bytes: Uint8Array; format: 'hex' | 'base64' } {
	const t = text.trim();
	if (!t) throw new ProtoError('바이트를 넣으세요 (16진수 또는 Base64)', 0);
	// 16진수: 공백·0x·\x·콤마 허용
	const hexish = t.replace(/0x|\\x|[\s,:]/gi, '');
	if (/^[0-9a-f]*$/i.test(hexish) && hexish.length % 2 === 0 && (/[\s:,]|0x|\\x/i.test(t) || /^[0-9a-f]+$/i.test(t))) {
		return { bytes: Uint8Array.from(hexish.match(/../g) ?? [], (h) => parseInt(h, 16)), format: 'hex' };
	}
	const b64 = t.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
	if (/^[A-Za-z0-9+/]*=*$/.test(b64)) {
		try {
			const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
			return { bytes: Uint8Array.from(atob(pad), (c) => c.charCodeAt(0)), format: 'base64' };
		} catch {
			/* 아래로 */
		}
	}
	throw new ProtoError('16진수(예: 08 96 01)나 Base64 가 아닙니다', 0);
}

/** gRPC(·Web) 프레임: [플래그 1][길이 4, 빅엔디언][메시지]… 가 정확히 맞아떨어지면 나눈다 */
export function splitGrpcFrames(b: Uint8Array): Frame[] | null {
	const frames: Frame[] = [];
	let p = 0;
	while (p < b.length) {
		if (p + 5 > b.length) return null;
		const flag = b[p];
		if (flag !== 0 && flag !== 1 && flag !== 0x80 && flag !== 0x81) return null;
		const len = ((b[p + 1] << 24) | (b[p + 2] << 16) | (b[p + 3] << 8) | b[p + 4]) >>> 0;
		if (p + 5 + len > b.length) return null;
		frames.push({ compressed: (flag & 1) === 1, trailer: (flag & 0x80) !== 0, data: b.subarray(p + 5, p + 5 + len) });
		p += 5 + len;
	}
	return frames.length ? frames : null;
}

/** 실수로 읽었을 때 사람이 쓴 숫자처럼 보이는지 (짧은 소수) */
export function niceFloat(v: number, single: boolean): boolean {
	if (!Number.isFinite(v)) return false;
	if (v === 0) return true;
	const a = Math.abs(v);
	if (a < 1e-6 || a >= 1e15) return false;
	const s = single ? String(parseFloat(v.toPrecision(7))) : String(v);
	return s.replace(/^-/, '').replace('.', '').replace(/^0+/, '').length <= (single ? 7 : 12);
}

export const toHex = (b: Uint8Array, sep = ' ') => [...b].map((x) => x.toString(16).padStart(2, '0')).join(sep);
