/** UUID / ULID 생성 및 해석 */

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function uuidString(b: Uint8Array): string {
	const h = hex(b);
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** crypto.randomUUID는 보안 컨텍스트에서만 존재 → getRandomValues로 직접 생성 */
export function uuidv4(): string {
	const b = crypto.getRandomValues(new Uint8Array(16));
	b[6] = (b[6] & 0x0f) | 0x40;
	b[8] = (b[8] & 0x3f) | 0x80;
	return uuidString(b);
}

function writeTimestamp48(b: Uint8Array, ms: number) {
	for (let i = 0; i < 6; i++) b[i] = Math.floor(ms / 2 ** (8 * (5 - i))) & 0xff;
}

/** RFC 9562 UUIDv7: 48비트 unix ms + 랜덤 */
export function uuidv7(ms = Date.now()): string {
	const b = crypto.getRandomValues(new Uint8Array(16));
	writeTimestamp48(b, ms);
	b[6] = (b[6] & 0x0f) | 0x70;
	b[8] = (b[8] & 0x3f) | 0x80;
	return uuidString(b);
}

// ── ULID (Crockford Base32) ───────────────────

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function bytesToBigInt(b: Uint8Array): bigint {
	return b.reduce((acc, x) => (acc << 8n) | BigInt(x), 0n);
}
function bigIntToBytes(n: bigint, len: number): Uint8Array {
	const out = new Uint8Array(len);
	for (let i = len - 1; i >= 0; i--) {
		out[i] = Number(n & 0xffn);
		n >>= 8n;
	}
	return out;
}

export function ulidFromBytes(b: Uint8Array): string {
	let n = bytesToBigInt(b);
	let s = '';
	for (let i = 0; i < 26; i++) {
		s = CROCKFORD[Number(n & 31n)] + s;
		n >>= 5n;
	}
	return s;
}

export function ulidToBytes(ulid: string): Uint8Array {
	const s = ulid.toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0');
	if (!/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(s)) throw new Error('올바른 ULID가 아닙니다 (Crockford Base32 26자)');
	let n = 0n;
	for (const c of s) n = (n << 5n) | BigInt(CROCKFORD.indexOf(c));
	return bigIntToBytes(n, 16);
}

/** 단조 증가 ULID 생성기: 같은 ms 안에서는 랜덤부를 +1 해서 정렬 순서를 보장 */
export function createUlidGenerator() {
	let lastMs = -1;
	let lastRand = 0n;
	return (monotonic = true): string => {
		const ms = Date.now();
		const b = new Uint8Array(16);
		writeTimestamp48(b, ms);
		if (monotonic && ms === lastMs) {
			lastRand = (lastRand + 1n) & ((1n << 80n) - 1n);
		} else {
			lastRand = bytesToBigInt(crypto.getRandomValues(new Uint8Array(10)));
			lastMs = ms;
		}
		b.set(bigIntToBytes(lastRand, 10), 6);
		return ulidFromBytes(b);
	};
}

// ── 해석 ──────────────────────────────────────

export type IdInfo = {
	kind: 'UUID' | 'ULID';
	bytes: Uint8Array;
	uuid: string;
	ulid: string;
	version?: number;
	variant?: string;
	/** epoch ms (시간 정보가 있는 경우) */
	timeMs?: number;
	/** ms 아래 나노초 (UUIDv1/v6은 100ns 정밀도) */
	subMsNs?: number;
	note?: string;
};

const GREGORIAN_OFFSET_100NS = 122192928000000000n; // 1582-10-15 → 1970-01-01

export function inspectId(input: string): IdInfo {
	const s = input.trim().replace(/^urn:uuid:/i, '').replace(/^\{|\}$/g, '');
	let bytes: Uint8Array;
	let kind: IdInfo['kind'];
	const compact = s.replace(/-/g, '');
	if (/^[0-9a-f]{32}$/i.test(compact) && (s.length === 32 || s.length === 36)) {
		bytes = Uint8Array.from(compact.match(/../g)!, (h) => parseInt(h, 16));
		kind = 'UUID';
	} else if (s.length === 26) {
		bytes = ulidToBytes(s);
		kind = 'ULID';
	} else {
		throw new Error('UUID(36자/32자) 또는 ULID(26자)를 입력하세요');
	}

	const info: IdInfo = { kind, bytes, uuid: uuidString(bytes), ulid: ulidFromBytes(bytes) };

	if (kind === 'ULID') {
		info.timeMs = Number(bytesToBigInt(bytes.subarray(0, 6)));
		return info;
	}

	const version = bytes[6] >> 4;
	const v = bytes[8];
	info.variant = v >> 7 === 0 ? 'NCS (예약)' : v >> 6 === 0b10 ? 'RFC 9562' : v >> 5 === 0b110 ? 'Microsoft (예약)' : '미래용 (예약)';
	info.version = version;

	if (compact === '0'.repeat(32)) info.note = 'Nil UUID';
	else if (compact.toLowerCase() === 'f'.repeat(32)) info.note = 'Max UUID';
	else if (version === 7) {
		info.timeMs = Number(bytesToBigInt(bytes.subarray(0, 6)));
	} else if (version === 1 || version === 6) {
		let t: bigint;
		if (version === 1) {
			const low = bytesToBigInt(bytes.subarray(0, 4));
			const mid = bytesToBigInt(bytes.subarray(4, 6));
			const hi = bytesToBigInt(bytes.subarray(6, 8)) & 0x0fffn;
			t = (hi << 48n) | (mid << 32n) | low;
		} else {
			const high = bytesToBigInt(bytes.subarray(0, 6));
			const low = bytesToBigInt(bytes.subarray(6, 8)) & 0x0fffn;
			t = (high << 12n) | low;
		}
		const unix100ns = t - GREGORIAN_OFFSET_100NS;
		info.timeMs = Number(unix100ns / 10_000n);
		info.subMsNs = Number(unix100ns % 10_000n) * 100;
		info.note = '타임스탬프 정밀도 100ns';
	} else if (version === 4) info.note = '랜덤 — 시간 정보 없음';
	else if (version === 3) info.note = 'MD5 이름 기반 — 시간 정보 없음';
	else if (version === 5) info.note = 'SHA-1 이름 기반 — 시간 정보 없음';
	else if (version === 8) info.note = '사용자 정의 형식';
	return info;
}
