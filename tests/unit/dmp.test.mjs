import { it } from 'vitest';
// dmp.ts 단위 테스트. 덤프는 dmp-build.mjs 로 바이트를 조립한 합성 자료 (실제 프로세스 덤프를 저장소에 두지 않음).
// 이벤트 뷰어·WER 글도 형식만 맞춘 지어낸 값.
import assert from 'node:assert/strict';
import * as D from '../../src/lib/dmp.ts';
import { detect } from '../../src/lib/detect.ts';
import { buildDump, buildKernelDump, buildPdb, context } from './dmp-build.mjs';
import { parsePdb } from '../../src/lib/pdb.ts';
const t = (name, fn) => it(name, fn);

const APP = 'C:\\Users\\tester\\AppData\\Local\\Demo\\demo.exe';
const IMG = 0x7ff6_1000_0000n;
const KB = 0x7ffb_2000_0000n;
const NT = 0x7ffb_3000_0000n;
const mods = (extra = []) => [
	{ base: IMG, size: 0x100000, path: APP, version: [2, 4, 1, 7], pdb: { file: 'D:\\build\\demo.pdb', guid: Array.from({ length: 16 }, (_, i) => i + 1), age: 3 } },
	{ base: IMG + 0x200000n, size: 0x40000, path: 'C:\\Users\\tester\\AppData\\Local\\Demo\\plugins\\render.dll', version: [2, 4, 1, 7] },
	{ base: NT, size: 0x200000, path: 'C:\\Windows\\SYSTEM32\\ntdll.dll', version: [10, 0, 26100, 1] },
	{ base: KB, size: 0x300000, path: 'C:\\Windows\\System32\\KERNELBASE.dll', version: [10, 0, 26100, 1] },
	{ base: 0x7ffb_4000_0000n, size: 0x80000, path: 'C:\\Program Files\\Vendor\\vendorlib.dll', version: [1, 0, 0, 0] },
	...extra
];
const win11 = { arch: 9, major: 10, minor: 0, build: 26100, productType: 1, cpus: 16 };
const parse = (bytes) => D.parseMinidump(D.bytesSource(bytes));

t('x64 null 읽기: 시스템·모듈·스레드·예외 파싱과 앱 코드 진단', async () => {
	const addr = IMG + 0x1a2b3n;
	const b = buildDump({
		time: 1765000003,
		sys: win11,
		modules: mods([{ base: 0x7ffb_5000_0000n, size: 0x40000, path: 'C:\\ProgramData\\obs-studio-hook\\graphics-hook64.dll' }]),
		unloaded: [{ base: 0x7ffb_6000_0000n, size: 0x10000, path: 'C:\\Windows\\System32\\oldplugin.dll' }],
		threads: [
			{ id: 0x1a10, ctx: context('x64', { ip: NT + 0x100n, sp: 0x50000n }) },
			{ id: 0x2b20, ctx: context('x64', { ip: addr, sp: 0x60000n }) }
		],
		threadNames: [[0x2b20, 'worker-io']],
		threadInfo: [
			{ id: 0x1a10, user: 0.5, kernel: 0.1, start: IMG + 0x500n },
			{ id: 0x2b20, user: 2.25, kernel: 0.5, start: IMG + 0x600n }
		],
		exception: { threadId: 0x2b20, code: 0xc0000005, address: addr, params: [0n, 0x18n] },
		misc: { pid: 4242, create: 1765000000, user: 3, kernel: 1 },
		memory: [{ start: 0x60000n, bytes: new Uint8Array(0x100) }],
		comment: 'synthetic'
	});
	const d = await parse(b);
	assert.equal(d.sys.os, 'Windows 11');
	assert.equal(d.sys.arch, 'x64');
	assert.equal(d.ptr, 8);
	assert.equal(d.pid, 4242);
	assert.equal(d.time - d.createTime, 3);
	assert.equal(d.full, false);
	assert.deepEqual(d.comments, ['synthetic']);
	assert.deepEqual(
		d.modules.map((m) => [m.name, m.kind]),
		[['demo.exe', 'main'], ['render.dll', 'app'], ['ntdll.dll', 'system'], ['KERNELBASE.dll', 'system'], ['vendorlib.dll', 'other'], ['graphics-hook64.dll', 'other']]
	);
	assert.equal(d.modules[0].version, '2.4.1.7');
	assert.equal(d.modules[0].pdb.file, 'D:\\build\\demo.pdb');
	assert.equal(d.modules[0].pdb.key, '0403020106050807090A0B0C0D0E0F103');
	assert.equal(d.modules[0].symKey, '5F000000100000');
	assert.equal(d.modules[5].role, 'OBS 화면 캡처 훅');
	assert.equal(d.unloaded[0].name, 'oldplugin.dll');
	assert.equal(d.threads[1].name, 'worker-io');
	assert.equal(d.threads[1].userSec, 2.25);
	assert.equal(d.threads[1].start, IMG + 0x600n);
	assert.equal(d.exception.code, 0xc0000005);
	assert.equal(d.exception.ctx.ip, addr);
	assert.equal(D.where(d, addr), 'demo.exe+0x1a2b3');
	assert.equal(D.where(d, 0x1234n), '0x0000000000001234');

	const r = D.analyzeDump(d);
	assert.equal(r.crashThread.id, 0x2b20);
	assert.equal(r.faultModule.name, 'demo.exe');
	assert.equal(r.uptimeSec, 3);
	assert.match(r.headline, /null 포인터 읽기 \(null \+ 0x18\) — demo\.exe\+0x1a2b3/);
	const titles = r.findings.map((f) => f.title);
	assert.match(titles[0], /null 포인터/);
	assert.match(titles[1], /앱 코드\(demo\.exe\)/);
	assert.ok(r.findings[1].facts.some((x) => /demo\.pdb.*040302010605080709/.test(x)));
	assert.ok(titles.some((x) => /시작한 지 3초/.test(x)));
	assert.ok(titles.some((x) => /다른 프로그램이 넣은 DLL 1개/.test(x)));
	assert.ok(titles.some((x) => /언로드된 모듈 1개/.test(x)));
	assert.ok(titles.some((x) => /메모리가 거의 없는 미니덤프/.test(x)));
	const outside = r.findings.find((f) => /폴더 밖에서 들어온 DLL 1개/.test(f.title));
	assert.deepEqual(outside.facts, ['vendorlib.dll 1.0.0.0 (Vendor)']);
	assert.ok(!titles.some((x) => /디버그/.test(x)));

	const s = D.summaryText(d, r);
	assert.match(s, /C:\\Users\\<사용자>\\AppData/);
	assert.doesNotMatch(s, /tester/);
	assert.match(s, /rip=0x7ff61001a2b3/);
	assert.match(s, /\[OS\] Windows 11 \(10\.0\.26100\) x64, CPU 16개/);
	assert.match(D.summaryText(d, r, false), /tester/);
});

