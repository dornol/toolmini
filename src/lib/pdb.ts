// MSVC PDB(MSF 7.00)에서 함수 이름을 읽어 덤프 주소에 붙인다. 브라우저 안에서 파일을 조각으로 읽고 밖으로 보내지 않는다.
// - PDB 정보 스트림(1): GUID·Age → 덤프 모듈의 CodeView(RSDS) 값과 맞춰 같은 빌드인지 판정
// - DBI 스트림(3): 섹션 헤더 스트림 위치, 모듈(obj)별 심볼 스트림, 공개 심볼이 든 심볼 레코드 스트림
// - S_PUB32(공개 심볼, Microsoft 심볼 서버의 공개 PDB 도 있음) + S_GPROC32·S_LPROC32(전체 PDB 의 함수, static 포함)
// 소스 줄 번호(C13 lines)와 형식 정보는 읽지 않는다.
import { undecorate, type Source, type SymMap } from './dmp.js';

const MAGIC = 'Microsoft C/C++ MSF 7.00\r\n\x1aDS\0\0\0';

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const cstr = (b: Uint8Array, o: number, end = b.length) => {
	let e = o;
	while (e < end && b[e]) e++;
	return new TextDecoder().decode(b.subarray(o, e));
};

/** GUID 16바이트 → 덤프 모듈 표와 같은 대문자 16진 (Data1·2·3 은 리틀 엔디언 정수) */
export function pdbGuidText(b: Uint8Array, o: number): string {
	const h = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, '0');
	let s = h(u32(b, o), 8) + h(u16(b, o + 4), 4) + h(u16(b, o + 6), 4);
	for (let i = 8; i < 16; i++) s += h(b[o + i], 2);
	return s;
}

const S_PUB32 = 0x110e;
const PROCS = new Set([0x110f, 0x1110, 0x1146, 0x1147]); // S_LPROC32, S_GPROC32, S_LPROC32_ID, S_GPROC32_ID
const SCN_EXEC = 0x20000000 | 0x20; // IMAGE_SCN_MEM_EXECUTE | IMAGE_SCN_CNT_CODE

/** 모듈 심볼 스트림을 다 읽는 한도 (전체 PDB 가 아주 크면 공개 심볼만) */
const MODULE_BYTES_LIMIT = 512 * 1024 * 1024;

export type PdbInfo = SymMap & { guid: string; age: number; dbiAge: number; machine: number; procs: boolean };

/**
 * PDB 파일 읽기. 실패하면 이유를 담은 Error (포터블 PDB·옛 MSF 2.00·손상).
 * name 은 파일 이름(확장자 제외)으로, GUID 가 맞는 모듈이 없을 때 이름으로 찾는 데 쓴다.
 */
