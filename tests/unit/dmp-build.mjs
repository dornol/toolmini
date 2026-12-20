// dmp.test.mjs 가 쓰는 합성 minidump 생성기. 실제 덤프(프로세스 메모리·경로가 담김)를 저장소에 두지 않으려고
// minidumpapiset.h 의 구조 그대로 바이트를 조립한다. 값은 모두 지어낸 것.

class W {
	constructor() {
		this.chunks = [];
		this.size = 0;
	}
	alloc(bytes) {
		const pad = (4 - (this.size % 4)) % 4;
		if (pad) this.push(new Uint8Array(pad));
		const rva = this.size;
		this.push(bytes);
		return rva;
	}
	push(b) {
		this.chunks.push(b);
		this.size += b.length;
	}
	bytes() {
		const out = new Uint8Array(this.size);
		let o = 0;
		for (const c of this.chunks) {
			out.set(c, o);
			o += c.length;
		}
		return out;
	}
}

const buf = (n) => {
	const b = new Uint8Array(n);
	return { b, v: new DataView(b.buffer) };
};

function str(w, s) {
	const { b, v } = buf(4 + s.length * 2 + 2);
	v.setUint32(0, s.length * 2, true);
	for (let i = 0; i < s.length; i++) v.setUint16(4 + i * 2, s.charCodeAt(i), true);
	return w.alloc(b);
}

/** x64 CONTEXT (1232 바이트) 또는 x86 CONTEXT (716 바이트) */
export function context(arch, { ip = 0n, sp = 0n, fp = 0n, ecx, ebx } = {}) {
	if (arch === 'x86') {
		const { b, v } = buf(716);
		if (ecx !== undefined) v.setUint32(172, Number(ecx), true);
		if (ebx !== undefined) v.setUint32(164, Number(ebx), true);
		v.setUint32(184, Number(ip), true);
		v.setUint32(196, Number(sp), true);
		v.setUint32(180, Number(fp), true);
		return b;
	}
	const { b, v } = buf(1232);
	v.setUint32(48, 0x10001f, true);
	v.setBigUint64(248, ip, true);
	v.setBigUint64(152, sp, true);
	v.setBigUint64(160, fp, true);
	return b;
}

function cv(w, pdb) {
	const name = new TextEncoder().encode(pdb.file);
	const { b, v } = buf(24 + name.length + 1);
	v.setUint32(0, 0x53445352, true);
	for (let i = 0; i < 16; i++) b[4 + i] = pdb.guid[i];
	v.setUint32(20, pdb.age, true);
	b.set(name, 24);
	return { rva: w.alloc(b), size: b.length };
}

/**
 * opts: { time, flags, sys: { arch: 9|0, major, minor, build, productType, cpus }, modules: [{ base, size, path, version: [a,b,c,d], timestamp, pdb }],
 *   unloaded: [{ base, size, path }], threads: [{ id, ctx, stack: { start, bytes } }], threadNames: [[id, name]],
 *   threadInfo: [{ id, user, kernel, start }], exception: { threadId, code, address, params, ctx }, misc: { pid, create, user, kernel },
 *   memory: [{ start, bytes }] (MemoryList), memory64: [{ start, bytes }], handles: [typeName...], comment }
 */