t('C++ 예외: 전체 덤프 메모리에서 타입 이름·what() 읽기, KernelBase 는 올린 곳', async () => {
	const ti = new Uint8Array(0x400);
	const v = new DataView(ti.buffer);
	// ThrowInfo @+0x000 (rva 0x1000) → CatchableTypeArray @0x1100 → CatchableType @0x1200·0x1240 → TypeDescriptor @0x1300·0x1340
	v.setInt32(12, 0x1100, true);
	v.setInt32(0x100, 2, true);
	v.setInt32(0x104, 0x1200, true);
	v.setInt32(0x108, 0x1240, true);
	v.setInt32(0x204, 0x1300, true);
	v.setInt32(0x244, 0x1340, true);
	ti.set(new TextEncoder().encode('.?AVruntime_error@std@@\0'), 0x300 + 16);
	ti.set(new TextEncoder().encode('.?AVexception@std@@\0'), 0x340 + 16);
	const heap = new Uint8Array(0x200);
	new DataView(heap.buffer).setBigUint64(8, 0x2000_0100n, true);
	heap.set(new TextEncoder().encode("config: missing key 'port'\0"), 0x100);
	const raise = KB + 0x5a1cn;
	const d = await parse(
		buildDump({
			sys: win11,
			flags: 0x2,
			modules: mods(),
			threads: [{ id: 7 }],
			exception: { threadId: 7, code: 0xe06d7363, address: raise, params: [0x19930520n, 0x2000_0000n, IMG + 0x1000n, IMG] },
			memory64: [
				{ start: IMG + 0x1000n, bytes: ti },
				{ start: 0x2000_0000n, bytes: heap }
			]
		})
	);
	assert.equal(d.full, true);
	assert.deepEqual(d.cpp.types, ['std::runtime_error', 'std::exception']);
	assert.equal(d.cpp.message, "config: missing key 'port'");
	const r = D.analyzeDump(d);
	assert.match(r.findings[0].title, /처리하지 않은 C\+\+ 예외: std::runtime_error/);
	assert.ok(r.findings[0].facts.includes("what(): config: missing key 'port'"));
	assert.match(r.findings[1].title, /KernelBase 는 예외를 올린 곳/);
	assert.ok(!r.findings.some((f) => /미니덤프/.test(f.title)));

	// 미니덤프(메모리 없음)면 읽지 못한다고 알려 줌
	const mini = await parse(buildDump({ sys: win11, modules: mods(), threads: [{ id: 7 }], exception: { threadId: 7, code: 0xe06d7363, address: raise, params: [0x19930520n, 0x2000_0000n, IMG + 0x1000n, IMG] } }));
	assert.deepEqual(mini.cpp.types, []);
	assert.ok(D.analyzeDump(mini).findings[0].facts.some((x) => /전체 덤프면 읽힘/.test(x)));
});

t('x86: fail-fast 7(abort)·C 런타임, 32비트 인자 정리', async () => {
	const ucrt = 0x7700_0000n;
	const d = await parse(
		buildDump({
			sys: { arch: 0, major: 10, minor: 0, build: 19045, productType: 1 },
			modules: [
				{ base: 0x40_0000n, size: 0x10000, path: 'C:\\Tools\\legacy.exe' },
				{ base: ucrt, size: 0x100000, path: 'C:\\Windows\\SysWOW64\\ucrtbase.dll' }
			],
			threads: [{ id: 1, ctx: context('x86', { ip: ucrt + 0x10n, sp: 0x19f000n }) }],
			exception: { threadId: 1, code: 0xc0000409, address: 0xffffffff_7700_1234n, params: [7n] }
		})
	);
	assert.equal(d.ptr, 4);
	assert.equal(d.exception.address, 0x7700_1234n);
	assert.equal(d.threads[0].ctx.ip, ucrt + 0x10n);
	assert.equal(d.threads[0].ctx.list.find(([k]) => k === 'esp')[1], 0x19f000n);
	const r = D.analyzeDump(d);
	assert.match(r.findings[0].title, /fail-fast 종료: abort\(\) 호출/);
	assert.ok(r.findings[0].facts.includes('fail-fast 코드 7 (FAST_FAIL_FATAL_APP_EXIT)'));
	assert.match(r.findings[1].title, /C 런타임\(ucrtbase\.dll\)/);
	assert.equal(D.where(d, 0x7700_1234n), 'ucrtbase.dll+0x1234');
});

t('x86 앱 덤프: 호환 OS 버전, 64비트 Windows 위 32비트, 포인터 값 자체, 디버그 런타임 섞임, 요약은 예외 순간 레지스터', async () => {
	const exe = 'C:\\Program Files (x86)\\Sample\\sample.exe';
	const nt = 0x7770_0000n;
	const bad = 0x0040_1234n;
	const d = await parse(
		buildDump({
			sys: { arch: 0, major: 6, minor: 2, build: 9200, productType: 1, cpus: 4 },
			modules: [
				{ base: 0x40_0000n, size: 0x10000, path: exe, pdb: { file: 'E:\\ci\\sample\\Release\\sample.pdb', guid: new Array(16).fill(0xab), age: 1 } },
				{ base: 0x6000_0000n, size: 0x10000, path: 'C:\\Program Files (x86)\\Sample\\msvcr120.dll' },
				{ base: 0x6100_0000n, size: 0x10000, path: 'C:\\Program Files (x86)\\Sample\\MSVCR120D.dll' },
				{ base: 0x6200_0000n, size: 0x10000, path: 'C:\\Program Files (x86)\\Sample\\store.dll', pdb: { file: 'E:\\ci\\store\\build\\Debug\\store.pdb', guid: new Array(16).fill(0xcd), age: 2 } },
				{ base: 0x6300_0000n, size: 0x10000, path: 'C:\\Program Files\\SecureCo\\Agent\\guard32.dll', version: [1, 2, 0, 0] },
				{ base: 0x6400_0000n, size: 0x10000, path: 'C:\\Windows\\System32\\ucrtbase.dll' },
				{ base: nt, size: 0x100000, path: 'C:\\Windows\\SYSTEM32\\ntdll.dll' }
			],
			threads: [{ id: 5, ctx: context('x86', { ip: nt + 0x940cn, sp: 0x00af_0000n }) }],
			exception: { threadId: 5, code: 0xc0000005, address: bad, params: [0n, 1n], ctx: context('x86', { ip: bad, sp: 0x00af_ce38n, ecx: 1, ebx: 1 }) }
		})
	);
	assert.equal(d.sys.compatVersion, true);
	assert.equal(d.sys.os, 'Windows 8 이후, 실제 버전 모름');
	assert.equal(d.wow64Process, true);
	assert.equal(d.wow64, false);
	const r = D.analyzeDump(d);
	const titles = r.findings.map((f) => f.title);
	assert.equal(titles[0], '잘못된 메모리 접근: 잘못된 포인터 값 0x1 읽기');
	assert.ok(r.findings[0].facts.some((x) => /레지스터 ebx·ecx 가 0x1/.test(x)));
	assert.match(r.findings[0].causes[0], /포인터로 씀/);
	assert.equal(r.findings[0].causes.length, 4);
	assert.equal(r.findings[0].causes.filter((x) => /초기화하지 않은 포인터/.test(x)).length, 1);
	assert.ok(titles.includes('OS 버전 6.2.9200 은 실제 버전이 아닐 수 있음'));
	assert.ok(!titles.some((x) => /지원이 끝난/.test(x)));
	const dbg = r.findings.find((f) => /디버그 빌드 DLL·디버그 런타임/.test(f.title));
	assert.ok(dbg.facts.some((x) => /^디버그 런타임 MSVCR120D\.dll/.test(x)));
	assert.ok(dbg.facts.some((x) => /^store\.dll: PDB 경로가 Debug/.test(x)));
	assert.ok(dbg.facts.includes('짝이 되는 릴리스 런타임도 함께 로드됨: msvcr120.dll'));
	assert.ok(!dbg.facts.some((x) => /sample\.exe/.test(x)));
	const outside = r.findings.find((f) => /폴더 밖에서 들어온 DLL/.test(f.title));
	assert.deepEqual(outside.facts, ['guard32.dll 1.2.0.0 (SecureCo)']);
	const s = D.summaryText(d, r);
	assert.match(s, /eip=0x401234/);
	assert.doesNotMatch(s, /eip=0x7770940c/);
	assert.match(s, /x86 \(64비트 Windows 위 32비트 프로세스\)/);

	// 레지스터가 0 이고 대상이 작은 값이면 그대로 null + 오프셋
	assert.match(D.codeFinding(0xc0000005, [0n, 0x1n], bad, 4, { ip: bad, sp: 0n, list: [['ecx', 0n]] }).title, /null 포인터 읽기 \(null \+ 0x1\)/);
});

const stackBytes = (size, words, ptr = 4) => {
	const b = new Uint8Array(size);
	const v = new DataView(b.buffer);
	for (const [off, val] of words) ptr === 4 ? v.setUint32(off, Number(val), true) : v.setBigUint64(off, val, true);
	return b;
};