export async function parsePdb(src: Source, fileName = 'module.pdb'): Promise<PdbInfo> {
	const head = await src.read(0, 56);
	const magic = new TextDecoder('latin1').decode(head.subarray(0, 32));
	if (magic !== MAGIC) {
		if (new TextDecoder('latin1').decode(head.subarray(0, 4)) === 'BSJB') throw new Error('포터블 PDB(.NET) 입니다. 네이티브 코드 함수 이름이 없어 이 도구에서는 쓰지 않습니다');
		if (magic.startsWith('Microsoft C/C++ program database 2.00')) throw new Error('옛 형식(MSF 2.00, Visual C++ 6 이전) PDB 는 읽지 못합니다');
		throw new Error('MSVC PDB(MSF 7.00) 파일이 아닙니다');
	}
	const bs = u32(head, 32);
	const numBlocks = u32(head, 40);
	const dirBytes = u32(head, 44);
	const blockMapAddr = u32(head, 52);
	if (![512, 1024, 2048, 4096, 8192, 16384, 32768].includes(bs) || numBlocks * bs > src.size + bs || !dirBytes) throw new Error('PDB 머리가 손상되었습니다');

	/** 블록 번호 목록을 이어 읽기. 번호가 연속인 구간은 한 번에 */
	async function readBlocks(blocks: number[], len: number): Promise<Uint8Array> {
		const out = new Uint8Array(len);
		let pos = 0;
		for (let i = 0; i < blocks.length && pos < len; ) {
			let j = i + 1;
			while (j < blocks.length && blocks[j] === blocks[j - 1] + 1) j++;
			const n = Math.min((j - i) * bs, len - pos);
			if (blocks[i] >= numBlocks) throw new Error('PDB 스트림이 파일 밖을 가리킵니다 (손상)');
			out.set(await src.read(blocks[i] * bs, n), pos);
			pos += n;
			i = j;
		}
		return out;
	}

	const dirBlockCount = Math.ceil(dirBytes / bs);
	const bm = await src.read(blockMapAddr * bs, dirBlockCount * 4);
	const dir = await readBlocks(Array.from({ length: dirBlockCount }, (_, i) => u32(bm, i * 4)), dirBytes);
	const numStreams = u32(dir, 0);
	const sizes: number[] = [];
	const streamBlocks: number[][] = [];
	let p = 4 + numStreams * 4;
	for (let i = 0; i < numStreams; i++) {
		const sz = u32(dir, 4 + i * 4);
		const size = sz === 0xffffffff ? 0 : sz;
		sizes.push(size);
		const n = Math.ceil(size / bs);
		const bl: number[] = [];
		for (let k = 0; k < n; k++) bl.push(u32(dir, p + k * 4));
		p += n * 4;
		streamBlocks.push(bl);
	}
	const stream = (i: number) => (i < numStreams && sizes[i] ? readBlocks(streamBlocks[i], sizes[i]) : Promise.resolve(new Uint8Array(0)));

	const info = await stream(1);
	if (info.length < 28) throw new Error('PDB 정보 스트림이 없습니다');
	const age = u32(info, 8);
	const guid = pdbGuidText(info, 12);

	const dbi = await stream(3);
	if (dbi.length < 64 || u32(dbi, 0) !== 0xffffffff) throw new Error('DBI 스트림이 없습니다 (형식 정보만 든 PDB)');
	const dbiAge = u32(dbi, 8);
	const symRecStream = u16(dbi, 20);
	const modInfoSize = u32(dbi, 24);
	const secContrSize = u32(dbi, 28);
	const secMapSize = u32(dbi, 32);
	const srcInfoSize = u32(dbi, 36);
	const tsMapSize = u32(dbi, 40);
	const optSize = u32(dbi, 48);
	const ecSize = u32(dbi, 52);
	const machine = u16(dbi, 58);
	const x86 = machine === 0x14c;

	// 모듈(obj) 목록: 심볼 스트림 번호·크기
	const mods: { stream: number; bytes: number }[] = [];
	for (let o = 64; o + 64 <= 64 + modInfoSize; ) {
		const st = u16(dbi, o + 34);
		const bytes = u32(dbi, o + 36);
		let e = o + 64;
		while (e < dbi.length && dbi[e]) e++; // ModuleName
		e++;
		while (e < dbi.length && dbi[e]) e++; // ObjFileName
		e++;
		if (st !== 0xffff && bytes > 4) mods.push({ stream: st, bytes });
		o = (e + 3) & ~3;
	}

	// 섹션 헤더 (선택 디버그 머리의 5번째 = 섹션 헤더 스트림)
	const optOff = 64 + modInfoSize + secContrSize + secMapSize + srcInfoSize + tsMapSize + ecSize;
	const shStream = optSize >= 12 ? u16(dbi, optOff + 10) : 0xffff;
	const sh = shStream !== 0xffff ? await stream(shStream) : new Uint8Array(0);
	const sections: { va: number; exec: boolean }[] = [];
	for (let o = 0; o + 40 <= sh.length; o += 40) sections.push({ va: u32(sh, o + 12), exec: (u32(sh, o + 36) & SCN_EXEC) !== 0 });
	if (!sections.length) throw new Error('섹션 정보가 없어 주소를 계산할 수 없습니다');
	const rvaOf = (seg: number, off: number) => (seg >= 1 && seg <= sections.length && sections[seg - 1].exec ? sections[seg - 1].va + off : undefined);

	const byRva = new Map<number, { name: string; raw: string; proc: boolean }>();
	const walk = (b: Uint8Array, start: number, end: number, onRec: (kind: number, o: number, next: number) => void) => {
		for (let o = start; o + 4 <= end; ) {
			const len = u16(b, o);
			if (len < 2) break;
			const next = o + 2 + len;
			onRec(u16(b, o + 2), o, Math.min(next, end));
			o = next;
		}
	};

	// 전체 PDB 의 함수(static 포함). 이름은 이미 풀린 형태(CFoo::Bar)
	const modTotal = mods.reduce((s, m) => s + m.bytes, 0);
	const procs = modTotal > 0 && modTotal <= MODULE_BYTES_LIMIT;
	if (procs)
		for (const m of mods) {
			const b = await stream(m.stream);
			walk(b, 4, Math.min(m.bytes, b.length), (kind, o, next) => {
				if (!PROCS.has(kind) || o + 39 > next) return;
				const rva = rvaOf(u16(b, o + 36), u32(b, o + 32));
				if (rva === undefined) return;
				const name = cstr(b, o + 39, next);
				if (name) byRva.set(rva, { name, raw: name, proc: true });
			});
		}

	// 공개 심볼 (함수 이름이 장식된 형태)
	if (symRecStream !== 0xffff) {
		const b = await stream(symRecStream);
		walk(b, 0, b.length, (kind, o, next) => {
			if (kind !== S_PUB32 || o + 14 > next) return;
			const rva = rvaOf(u16(b, o + 12), u32(b, o + 8));
			if (rva === undefined || byRva.get(rva)?.proc) return;
			const raw = cstr(b, o + 14, next);
			if (raw) byRva.set(rva, { name: undecorate(raw, x86), raw, proc: false });
		});
	}
	if (!byRva.size) throw new Error('함수 심볼이 없습니다 (심볼을 뺀 PDB)');

	const syms = [...byRva].map(([rva, s]) => ({ rva, name: s.name, raw: s.raw })).sort((a, c) => a.rva - c.rva);
	const name = fileName.replace(/^.*[\\/]/, '').replace(/\.pdb$/i, '');
	return { kind: 'pdb', name, base: 0n, syms, guid, age, dbiAge, machine, procs };
}