export function buildDump(o) {
	const w = new W();
	const streams = [];
	w.alloc(new Uint8Array(32)); // 헤더 자리
	const add = (type, b) => streams.push({ type, rva: w.alloc(b), size: b.length });
	const arch = o.sys?.arch === 0 ? 'x86' : 'x64';

	if (o.sys) {
		const { b, v } = buf(56);
		v.setUint16(0, o.sys.arch, true);
		b[6] = o.sys.cpus ?? 8;
		b[7] = o.sys.productType ?? 1;
		v.setUint32(8, o.sys.major ?? 10, true);
		v.setUint32(12, o.sys.minor ?? 0, true);
		v.setUint32(16, o.sys.build ?? 19045, true);
		v.setUint32(20, o.sys.platformId ?? 2, true);
		add(7, b);
	}
	if (o.modules) {
		const names = o.modules.map((m) => str(w, m.path));
		const cvs = o.modules.map((m) => (m.pdb ? cv(w, m.pdb) : null));
		const { b, v } = buf(4 + o.modules.length * 108);
		v.setUint32(0, o.modules.length, true);
		o.modules.forEach((m, i) => {
			const p = 4 + i * 108;
			v.setBigUint64(p, m.base, true);
			v.setUint32(p + 8, m.size, true);
			v.setUint32(p + 16, m.timestamp ?? 0x5f000000, true);
			v.setUint32(p + 20, names[i], true);
			if (m.version) {
				const [a, bb, c, d] = m.version;
				v.setUint32(p + 24, 0xfeef04bd, true);
				v.setUint32(p + 28, 0x00010000, true); // dwStrucVersion (rust-minidump 는 이것까지 맞아야 판을 읽는다)
				v.setUint32(p + 32, (a << 16) | bb, true);
				v.setUint32(p + 36, (c << 16) | d, true);
				v.setUint32(p + 40, (a << 16) | bb, true);
				v.setUint32(p + 44, (c << 16) | d, true);
			}
			if (cvs[i]) {
				v.setUint32(p + 76, cvs[i].size, true);
				v.setUint32(p + 80, cvs[i].rva, true);
			}
		});
		add(4, b);
	}
	if (o.unloaded) {
		const names = o.unloaded.map((m) => str(w, m.path));
		const { b, v } = buf(12 + o.unloaded.length * 24);
		v.setUint32(0, 12, true);
		v.setUint32(4, 24, true);
		v.setUint32(8, o.unloaded.length, true);
		o.unloaded.forEach((m, i) => {
			const p = 12 + i * 24;
			v.setBigUint64(p, m.base, true);
			v.setUint32(p + 8, m.size, true);
			v.setUint32(p + 20, names[i], true);
		});
		add(14, b);
	}
	if (o.threads) {
		const ctxs = o.threads.map((t) => {
			const c = t.ctx ?? context(arch);
			return { rva: w.alloc(c), size: c.length };
		});
		const stacks = o.threads.map((t) => (t.stack ? { rva: w.alloc(t.stack.bytes), size: t.stack.bytes.length } : null));
		const { b, v } = buf(4 + o.threads.length * 48);
		v.setUint32(0, o.threads.length, true);
		o.threads.forEach((t, i) => {
			const p = 4 + i * 48;
			v.setUint32(p, t.id, true);
			if (stacks[i]) {
				v.setBigUint64(p + 24, t.stack.start, true);
				v.setUint32(p + 32, stacks[i].size, true);
				v.setUint32(p + 36, stacks[i].rva, true);
			}
			v.setUint32(p + 40, ctxs[i].size, true);
			v.setUint32(p + 44, ctxs[i].rva, true);
		});
		add(3, b);
	}
	if (o.threadNames) {
		const rvas = o.threadNames.map(([, n]) => str(w, n));
		const { b, v } = buf(4 + o.threadNames.length * 12);
		v.setUint32(0, o.threadNames.length, true);
		o.threadNames.forEach(([id], i) => {
			v.setUint32(4 + i * 12, id, true);
			v.setBigUint64(8 + i * 12, BigInt(rvas[i]), true);
		});
		add(24, b);
	}
	if (o.threadInfo) {
		const { b, v } = buf(12 + o.threadInfo.length * 64);
		v.setUint32(0, 12, true);
		v.setUint32(4, 64, true);
		v.setUint32(8, o.threadInfo.length, true);
		o.threadInfo.forEach((t, i) => {
			const p = 12 + i * 64;
			v.setUint32(p, t.id, true);
			v.setBigUint64(p + 16, 133500000000000000n, true);
			v.setBigUint64(p + 32, BigInt(Math.round((t.kernel ?? 0) * 1e7)), true);
			v.setBigUint64(p + 40, BigInt(Math.round((t.user ?? 0) * 1e7)), true);
			v.setBigUint64(p + 48, t.start ?? 0n, true);
		});
		add(17, b);
	}
	if (o.exception) {
		const e = o.exception;
		const c = e.ctx ?? context(arch, { ip: e.address });
		const ctxRva = w.alloc(c);
		const { b, v } = buf(168);
		v.setUint32(0, e.threadId, true);
		v.setUint32(8, e.code >>> 0, true);
		v.setUint32(12, e.flags ?? 1, true);
		v.setBigUint64(24, e.address, true);
		v.setUint32(32, (e.params ?? []).length, true);
		(e.params ?? []).forEach((p, i) => v.setBigUint64(40 + i * 8, p, true));
		v.setUint32(160, c.length, true);
		v.setUint32(164, ctxRva, true);
		add(6, b);
	}
	if (o.misc) {
		const { b, v } = buf(24);
		v.setUint32(0, 24, true);
		v.setUint32(4, 3, true);
		v.setUint32(8, o.misc.pid, true);
		v.setUint32(12, o.misc.create, true);
		v.setUint32(16, o.misc.user ?? 0, true);
		v.setUint32(20, o.misc.kernel ?? 0, true);
		add(15, b);
	}
	if (o.memory) {
		const rvas = o.memory.map((m) => w.alloc(m.bytes));
		const { b, v } = buf(4 + o.memory.length * 16);
		v.setUint32(0, o.memory.length, true);
		o.memory.forEach((m, i) => {
			v.setBigUint64(4 + i * 16, m.start, true);
			v.setUint32(4 + i * 16 + 8, m.bytes.length, true);
			v.setUint32(4 + i * 16 + 12, rvas[i], true);
		});
		add(5, b);
	}
	if (o.memory64) {
		const total = o.memory64.reduce((s, m) => s + m.bytes.length, 0);
		const data = new Uint8Array(total);
		let off = 0;
		for (const m of o.memory64) {
			data.set(m.bytes, off);
			off += m.bytes.length;
		}
		const base = w.alloc(data);
		const { b, v } = buf(16 + o.memory64.length * 16);
		v.setBigUint64(0, BigInt(o.memory64.length), true);
		v.setBigUint64(8, BigInt(base), true);
		o.memory64.forEach((m, i) => {
			v.setBigUint64(16 + i * 16, m.start, true);
			v.setBigUint64(24 + i * 16, BigInt(m.bytes.length), true);
		});
		add(9, b);
	}
	if (o.handles) {
		const types = [...new Set(o.handles)];
		const rv = Object.fromEntries(types.map((t) => [t, str(w, t)]));
		const { b, v } = buf(16 + o.handles.length * 32);
		v.setUint32(0, 16, true);
		v.setUint32(4, 32, true);
		v.setUint32(8, o.handles.length, true);
		o.handles.forEach((t, i) => {
			v.setBigUint64(16 + i * 32, BigInt(4 * (i + 1)), true);
			v.setUint32(16 + i * 32 + 8, rv[t], true);
		});
		add(12, b);
	}
	if (o.comment) add(10, new TextEncoder().encode(o.comment + '\0'));

	const dir = buf(streams.length * 12);
	streams.forEach((s, i) => {
		dir.v.setUint32(i * 12, s.type, true);
		dir.v.setUint32(i * 12 + 4, s.size, true);
		dir.v.setUint32(i * 12 + 8, s.rva, true);
	});
	const dirRva = w.alloc(dir.b);
	const out = w.bytes();
	const h = new DataView(out.buffer);
	h.setUint32(0, 0x504d444d, true);
	h.setUint32(4, 0xa793, true);
	h.setUint32(8, streams.length, true);
	h.setUint32(12, dirRva, true);
	h.setUint32(20, o.time ?? 1765000000, true);
	h.setBigUint64(24, BigInt(o.flags ?? 0), true);
	return out;
}