t('호출 스택 추정 x86: EBP 체인과 스캔, 첫 앱 코드를 진단에, 모듈 헤더 영역은 빼기', async () => {
	const S = 0x00af_0000n;
	const app = 0x40_0000n;
	const kb = 0x7600_0000n;
	const nt = 0x7700_0000n;
	const stack = stackBytes(0x1000, [
		[0x104, app + 0x12345n], // esp~ebp 사이 찌꺼기 → 스캔
		[0x110, 0x12345678n],
		[0x120, S + 0x200n], [0x124, app + 0x1500n],
		[0x200, S + 0x300n], [0x204, nt + 0x1234n],
		[0x300, 0n], [0x304, app + 0x5000n],
		[0x400, app + 0x6000n], // 체인 끝 뒤 → 스캔
		[0x404, app + 0x10n] // PE 헤더 영역 → 무시
	]);
	const raise = kb + 0x5a1cn;
	const d = await parse(
		buildDump({
			sys: { arch: 0, major: 10, minor: 0, build: 19045 },
			modules: [
				{ base: app, size: 0x100000, path: 'C:\\Program Files (x86)\\Sample\\sample.exe' },
				{ base: kb, size: 0x100000, path: 'C:\\Windows\\System32\\KERNELBASE.dll' },
				{ base: nt, size: 0x100000, path: 'C:\\Windows\\System32\\ntdll.dll' }
			],
			threads: [{ id: 3, ctx: context('x86', { ip: nt + 0x10n, sp: S + 0x80n }), stack: { start: S, bytes: stack } }],
			exception: { threadId: 3, code: 0xe06d7363, address: raise, params: [0x19930520n, 0x1000n, 0x2000n], ctx: context('x86', { ip: raise, sp: S + 0x100n, fp: S + 0x120n }) }
		})
	);
	assert.equal(d.threads[0].stackRva > 0, true);
	assert.equal(d.crashStackThread, 3);
	assert.deepEqual(
		d.crashStack.map((f) => [D.where(d, f.addr), f.how]),
		[
			['KERNELBASE.dll+0x5a1c', 'ip'],
			['sample.exe+0x12345', 'scan'],
			['sample.exe+0x1500', 'ebp'],
			['ntdll.dll+0x1234', 'ebp'],
			['sample.exe+0x5000', 'ebp'],
			['sample.exe+0x6000', 'scan']
		]
	);
	assert.equal(d.crashStack[2].sp, S + 0x124n);
	const r = D.analyzeDump(d);
	const kbf = r.findings.find((f) => /KernelBase 는 예외를 올린 곳/.test(f.title));
	assert.ok(kbf.facts.includes('스택에서 찾은 첫 앱·외부 코드: sample.exe+0x1500 (EBP 체인)'));

	// 다른 스레드도 따로 풀 수 있고, 스택 메모리가 없으면 현재 위치만
	const again = await D.walkStack(D.bytesSource(buildDump({ sys: { arch: 0 }, modules: [{ base: app, size: 0x100000, path: 'C:\\a\\sample.exe' }], threads: [{ id: 9, ctx: context('x86', { ip: app + 0x2000n }) }] })), d, { ...d.threads[0], stackSize: 0, stackRva: 0 });
	assert.equal(again.length, 1);
});

t('호출 스택 추정 x64: 스캔만, 후보 수 제한', async () => {
	const S = 0x0000_00e1_0000_0000n;
	const words = [];
	for (let i = 0; i < 40; i++) words.push([0x100 + i * 16, IMG + 0x2000n + BigInt(i * 0x10)]);
	words.push([0x10, IMG + 0x9999n]); // sp 아래 → 안 봄
	const d = await parse(
		buildDump({
			sys: win11,
			modules: mods(),
			threads: [{ id: 1, ctx: context('x64', { ip: IMG + 0x1000n, sp: S + 0x80n }), stack: { start: S, bytes: stackBytes(0x2000, words, 8) } }]
		})
	);
	assert.equal(d.exception, undefined);
	assert.equal(d.crashStack[0].how, 'ip');
	assert.ok(d.crashStack.slice(1).every((f) => f.how === 'scan'));
	assert.equal(d.crashStack.length, 25);
	assert.equal(D.where(d, d.crashStack[1].addr), 'demo.exe+0x2000');
	assert.ok(!d.crashStack.some((f) => f.addr === IMG + 0x9999n));
	assert.match(D.summaryText(d, D.analyzeDump(d)), /\[호출 스택 추정\] 스레드 1 \(스캔 후보 \d+개 생략\) — 64비트 미니덤프에 모듈 코드가 없어 스캔만|\[호출 스택 추정\] 스레드 1 — 64비트 미니덤프에 모듈 코드가 없어 스캔만/);
});

const MAP = ` demo

 Timestamp is 5f000000 (Mon Jul  6 12:00:00 2020)

 Preferred load address is 00400000

 Start         Length     Name                   Class
 0001:00000000 00010000H .text                   CODE

  Address         Publics by Value              Rva+Base       Lib:Object

 0000:00000000       ___ImageBase               00400000     <linker-defined>
 0001:00000000       ?Init@CFoo@app@@QAEXXZ     00401000 f   foo.obj
 0001:00000500       ??0CFoo@app@@QAE@XZ        00401500 f   foo.obj
 0001:00004000       _WinMain@16                00405000 f   main.obj

 entry point at        0001:00004000

 Static symbols

 0001:00005f00       _helper                    00406000 f   util.obj
`;

t('.map 파일: 함수 이름 붙이기·이름 풀기·빌드 맞는지', async () => {
	const m = D.parseMap(MAP.replace(/\n/g, '\r\n'));
	assert.equal(m.name, 'demo');
	assert.equal(m.timestamp, 0x5f000000);
	assert.equal(m.base, 0x400000n);
	assert.deepEqual(m.syms.map((x) => [x.rva, x.name]), [[0x1000, 'app::CFoo::Init'], [0x1500, 'app::CFoo::CFoo'], [0x5000, 'WinMain'], [0x6000, 'helper']]);
	assert.equal(D.parseMap('hello'), undefined);

	const app = 0x40_0000n;
	const d = await parse(buildDump({ sys: { arch: 0 }, modules: [{ base: app, size: 0x100000, path: 'C:\\x\\demo.exe' }, { base: 0x7700_0000n, size: 0x1000, path: 'C:\\Windows\\System32\\ntdll.dll' }], threads: [{ id: 1 }] }));
	assert.equal(D.mapModule(d, m).name, 'demo.exe');
	assert.equal(D.symbolize(d, [m], app + 0x1520n), 'demo.exe!app::CFoo::CFoo+0x20');
	assert.equal(D.symbolize(d, [m], app + 0x6000n), 'demo.exe!helper+0x0');
	assert.equal(D.symbolize(d, [m], app + 0x800n), undefined); // 첫 함수 앞
	assert.equal(D.symbolize(d, [m], 0x7700_0010n), undefined); // .map 없는 모듈
	assert.equal(D.symbolize(d, [], app + 0x1520n), undefined);
	// 이름이 달라도 타임스탬프가 같으면 그 모듈
	assert.equal(D.mapModule(d, { ...m, name: 'renamed' }).name, 'demo.exe');
	assert.equal(D.mapModule(d, { ...m, name: 'renamed', timestamp: 1 }), undefined);

	assert.equal(D.undecorate('??1CFoo@@UAE@XZ'), 'CFoo::~CFoo');
	assert.equal(D.undecorate('??_GCFoo@@UAEPAXI@Z'), '??_GCFoo@@UAEPAXI@Z');
	assert.equal(D.undecorate('_purecall'), '_purecall');
	assert.equal(D.undecorate('_purecall', true), 'purecall');
	assert.equal(D.undecorate('@fast@8', true), 'fast');
});

