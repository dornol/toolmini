// 최소한의 zip 읽기 (jar·war·ear): 중앙 디렉터리로 항목 목록을 얻고, 필요한 항목만 푼다.
// 압축 풀기는 브라우저·Node 내장 DecompressionStream('deflate-raw'). ZIP64(항목 65535개·4GB 넘는 파일)도 읽는다.

export type ZipEntry = {
	name: string;
	/** 0 = 저장(압축 안 함), 8 = deflate */
	method: number;
	compSize: number;
	size: number;
	crc: number;
	localOffset: number;
	dir: boolean;
};

export class ZipError extends Error {}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 2 ** 32;

export function isZip(b: Uint8Array): boolean {
	return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5) && (b[3] === 4 || b[3] === 6);
}

export function listEntries(b: Uint8Array): ZipEntry[] {
	// 끝에서 EOCD(PK\5\6) 찾기 (주석이 있으면 최대 65535 바이트 앞)
	let eocd = -1;
	for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
		if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 5 && b[i + 3] === 6) {
			eocd = i;
			break;
		}
	}
	if (eocd < 0) throw new ZipError('zip 파일의 끝(중앙 디렉터리)을 찾지 못했습니다. 잘렸거나 zip 이 아닙니다');
	let count = u16(b, eocd + 10);
	let cdOffset = u32(b, eocd + 16);
	// ZIP64
	const loc = eocd - 20;
	if (loc >= 0 && u32(b, loc) === 0x07064b50) {
		const z64 = Number(u64(b, loc + 8));
		if (u32(b, z64) === 0x06064b50) {
			count = Number(u64(b, z64 + 32));
			cdOffset = Number(u64(b, z64 + 48));
		}
	}
	const dec = new TextDecoder();
	const out: ZipEntry[] = [];
	let p = cdOffset;
	for (let k = 0; k < count; k++) {
		if (u32(b, p) !== 0x02014b50) throw new ZipError(`중앙 디렉터리 ${k + 1}번째 항목이 깨졌습니다`);
		const method = u16(b, p + 10);
		const crc = u32(b, p + 16);
		let compSize = u32(b, p + 20);
		let size = u32(b, p + 24);
		const nameLen = u16(b, p + 28), extraLen = u16(b, p + 30), commentLen = u16(b, p + 32);
		let localOffset = u32(b, p + 42);
		const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
		// ZIP64 확장 필드
		let e = p + 46 + nameLen;
		const eEnd = e + extraLen;
		while (e + 4 <= eEnd) {
			const id = u16(b, e), len = u16(b, e + 2);
			if (id === 1) {
				let q = e + 4;
				if (size === 0xffffffff) (size = u64(b, q)), (q += 8);
				if (compSize === 0xffffffff) (compSize = u64(b, q)), (q += 8);
				if (localOffset === 0xffffffff) localOffset = u64(b, q);
			}
			e += 4 + len;
		}
		out.push({ name, method, compSize, size, crc, localOffset, dir: name.endsWith('/') });
		p += 46 + nameLen + extraLen + commentLen;
	}
	return out;
}

function dataStart(b: Uint8Array, e: ZipEntry): number {
	const o = e.localOffset;
	if (u32(b, o) !== 0x04034b50) throw new ZipError(`${e.name}: 항목 머리가 깨졌습니다`);
	return o + 30 + u16(b, o + 26) + u16(b, o + 28);
}

/** 압축된 그대로의 바이트 (저장된 항목이면 내용 그대로) */
export function rawData(b: Uint8Array, e: ZipEntry): Uint8Array {
	const s = dataStart(b, e);
	return b.subarray(s, s + e.compSize);
}

async function inflate(data: Uint8Array, limit = Infinity): Promise<Uint8Array> {
	const ds = new DecompressionStream('deflate-raw');
	const writer = ds.writable.getWriter();
	writer.write(data as Uint8Array<ArrayBuffer>).catch(() => {});
	writer.close().catch(() => {});
	const reader = ds.readable.getReader();
	const chunks: Uint8Array[] = [];
	let n = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		n += value.length;
		if (n >= limit) {
			reader.cancel().catch(() => {});
			break;
		}
	}
	const out = new Uint8Array(n);
	let o = 0;
	for (const c of chunks) out.set(c, o), (o += c.length);
	return out;
}

/** 항목 내용. limit 를 주면 앞부분만 (class 머리 읽기용) */
export async function readEntry(b: Uint8Array, e: ZipEntry, limit = Infinity): Promise<Uint8Array> {
	const raw = rawData(b, e);
	if (e.method === 0) return raw.subarray(0, Math.min(raw.length, limit));
	if (e.method === 8) return (await inflate(raw, limit)).subarray(0, Math.min(e.size, limit));
	throw new ZipError(`${e.name}: 지원하지 않는 압축 방식 ${e.method}`);
}

export async function readText(b: Uint8Array, e: ZipEntry): Promise<string> {
	return new TextDecoder().decode(await readEntry(b, e));
}