/** 블루스크린 커널 덤프 헤더 (64비트, 0x2000 바이트) */
export function buildKernelDump({ bugcheck, params = [0n, 0n, 0n, 0n], build = 26100, cpus = 8, dumpType = 4 }) {
	const { b, v } = buf(0x2000);
	b.set(new TextEncoder().encode('PAGEDU64'), 0);
	v.setUint32(8, 0xf, true);
	v.setUint32(12, build, true);
	v.setUint32(48, 0x8664, true);
	v.setUint32(52, cpus, true);
	v.setUint32(56, bugcheck >>> 0, true);
	params.forEach((p, i) => v.setBigUint64(64 + i * 8, p, true));
	v.setUint32(0xf98, dumpType, true);
	v.setBigUint64(0xfa8, 134100000000000000n, true);
	return b;
}

/**
 * 합성 PDB (MSF 7.00). 실제 PDB 대신 필요한 스트림만 바이트로 조립한다.
 * opts: { guid: number[16], age, dbiAge, machine, blockSize, sections: [{ va, exec }], publics: [{ seg, off, name }], procs: [{ seg, off, name, kind }] }
 * 블록은 거꾸로 배치해 스트림이 연속되지 않는 경우도 읽게 한다.
 */
export function buildPdb({ guid, age = 1, dbiAge = age, machine = 0x8664, blockSize: bs = 512, sections = [{ va: 0x1000, exec: true }], publics = [], procs = [] }) {
	const enc = new TextEncoder();
	const rec = (kind, body, name) => {
		const nb = enc.encode(name + '\0');
		let len = 4 + body.length + nb.length;
		len = (len + 3) & ~3;
		const b = new Uint8Array(len);
		const v = new DataView(b.buffer);
		v.setUint16(0, len - 2, true);
		v.setUint16(2, kind, true);
		b.set(body, 4);
		b.set(nb, 4 + body.length);
		return b;
	};
	const cat = (parts) => {
		const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
		let o = 0;
		for (const x of parts) {
			out.set(x, o);
			o += x.length;
		}
		return out;
	};
	// 공개 심볼: flags u32, off u32, seg u16
	const symrec = cat(
		publics.map((p) => {
			const b = new Uint8Array(10);
			const v = new DataView(b.buffer);
			v.setUint32(0, 2, true);
			v.setUint32(4, p.off, true);
			v.setUint16(8, p.seg, true);
			return rec(0x110e, b, p.name);
		})
	);
	// 모듈 심볼 스트림: 서명 4 + PROC 레코드 (parent,end,next,len,dbgStart,dbgEnd,type,off u32 ×8, seg u16, flags u8)
	const modsym = cat([
		new Uint8Array([4, 0, 0, 0]),
		...procs.map((p) => {
			const b = new Uint8Array(35);
			const v = new DataView(b.buffer);
			v.setUint32(12, 0x10, true);
			v.setUint32(28, p.off, true);
			v.setUint16(32, p.seg, true);
			return rec(p.kind ?? 0x1110, b, p.name);
		})
	]);
	const sh = new Uint8Array(sections.length * 40);
	sections.forEach((s, i) => {
		const v = new DataView(sh.buffer, i * 40);
		sh.set(enc.encode(s.exec ? '.text' : '.data'), i * 40);
		v.setUint32(12, s.va, true);
		v.setUint32(36, s.exec ? 0x60000020 : 0xc0000040, true);
	});
	const info = new Uint8Array(28);
	{
		const v = new DataView(info.buffer);
		v.setUint32(0, 20000404, true);
		v.setUint32(8, age, true);
		info.set(guid, 12);
	}
	// DBI: 머리 64 + 모듈 정보 1개 + 선택 디버그 머리(u16 ×11, [5] = 섹션 헤더 스트림 6)
	const modName = enc.encode('demo.obj\0demo.obj\0');
	const modInfo = new Uint8Array((64 + modName.length + 3) & ~3);
	{
		const v = new DataView(modInfo.buffer);
		v.setUint16(34, 7, true);
		v.setUint32(36, modsym.length, true);
		modInfo.set(modName, 64);
	}
	const opt = new Uint8Array(22).fill(0xff);
	new DataView(opt.buffer).setUint16(10, 6, true);
	const dbiHead = new Uint8Array(64);
	{
		const v = new DataView(dbiHead.buffer);
		v.setInt32(0, -1, true);
		v.setUint32(4, 19990903, true);
		v.setUint32(8, dbiAge, true);
		v.setUint16(12, 0xffff, true);
		v.setUint16(16, 0xffff, true);
		v.setUint16(20, 5, true);
		v.setUint32(24, modInfo.length, true);
		v.setUint32(48, opt.length, true);
		v.setUint16(58, machine, true);
	}
	const dbi = cat([dbiHead, modInfo, opt]);
	const streams = [new Uint8Array(0), info, new Uint8Array(0), dbi, new Uint8Array(0), symrec, sh, modsym];

	// 블록 배치: 0 슈퍼블록, 1·2 FPM, 그 뒤 스트림 블록(스트림마다 거꾸로), 디렉터리, 블록 맵
	let next = 3;
	const blocksOf = streams.map((s) => {
		const n = Math.ceil(s.length / bs);
		const bl = Array.from({ length: n }, (_, i) => next + i).reverse();
		next += n;
		return bl;
	});
	const dirParts = [streams.length, ...streams.map((s) => s.length), ...blocksOf.flat()];
	const dir = new Uint8Array(dirParts.length * 4);
	dirParts.forEach((x, i) => new DataView(dir.buffer).setUint32(i * 4, x, true));
	const dirBlocks = Array.from({ length: Math.ceil(dir.length / bs) }, (_, i) => next + i);
	next += dirBlocks.length;
	const mapBlock = next++;
	const out = new Uint8Array(next * bs);
	const v = new DataView(out.buffer);
	out.set(enc.encode('Microsoft C/C++ MSF 7.00\r\n\x1aDS\0\0\0'), 0);
	v.setUint32(32, bs, true);
	v.setUint32(36, 1, true);
	v.setUint32(40, next, true);
	v.setUint32(44, dir.length, true);
	v.setUint32(52, mapBlock, true);
	const place = (data, blocks) => blocks.forEach((b, i) => out.set(data.subarray(i * bs, (i + 1) * bs), b * bs));
	streams.forEach((s, i) => place(s, blocksOf[i]));
	place(dir, dirBlocks);
	dirBlocks.forEach((b, i) => v.setUint32(mapBlock * bs + i * 4, b, true));
	return out;
}