t('공유용 요약에 호출 스택 (.map 이름 포함)', async () => {
	const S = 0x00af_0000n;
	const app = 0x40_0000n;
	const stack = stackBytes(0x400, [[0x120, 0n], [0x124, app + 0x1520n]]);
	const d = await parse(
		buildDump({
			sys: { arch: 0 },
			modules: [{ base: app, size: 0x100000, path: 'C:\\x\\demo.exe' }],
			threads: [{ id: 2, stack: { start: S, bytes: stack } }],
			exception: { threadId: 2, code: 0xc0000005, address: app + 0x1010n, params: [0n, 0n], ctx: context('x86', { ip: app + 0x1010n, sp: S + 0x100n, fp: S + 0x120n }) }
		})
	);
	const r = D.analyzeDump(d);
	const s = D.summaryText(d, r, true, [D.parseMap(MAP)]);
	assert.match(s, /\[호출 스택 추정\] 스레드 2\n  #0 demo\.exe!app::CFoo::Init\+0x10  \(예외·현재 위치\)\n  #1 demo\.exe!app::CFoo::CFoo\+0x20  \(EBP 체인\)/);
	assert.match(D.summaryText(d, r), /#1 demo\.exe\+0x1520  \(EBP 체인\)/);
});

const GUID = Array.from({ length: 16 }, (_, i) => i + 1); // mods() 의 demo.exe 와 같은 빌드
const GUID_TEXT = '0403020106050807090A0B0C0D0E0F10';

t('PDB 읽기: 공개 심볼·함수 심볼, 섹션으로 RVA 계산, GUID+Age 로 모듈 맞추기', async () => {
	const many = Array.from({ length: 60 }, (_, i) => ({ seg: 1, off: 0x3000 + i * 0x40, name: `?Step${i}@Worker@demo@@QEAAXXZ` }));
	const pdb = buildPdb({
		guid: GUID,
		age: 3,
		sections: [{ va: 0x1000, exec: true }, { va: 0x80000, exec: false }],
		publics: [{ seg: 1, off: 0x0, name: '?Init@CFoo@app@@QEAAXXZ' }, { seg: 1, off: 0x500, name: 'WinMain' }, { seg: 2, off: 0x10, name: '?g_count@@3HA' }, { seg: 1, off: 0x900, name: '?Run@App@@QEAAXXZ' }, ...many],
		procs: [{ seg: 1, off: 0x900, name: 'App::Run' }, { seg: 1, off: 0xa00, name: 'helper_static', kind: 0x110f }]
	});
	assert.ok(pdb.length > 512 * 8); // 여러 블록, 거꾸로 배치
	const p = await parsePdb(D.bytesSource(pdb), 'C:\\sym\\demo.pdb');
	assert.equal(p.kind, 'pdb');
	assert.equal(p.name, 'demo');
	assert.equal(p.guid, GUID_TEXT);
	assert.equal(p.age, 3);
	assert.equal(p.machine, 0x8664);
	assert.equal(p.procs, true);
	assert.deepEqual(
		p.syms.slice(0, 4).map((x) => [x.rva, x.name]),
		[[0x1000, 'app::CFoo::Init'], [0x1500, 'WinMain'], [0x1900, 'App::Run'], [0x1a00, 'helper_static']]
	);
	assert.equal(p.syms.length, 4 + 60); // 데이터 섹션의 g_count 는 뺌
	assert.equal(p.syms.at(-1).name, 'demo::Worker::Step59');

	const d = await parse(buildDump({ sys: win11, modules: mods(), threads: [{ id: 1 }], exception: { threadId: 1, code: 0xc0000005, address: IMG + 0x1910n, params: [0n, 0n] } }));
	const demo = d.modules[0];
	assert.equal(demo.pdb.guid, GUID_TEXT);
	assert.equal(D.mapModule(d, p), demo);
	assert.equal(D.pdbMatch(demo, p), 'ok');
	assert.equal(D.symbolize(d, [p], IMG + 0x1910n), 'demo.exe!App::Run+0x10');
	assert.equal(D.symbolize(d, [p], IMG + 0x1a08n), 'demo.exe!helper_static+0x8');

	// Age 만 다름: 이름은 붙이되 경고
	const pa = await parsePdb(D.bytesSource(buildPdb({ guid: GUID, age: 4, dbiAge: 4, publics: [{ seg: 1, off: 0, name: 'main' }] })), 'demo.pdb');
	assert.equal(D.pdbMatch(demo, pa), 'age');
	assert.equal(D.symbolize(d, [pa], IMG + 0x1004n), 'demo.exe!main+0x4');
	// GUID 다름: 이름(demo.pdb)으로 모듈은 찾지만 이름을 붙이지 않음
	const pg = await parsePdb(D.bytesSource(buildPdb({ guid: new Array(16).fill(0x77), publics: [{ seg: 1, off: 0, name: 'main' }] })), 'demo.pdb');
	assert.equal(D.mapModule(d, pg), demo);
	assert.equal(D.pdbMatch(demo, pg), 'guid');
	assert.equal(D.symbolize(d, [pg], IMG + 0x1004n), undefined);
	// 같은 모듈에 .map 과 맞는 PDB 가 있으면 PDB 먼저
	assert.equal(D.symbolize(d, [D.parseMap(MAP), p], IMG + 0x1910n), 'demo.exe!App::Run+0x10');

	// x86 공개 심볼 이름 풀기
	const p86 = await parsePdb(D.bytesSource(buildPdb({ guid: GUID, machine: 0x14c, publics: [{ seg: 1, off: 0, name: '_WinMain@16' }, { seg: 1, off: 0x10, name: '?Init@CFoo@@QAEXXZ' }] })));
	assert.deepEqual(p86.syms.map((x) => x.name), ['WinMain', 'CFoo::Init']);

	// 형식이 다른 파일
	await assert.rejects(parsePdb(D.bytesSource(new TextEncoder().encode('BSJB' + '\0'.repeat(60)))), /포터블 PDB/);
	await assert.rejects(parsePdb(D.bytesSource(new Uint8Array(64))), /MSVC PDB\(MSF 7\.00\) 파일이 아닙니다/);
	await assert.rejects(parsePdb(D.bytesSource(buildPdb({ guid: GUID }))), /함수 심볼이 없습니다/);
});

t('호출 스택 추정: UTF-16 글자 조각은 버리고, 큰 틈의 스캔 후보가 긴 EBP 체인을 자르지 않음, 스레드별 첫 앱 코드', async () => {
	const S = 0x00af_0000n;
	const app = 0x19_0000n; // 낮은 주소에 로드된 exe: UTF-16 글자 쌍(0x00XX00YY)이 범위 안에 들어옴
	const nt = 0x7700_0000n;
	const words = [[0x110, S + 0x2000n], [0x114, app + 0x5000n]];
	for (let i = 0; i < 30; i++) words.push([0x200 + i * 4, 0x0032_002fn + BigInt(i % 10)]); // "/2" "02" ... 문자열
	for (let i = 0; i < 10; i++) words.push([0x400 + i * 4, app + 0x7000n + BigInt(i * 0x10)]);
	for (let i = 0; i < 50; i++) {
		const bp = 0x2000 + i * 0x20;
		words.push([bp, i < 49 ? S + BigInt(bp + 0x20) : 0n], [bp + 4, app + 0x9000n + BigInt(i * 0x10)]);
	}
	const d = await parse(
		buildDump({
			sys: { arch: 0 },
			modules: [
				{ base: app, size: 0x260000, path: 'C:\\Program Files (x86)\\Sample\\sample.exe' },
				{ base: nt, size: 0x100000, path: 'C:\\Windows\\System32\\ntdll.dll' }
			],
			threads: [
				{ id: 1, ctx: context('x86', { ip: nt + 0x10n, sp: S + 0x100n, fp: S + 0x110n }), stack: { start: S, bytes: stackBytes(0x4000, words) } },
				{ id: 2, ctx: context('x86', { ip: nt + 0x20n }) }
			]
		})
	);
	const st = d.crashStack;
	assert.equal(d.crashStackThread, 1);
	assert.ok(!st.some((f) => f.how === 'scan' && (f.addr & 0xff00ff00n) === 0n), '글자 조각이 후보에 들어감');
	assert.equal(st.filter((f) => f.how === 'scan').length, 4);
	assert.equal(st.filter((f) => f.how === 'ebp').length, 51);
	assert.equal(D.where(d, st.at(-1).addr), 'sample.exe+0x9310');
	assert.equal(D.where(d, d.threads[0].firstOwn.addr), 'sample.exe+0x5000');
	assert.equal(d.threads[0].firstOwn.how, 'ebp');
	assert.equal(d.threads[1].firstOwn, undefined);
});

t('호출 스택 보기: 체인이 길면 첫 틈의 스캔 후보만, 같은 주소 되풀이는 한 번, 모두 보기', async () => {
	const F = (addr, how) => ({ addr, how });
	const list = [F(1n, 'ip'), F(0xan, 'scan'), F(2n, 'ebp'), F(0xbn, 'scan'), F(0xcn, 'scan'), F(3n, 'ebp'), F(0xan, 'scan'), F(4n, 'ebp'), F(0xdn, 'scan')];
	const v = D.visibleFrames(list);
	assert.deepEqual(v.shown.map((x) => x.i), [0, 1, 2, 5, 7]);
	assert.equal(v.hidden, 4);
	assert.equal(D.visibleFrames(list, true).shown.length, 9);
	assert.equal(D.visibleFrames(list, true).hidden, 0);
	// 체인이 짧으면(스캔이 주된 근거) 다 보이되 같은 주소는 한 번
	const short = [F(1n, 'ip'), F(0xan, 'scan'), F(0xan, 'scan'), F(2n, 'ebp'), F(0xbn, 'scan')];
	assert.deepEqual(D.visibleFrames(short).shown.map((x) => x.i), [0, 1, 3, 4]);

	// 공유용 요약도 같은 기준
	const S = 0x00af_0000n;
	const app = 0x40_0000n;
	const words = [[0x104, app + 0x7000n], [0x110, S + 0x200n], [0x114, app + 0x1100n], [0x150, app + 0x8000n], [0x200, S + 0x300n], [0x204, app + 0x1200n], [0x300, 0n], [0x304, app + 0x1300n]];
	const d = await parse(
		buildDump({
			sys: { arch: 0 },
			modules: [{ base: app, size: 0x100000, path: 'C:\\x\\demo.exe' }],
			threads: [{ id: 2, stack: { start: S, bytes: stackBytes(0x400, words) } }],
			exception: { threadId: 2, code: 0xc0000005, address: app + 0x1010n, params: [0n, 0n], ctx: context('x86', { ip: app + 0x1010n, sp: S + 0x100n, fp: S + 0x110n }) }
		})
	);
	assert.deepEqual(d.crashStack.map((f) => f.how), ['ip', 'scan', 'ebp', 'scan', 'ebp', 'ebp']);
	const s = D.summaryText(d, D.analyzeDump(d));
	assert.match(s, /\[호출 스택 추정\] 스레드 2 \(스캔 후보 1개 생략\)/);
	assert.match(s, /#1 demo\.exe\+0x7000/);
	assert.doesNotMatch(s, /demo\.exe\+0x8000/);
});

t('PDB 빌드 경로 가리기: 진단·요약의 PDB 경로를 파일 이름만 남기고, 폴더 없는 이름은 그대로', async () => {
	const S = 0x00af_0000n;
	const app = 0x40_0000n;
	const d = await parse(
		buildDump({
			sys: { arch: 0 },
			modules: [
				{ base: app, size: 0x100000, path: 'C:\\Users\\tester\\Sample\\sample.exe', pdb: { file: 'E:\\ci\\sample\\build\\Release\\sample.pdb', guid: new Array(16).fill(0xab), age: 1 } },
				{ base: 0x6000_0000n, size: 0x10000, path: 'C:\\Users\\tester\\Sample\\store.dll', pdb: { file: 'F:\\work\\store\\build\\Debug\\store.pdb', guid: new Array(16).fill(0xcd), age: 2 } },
				{ base: 0x6100_0000n, size: 0x10000, path: 'C:\\Users\\tester\\Sample\\msvcr120.dll', pdb: { file: 'msvcr120.i386.pdb', guid: new Array(16).fill(0xef), age: 1 } }
			],
			threads: [{ id: 1, stack: { start: S, bytes: new Uint8Array(0x100) } }],
			exception: { threadId: 1, code: 0xc0000005, address: app + 0x1234n, params: [0n, 0n] }
		})
	);
	const bm = D.buildPathMasker(d);
	assert.equal(bm('필요한 PDB: E:\\ci\\sample\\build\\Release\\sample.pdb (GUID+Age X)'), '필요한 PDB: <빌드 경로>\\sample.pdb (GUID+Age X)');
	assert.equal(bm('msvcr120.i386.pdb'), 'msvcr120.i386.pdb');
	assert.equal(bm('관계없는 글'), '관계없는 글');

	const r = D.analyzeDump(d);
	const plain = D.summaryText(d, r);
	assert.match(plain, /E:\\ci\\sample/);
	assert.match(plain, /F:\\work\\store/);
	const masked = D.summaryText(d, r, true, [], true);
	assert.doesNotMatch(masked, /E:\\ci|F:\\work/);
	assert.match(masked, /필요한 PDB: <빌드 경로>\\sample\.pdb \(GUID\+Age ABABABAB/);
	assert.match(masked, /store\.dll: PDB 경로가 Debug 빌드 \(<빌드 경로>\\store\.pdb\)/);
	assert.match(masked, /C:\\Users\\<사용자>\\Sample/);
	// 사용자 이름 가리기와 따로 켜고 끔
	assert.match(D.summaryText(d, r, false, [], true), /C:\\Users\\tester/);
});

t('스캔 후보: 하위 16비트가 0 인 딱 떨어지는 값은 버림 (낮은 주소 exe 범위의 크기·플래그)', async () => {
	const S = 0x00af_0000n;
	const app = 0x19_0000n;
	const nt = 0x7700_0000n;
	const round = 0x0030_0000n; // app+0x170000: 모듈 범위 안이지만 반환 주소가 아님
	const mk = (words) =>
		parse(
			buildDump({
				sys: { arch: 0 },
				modules: [
					{ base: app, size: 0x260000, path: 'C:\\Program Files (x86)\\Sample\\sample.exe' },
					{ base: nt, size: 0x100000, path: 'C:\\Windows\\System32\\ntdll.dll' }
				],
				threads: [{ id: 1, ctx: context('x86', { ip: nt + 0x10n, sp: S + 0x100n }), stack: { start: S, bytes: stackBytes(0x400, words) } }]
			})
		);
	const onlyRound = await mk([[0x104, round], [0x140, round]]);
	assert.equal(onlyRound.crashStack.length, 1);
	assert.equal(onlyRound.threads[0].firstOwn, undefined);
	const withReal = await mk([[0x104, round], [0x140, app + 0x1234n]]);
	assert.deepEqual(withReal.crashStack.map((f) => D.where(withReal, f.addr)), ['ntdll.dll+0x10', 'sample.exe+0x1234']);
	assert.equal(D.where(withReal, withReal.threads[0].firstOwn.addr), 'sample.exe+0x1234');
});

t('모듈 구분: 같은 설치 루트·같은 제품 버전은 앱, Common Files 는 공용, null this 힌트, 원인 중복 없음', async () => {
	const root = 'C:\\Program Files\\Contoso Suite\\root';
	const sharedBase = 0x7ff9_a000_0000n;
	const ed = 0x7ff9_b000_0000n;
	const d = await parse(
		buildDump({
			sys: win11,
			modules: [
				{ base: 0x7ff7_0000_0000n, size: 0x100000, path: `${root}\\Suite16\\MAILER.EXE`, version: [16, 0, 30000, 20100] },
				{ base: ed, size: 0x100000, path: `${root}\\vfs\\ProgramFilesCommonX64\\Contoso Shared\\Suite16\\EDITCTL.DLL`, version: [16, 0, 30000, 20050] },
				{ base: sharedBase, size: 0x100000, path: 'C:\\Program Files\\Common Files\\Contoso Shared\\Suite16\\core.dll' },
				{ base: 0x7ff9_c000_0000n, size: 0x100000, path: '\\\\?\\C:\\Program Files\\Common Files\\SYSTEM\\MAPI\\mapi32.dll' },
				{ base: 0x7ff9_d000_0000n, size: 0x100000, path: 'C:\\Users\\tester\\AppData\\Local\\Contoso\\Addin\\addin.dll', version: [16, 0, 30000, 1] },
				{ base: 0x7ff9_e000_0000n, size: 0x100000, path: 'C:\\Program Files (x86)\\SecureCo\\x64\\guard.dll', version: [21, 1, 0, 0] },
				{ base: 0x7ff9_f000_0000n, size: 0x100000, path: '\\\\?\\C:\\Windows\\System32\\ntdll.dll', version: [10, 0, 26100, 1] }
			],
			threads: [{ id: 1 }],
			exception: { threadId: 1, code: 0xc0000005, address: ed + 0x2f189n, params: [0n, 0n] }
		})
	);
	assert.deepEqual(
		d.modules.map((m) => [m.name, m.kind]),
		[['MAILER.EXE', 'main'], ['EDITCTL.DLL', 'app'], ['core.dll', 'shared'], ['mapi32.dll', 'shared'], ['addin.dll', 'app'], ['guard.dll', 'other'], ['ntdll.dll', 'system']]
	);
	assert.equal(D.installRoot(`${root}\\Suite16\\MAILER.EXE`), 'c:\\program files\\contoso suite');
	assert.equal(D.installRoot('C:\\Program Files\\WindowsApps\\Contoso.App_1.0_x64\\app.exe'), 'c:\\program files\\windowsapps\\contoso.app_1.0_x64');
	assert.equal(D.installRoot('C:\\Tools\\app.exe'), undefined);
	// Windows 버전(10.0.x)이 같다고 앱으로 보지 않음
	assert.equal(D.classify('D:\\x\\y.dll', { path: 'C:\\Windows\\notepad.exe', version: '10.0.26100.1' }, '10.0.26100.5'), 'other');

	const r = D.analyzeDump(d);
	assert.match(r.findings[0].title, /null 포인터 읽기$/);
	assert.ok(r.findings[0].facts.some((x) => /^rcx\(첫 인자, C\+\+ 멤버 함수면 this\)가 0/.test(x)));
	assert.equal(r.findings[0].causes.length, 4);
	assert.ok(!r.findings[0].causes.some((x) => /null 이나 해제된 객체|배열·버퍼 범위/.test(x)));
	assert.match(r.findings[1].title, /앱 코드\(EDITCTL\.DLL\)/);
	const outside = r.findings.find((f) => /폴더 밖에서 들어온 DLL/.test(f.title));
	assert.deepEqual(outside.facts, ['guard.dll 21.1.0.0 (SecureCo)']);

	const mods = D.summaryText(d, r).split('\n[앱·외부 모듈]\n')[1].split('\n');
	assert.deepEqual(
		mods.map((x) => x.trim().replace(/^(\[[^\]]+\] \S+).*/, '$1')),
		['[앱·예외] EDITCTL.DLL', '[외부] guard.dll', '[공용] core.dll', '[공용] mapi32.dll', '[실행 파일] MAILER.EXE', '[앱] addin.dll']
	);

	// 64비트 미니덤프에 모듈 코드가 없으면 스캔만 가능
	assert.equal(D.scanOnly64(d), true);
	const tri = await parse(buildDump({ sys: win11, flags: 0x200121, modules: [{ base: 0x7ff7_0000_0000n, size: 0x1000, path: 'C:\\a\\b.exe' }], threads: [{ id: 1 }] }));
	assert.deepEqual(tri.flagNames, ['WithDataSegs', 'WithUnloadedModules', 'WithProcessThreadData', 'WithAvxXStateContext']);
	assert.equal(D.scanOnly64(tri), true);
	const code = await parse(buildDump({ sys: win11, flags: 0x2000, modules: [{ base: 0x7ff7_0000_0000n, size: 0x1000, path: 'C:\\a\\b.exe' }], threads: [{ id: 1 }] }));
	assert.equal(D.scanOnly64(code), false);

	const sh = D.analyzeDump(await parse(buildDump({ sys: win11, modules: d.modules.map((m) => ({ base: m.base, size: m.size, path: m.path })), threads: [{ id: 1 }], exception: { threadId: 1, code: 0xc0000005, address: sharedBase + 0x10n, params: [0n, 0x5000n] } })));
	assert.match(sh.findings[1].title, /공용 구성 요소\(core\.dll\)/);
});

t('예외 없는 덤프(멈춤): CPU 많이 쓴 스레드, WOW64 로 찍은 32비트 프로세스, 핸들 많음', async () => {
	const d = await parse(
		buildDump({
			sys: win11,
			modules: mods([
				{ base: 0x7ffb_7000_0000n, size: 0x10000, path: 'C:\\Windows\\System32\\wow64.dll' },
				{ base: 0x7ffb_7100_0000n, size: 0x10000, path: 'C:\\Windows\\System32\\wow64cpu.dll' }
			]),
			threads: [
				{ id: 10, ctx: context('x64', { ip: NT + 0x20n }) },
				{ id: 11, ctx: context('x64', { ip: IMG + 0x2000n }) }
			],
			threadInfo: [
				{ id: 10, user: 0.2, kernel: 0.1 },
				{ id: 11, user: 95.5, kernel: 3 }
			],
			handles: [...Array(9000).fill('Event'), ...Array(1200).fill('File'), 'Key']
		})
	);
	assert.equal(d.exception, undefined);
	assert.equal(d.wow64, true);
	assert.equal(d.handles.total, 10201);
	assert.deepEqual(d.handles.byType[0], ['Event', 9000]);
	const r = D.analyzeDump(d);
	assert.match(r.headline, /예외 정보 없음/);
	assert.ok(r.findings[0].facts.some((x) => /스레드 11: 사용자 95\.5초.*demo\.exe\+0x2000/.test(x)));
	assert.ok(!r.findings[0].facts.some((x) => /스레드 10:/.test(x)));
	assert.ok(r.findings.some((f) => /64비트 도구로 덤프/.test(f.title)));
	assert.ok(r.findings.some((f) => /핸들이 10,201개/.test(f.title)));
});

t('접근 위반 세부: 언로드된 DLL 로 점프, 비정규 주소, 외부·그래픽 드라이버 모듈', async () => {
	const gone = 0x7ffb_6000_0000n;
	const d = await parse(
		buildDump({
			sys: win11,
			modules: mods(),
			unloaded: [{ base: gone, size: 0x10000, path: 'C:\\Users\\tester\\plugins\\old.dll' }],
			threads: [{ id: 1 }],
			exception: { threadId: 1, code: 0xc0000005, address: gone + 0x40n, params: [8n, gone + 0x40n] }
		})
	);
	const r = D.analyzeDump(d);
	assert.match(r.findings[0].title, /실행할 수 없는 곳으로 점프/);
	assert.ok(r.findings.some((f) => /이미 언로드된 DLL\(old\.dll\)/.test(f.title)));
	assert.ok(!r.findings.some((f) => /언로드된 모듈 1개/.test(f.title)));
	assert.equal(D.where(d, gone + 0x40n), 'old.dll (언로드됨)+0x40');

	const nc = D.codeFinding(0xc0000005, [0n, 0xffffffffffffffffn]);
	assert.match(nc.title, /비정규|정규 주소가 아님/);
	const freed = D.codeFinding(0xc0000005, [1n, 0xfeeefeeen]);
	assert.match(freed.causes[0], /해제된 힙/);

	const ext = D.analyzeDump(await parse(buildDump({ sys: win11, modules: mods(), threads: [{ id: 1 }], exception: { threadId: 1, code: 0xc0000005, address: 0x7ffb_4000_0100n, params: [0n, 0x5000n] } })));
	assert.match(ext.findings[1].title, /외부 모듈\(vendorlib\.dll\)/);
	const gpuMods = mods([{ base: 0x7ffb_8000_0000n, size: 0x100000, path: 'C:\\Windows\\System32\\DriverStore\\FileRepository\\nv_dispi.inf_amd64\\nvwgf2umx.dll' }]);
	const gpu = D.analyzeDump(await parse(buildDump({ sys: win11, modules: gpuMods, threads: [{ id: 1 }], exception: { threadId: 1, code: 0xc0000005, address: 0x7ffb_8000_0100n, params: [0n, 0x5000n] } })));
	assert.match(gpu.findings[1].title, /그래픽 드라이버\(nvwgf2umx\.dll\)/);
});

t('기타 코드: 스택 넘침·힙 손상·.NET·브레이크포인트·모르는 코드', () => {
	assert.match(D.codeFinding(0xc00000fd).title, /스택 넘침/);
	assert.ok(D.codeFinding(0xc0000374).checks.some((c) => /gflags/.test(c.cmd)));
	assert.ok(D.codeFinding(0xe0434352).checks.some((c) => /dotnet-dump/.test(c.cmd)));
	assert.equal(D.codeFinding(0x80000003).level, 'warning');
	assert.match(D.codeFinding(0xc0000006, [0n, 0x1000n, 0xc0000185n]).facts[1], /c0000185/);
	const u = D.codeFinding(0xe0001234);
	assert.match(u.facts[0], /알려지지 않은 코드/);
	assert.ok(u.causes.some((x) => /RaiseException/.test(x)));
	assert.equal(D.demangleType('.?AVbad_alloc@std@@'), 'std::bad_alloc');
	assert.equal(D.demangleType('.?AUParseError@cfg@app@@'), 'app::cfg::ParseError');
	assert.equal(D.demangleType('.H'), 'int');
	assert.equal(D.demangleType('.PEBD'), 'const char *');
});

t('파일 형식 판별·잘린 파일·Blob 으로 읽기', async () => {
	const b = buildDump({ sys: win11, modules: mods(), threads: [{ id: 1 }] });
	assert.ok(D.isMinidump(b));
	assert.ok(!D.isKernelDump(b));
	await assert.rejects(D.parseMinidump(D.bytesSource(new Uint8Array(64))), /minidump/);
	await assert.rejects(D.parseMinidump(D.bytesSource(b.subarray(0, 40))), /잘린 파일/);
	const viaBlob = await D.parseMinidump(D.blobSource(new Blob([b])));
	assert.equal(viaBlob.modules.length, 5);
});

t('커널 덤프(블루스크린): 버그체크·인자 풀이', async () => {
	const b = buildKernelDump({ bugcheck: 0x3b, params: [0xc0000005n, 0xfffff80512345678n, 0xffffa00011112222n, 0n] });
	assert.ok(D.isKernelDump(b) && !D.isMinidump(b));
	const k = await D.parseKernelDump(D.bytesSource(b));
	assert.equal(k.bits, 64);
	assert.equal(k.bugcheck, 0x3b);
	assert.equal(k.build, 26100);
	assert.equal(k.dumpType, 4);
	assert.ok(k.time > Date.UTC(2025, 0, 1));
	const a = D.analyzeKernel(k);
	assert.match(a.headline, /0x0000003b SYSTEM_SERVICE_EXCEPTION/);
	assert.ok(a.findings[0].facts.some((x) => /커널 예외 코드 0xc0000005 \(STATUS_ACCESS_VIOLATION\)/.test(x)));
	assert.ok(a.findings[0].facts.some((x) => /작은 메모리 덤프/.test(x)));
	// 0x1000007E 처럼 0x10000000 을 더한 변형
	const v = D.analyzeKernel(await D.parseKernelDump(D.bytesSource(buildKernelDump({ bugcheck: 0x1000007e }))));
	assert.match(v.findings[0].title, /SYSTEM_THREAD_EXCEPTION_NOT_HANDLED/);
	const d1 = D.analyzeKernel(await D.parseKernelDump(D.bytesSource(buildKernelDump({ bugcheck: 0xd1, params: [0x10n, 2n, 1n, 0xfffff80500001000n] }))));
	assert.ok(d1.findings[0].facts.some((x) => /IRQL 2, 쓰기/.test(x)));
	await assert.rejects(D.parseKernelDump(D.bytesSource(new Uint8Array(0x1000))), /커널 덤프/);
});

const EV_EN = `Faulting application name: demo.exe, version: 2.4.1.7, time stamp: 0x65f0a1b2
Faulting module name: ntdll.dll, version: 10.0.26100.1, time stamp: 0x12345678
Exception code: 0xc0000374
Fault offset: 0x00000000000fb2e9
Faulting process id: 0x1a2c
Faulting application start time: 0x01db0000aaaa0000
Faulting application path: C:\\Users\\tester\\AppData\\Local\\Demo\\demo.exe
Faulting module path: C:\\Windows\\SYSTEM32\\ntdll.dll
Report Id: 00000000-1111-2222-3333-444444444444`;

const EV_KO = `오류 있는 응용 프로그램 이름: demo.exe, 버전: 2.4.1.7, 타임스탬프: 0x65f0a1b2
오류 있는 모듈 이름: render.dll, 버전: 2.4.1.7, 타임스탬프: 0x65f0a1b3
예외 코드: 0xc0000005
오류 오프셋: 0x0000000000012345
오류 처리 ID: 0x1a2c
오류 응용 프로그램 시작 시간: 0x1DA0000AAAA0000
Faulting 응용 프로그램 경로: C:\\Program Files\\Demo\\demo.exe
Faulting 모듈 경로: C:\\Program Files\\Demo\\render.dll
Report Id: 00000000-1111-2222-3333-444444444444
Faulting 패키지 전체 이름: 
Faulting 패키지 상대 응용 프로그램 ID: `;

const EV_NET = `Application: Demo.Desktop.exe
CoreCLR Version: 8.0.1124.51707
.NET Version: 8.0.11
Description: The process was terminated due to an unhandled exception.
Exception Info: System.NullReferenceException: Object reference not set to an instance of an object.
   at Demo.Desktop.MainWindow.OnLoaded(Object sender, RoutedEventArgs e)
   at System.Windows.RoutedEventHandlerInfo.InvokeHandler(Object target, RoutedEventArgs routedEventArgs)`;

const WER_BEX = `Version=1
EventType=BEX64
EventTime=133800000000000000
Sig[0].Name=Application Name
Sig[0].Value=demo.exe
Sig[1].Name=Application Version
Sig[1].Value=2.4.1.7
Sig[2].Name=Application Timestamp
Sig[2].Value=65f0a1b2
Sig[3].Name=Fault Module Name
Sig[3].Value=ucrtbase.dll
Sig[4].Name=Fault Module Version
Sig[4].Value=10.0.26100.1
Sig[5].Name=Fault Module Timestamp
Sig[5].Value=12345678
Sig[6].Name=Exception Offset
Sig[6].Value=000000000009e4ab
Sig[7].Name=Exception Code
Sig[7].Value=c0000409
Sig[8].Name=Exception Data
Sig[8].Value=0000000000000007
AppPath=C:\\Program Files\\Demo\\demo.exe`;

const WER_CLR = `Version=1
EventType=CLR20r3
Sig[0].Name=Problem Signature 01
Sig[0].Value=Demo.Desktop.exe
Sig[1].Name=Problem Signature 02
Sig[1].Value=1.0.0.0
Sig[3].Name=Problem Signature 04
Sig[3].Value=Demo.Core
Sig[4].Name=Problem Signature 05
Sig[4].Value=1.0.0.0
Sig[8].Name=Problem Signature 09
Sig[8].Value=System.IO.FileNotFoundException`;

t('이벤트 뷰어·WER 글 읽기', () => {
	const en = D.parseCrashText(EV_EN);
	assert.equal(en.source, 'event1000');
	assert.equal(en.app, 'demo.exe');
	assert.equal(en.appVersion, '2.4.1.7');
	assert.equal(en.module, 'ntdll.dll');
	assert.equal(en.code, 0xc0000374);
	assert.equal(en.offset, '0xfb2e9');
	const ae = D.analyzeText(en);
	assert.match(ae.headline, /힙 손상 — ntdll\.dll\+0xfb2e9$/);
	assert.ok(ae.findings.some((f) => /ntdll 은 힙 손상을 발견한 곳/.test(f.title)));
	assert.ok(ae.findings[0].checks[0].cmd.includes('LocalDumps\\demo.exe'));

	const ko = D.parseCrashText(EV_KO.replace(/\n/g, '\r\n'));
	assert.equal(ko.module, 'render.dll');
	assert.equal(ko.code, 0xc0000005);
	assert.equal(ko.offset, '0x12345');
	// 실제 한국어 Windows: 경로 줄은 'Faulting 응용 프로그램 경로' 처럼 섞여 나옴
	assert.equal(ko.appPath, 'C:\\Program Files\\Demo\\demo.exe');
	assert.equal(ko.modulePath, 'C:\\Program Files\\Demo\\render.dll');
	assert.equal(D.parseCrashText('오류 있는 응용 프로그램 이름: a.exe, 버전: 1.0.0.0\n예외 코드: 0xc0000005\n오류 있는 응용 프로그램 경로: C:\\A\\a.exe').appPath, 'C:\\A\\a.exe');
	const ak = D.analyzeText(ko);
	assert.ok(ak.findings.some((f) => /앱 코드\(render\.dll\)/.test(f.title)));

	const net = D.parseCrashText(EV_NET);
	assert.equal(net.source, 'event1026');
	assert.equal(net.dotnet.exception, 'System.NullReferenceException');
	assert.equal(net.dotnet.framework, '8.0.1124.51707');
	assert.equal(net.dotnet.stack.length, 2);
	const an = D.analyzeText(net);
	assert.match(an.headline, /NullReferenceException/);
	assert.ok(an.findings[0].causes[0].includes('null'));

	const bex = D.parseCrashText(WER_BEX);
	assert.equal(bex.source, 'wer');
	assert.equal(bex.code, 0xc0000409);
	assert.equal(bex.offset, '0x9e4ab');
	const ab = D.analyzeText(bex);
	assert.match(ab.headline, /abort\(\) 호출/);
	assert.ok(ab.findings.some((f) => /C 런타임/.test(f.title)));

	const clr = D.parseCrashText(WER_CLR);
	assert.equal(clr.dotnet.exception, 'System.IO.FileNotFoundException');
	assert.match(D.analyzeText(clr).findings[0].causes[0], /파일·어셈블리/);

	assert.equal(D.parseCrashText('hello world'), undefined);
});

const EV1001 = (name, ps, att = '') => `오류 버킷 , 유형 0
이벤트 이름: ${name}
응답: 사용할 수 없음
Cab ID: 0

문제 서명:
${Array.from({ length: 10 }, (_, i) => `P${i + 1}: ${ps[i] ?? ''}`).join('\n')}

첨부 파일:
${att}

이 파일은 다음에서 사용할 수 있습니다.
NULL

분석 기호: 
보고서 ID: 00000000-1111-2222-3333-444444444444`;

const EV_NET_KO = `응용 프로그램: demo.exe
Framework 버전: v4.0.30319
설명: 처리되지 않은 예외로 인해 프로세스가 종료되었습니다.
예외 정보:System.AccessViolationException
   위치: Demo.Interop.NativeMethods.Render(IntPtr)
   위치: Demo.Viewer.Draw(System.Object)
   위치: System.Windows.Forms.Control.OnPaint(System.Windows.Forms.PaintEventArgs)
   위치: System.Threading.ThreadHelper.ThreadStart()
`;

t('이벤트 1001 (WER) 과 한국어 1026', () => {
	// 크래시 아닌 보고: Chromium 설치 프로그램 기록 + 첨부 파일
	const cp = D.parseCrashText(EV1001('crashpad_log', ['setup.exe', '1.2.3.4', 'InstallerError|demo', '0x3f'], '\\\\?\\C:\\Windows\\SystemTemp\\demo_installer.log'));
	assert.equal(cp.source, 'event1001');
	assert.equal(cp.eventType, 'crashpad_log');
	assert.equal(cp.app, 'setup.exe');
	assert.deepEqual(cp.signature, ['P1: setup.exe', 'P2: 1.2.3.4', 'P3: InstallerError|demo', 'P4: 0x3f']);
	assert.deepEqual(cp.attachments, ['C:\\Windows\\SystemTemp\\demo_installer.log']);
	const acp = D.analyzeText(cp);
	assert.equal(acp.headline, 'Chromium 계열 프로그램의 오류 기록 (크래시 아님) — setup.exe');
	assert.equal(acp.findings[0].level, 'info');
	assert.match(acp.findings[1].title, /첨부 파일/);

	// 응답 없음
	const hang = D.analyzeText(D.parseCrashText(EV1001('AppHangB1', ['demo.exe', '2.4.1.7', '65f0a1b2', '1a2b'])));
	assert.match(hang.headline, /^응답 없음\(멈춤\)으로 끝남 — demo\.exe/);
	assert.match(hang.findings[0].checks[0].cmd, /procdump -ma -h demo\.exe/);

	// 1001 의 APPCRASH·BEX64 는 크래시로 풀기
	const ac = D.parseCrashText(EV1001('APPCRASH', ['demo.exe', '2.4.1.7', '65f0a1b2', 'render.dll', '2.4.1.7', '65f0a1b3', 'c0000005', '0000000000012345']).replace('오류 버킷 , 유형 0', 'Fault bucket 123, type 1').replace('이벤트 이름', 'Event Name'));
	assert.equal(ac.code, 0xc0000005);
	assert.equal(ac.module, 'render.dll');
	assert.equal(ac.offset, '0x12345');
	assert.match(D.analyzeText(ac).headline, /render\.dll\+0x12345$/);
	const bx = D.parseCrashText(EV1001('BEX64', ['demo.exe', '1.0.0.0', '0', 'ucrtbase.dll', '10.0.1.1', '0', '000000000009e4ab', 'c0000409', '0000000000000007']));
	assert.equal(bx.code, 0xc0000409);
	assert.equal(bx.offset, '0x9e4ab');

	// 한국어 1026: '위치:' 스택 줄
	const net = D.parseCrashText(EV_NET_KO);
	assert.equal(net.dotnet.exception, 'System.AccessViolationException');
	assert.equal(net.dotnet.framework, 'v4.0.30319');
	assert.equal(net.dotnet.stack.length, 4);
	assert.equal(net.dotnet.stack[1], 'Demo.Viewer.Draw(System.Object)');
	const an = D.analyzeText(net);
	assert.match(an.findings[0].causes[0], /네이티브 코드/);
	assert.ok(an.findings[0].facts.includes('스택 맨 위가 네이티브 호출(P/Invoke): 그 안의 네이티브 DLL 에서 문제가 났음'));
	assert.ok(an.findings[0].facts.includes('첫 앱 코드 프레임: Demo.Viewer.Draw(System.Object)') === false); // 맨 위가 이미 앱 코드
	const fw = D.analyzeText(D.parseCrashText(EV_NET_KO.replace(/   위치: Demo\.[^\n]+\n/g, '')));
	assert.ok(fw.findings[0].facts.some((x) => /스택 2줄이 모두 \.NET·런타임 프레임/.test(x)));
	const own = D.analyzeText(D.parseCrashText(EV_NET_KO.replace('Demo.Interop.NativeMethods.Render(IntPtr)', 'System.Drawing.SafeNativeMethods.Gdip(IntPtr)')));
	assert.ok(own.findings[0].facts.includes('첫 앱 코드 프레임: Demo.Viewer.Draw(System.Object)'));
});

t('홈 화면 감지: 이벤트 뷰어·WER 글은 dmp 도구로', () => {
	assert.equal(detect(EV1001('AppHangB1', ['demo.exe']))[0]?.slug, 'dmp');
	assert.equal(detect(EV_NET_KO)[0]?.slug, 'dmp');
	for (const s of [EV_EN, EV_KO, EV_NET, WER_BEX, WER_CLR]) assert.equal(detect(s)[0]?.slug, 'dmp', s.slice(0, 40));
	assert.equal(detect(EV_EN)[0].target, 'text');
});

t('경로의 사용자 이름 가리기', () => {
	assert.equal(D.maskPath('C:\\Users\\홍길동\\a.dll'), 'C:\\Users\\<사용자>\\a.dll');
	assert.equal(D.maskPath('d:\\users\\bob\\x'), 'd:\\users\\<사용자>\\x');
	assert.equal(D.maskPath('/home/alice/core'), '/home/<사용자>/core');
	assert.equal(D.maskPath('C:\\Windows\\System32\\ntdll.dll'), 'C:\\Windows\\System32\\ntdll.dll');
});
