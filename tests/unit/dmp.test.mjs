import { it } from 'vitest';
// dmp.ts 단위 테스트. 덤프는 dmp-build.mjs 로 바이트를 조립한 합성 자료 (실제 프로세스 덤프를 저장소에 두지 않음).
// 이벤트 뷰어·WER 글도 형식만 맞춘 지어낸 값.
import assert from 'node:assert/strict';
import * as D from '../../src/lib/dmp.ts';
import { detect } from '../../src/lib/detect.ts';
import { buildDump, buildKernelDump, context } from './dmp-build.mjs';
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
오류 있는 프로세스 ID: 0x1a2c
오류 있는 응용 프로그램 경로: C:\\Program Files\\Demo\\demo.exe
오류 있는 모듈 경로: C:\\Program Files\\Demo\\render.dll`;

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
	assert.equal(en.offset, '0x00000000000fb2e9');
	const ae = D.analyzeText(en);
	assert.match(ae.headline, /힙 손상 — ntdll\.dll\+0x00000000000fb2e9/);
	assert.ok(ae.findings.some((f) => /ntdll 은 힙 손상을 발견한 곳/.test(f.title)));
	assert.ok(ae.findings[0].checks[0].cmd.includes('LocalDumps\\demo.exe'));

	const ko = D.parseCrashText(EV_KO.replace(/\n/g, '\r\n'));
	assert.equal(ko.module, 'render.dll');
	assert.equal(ko.code, 0xc0000005);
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
	assert.equal(bex.offset, '000000000009e4ab');
	const ab = D.analyzeText(bex);
	assert.match(ab.headline, /abort\(\) 호출/);
	assert.ok(ab.findings.some((f) => /C 런타임/.test(f.title)));

	const clr = D.parseCrashText(WER_CLR);
	assert.equal(clr.dotnet.exception, 'System.IO.FileNotFoundException');
	assert.match(D.analyzeText(clr).findings[0].causes[0], /파일·어셈블리/);

	assert.equal(D.parseCrashText('hello world'), undefined);
});

t('홈 화면 감지: 이벤트 뷰어·WER 글은 dmp 도구로', () => {
	for (const s of [EV_EN, EV_KO, EV_NET, WER_BEX, WER_CLR]) assert.equal(detect(s)[0]?.slug, 'dmp', s.slice(0, 40));
	assert.equal(detect(EV_EN)[0].target, 'text');
});

t('경로의 사용자 이름 가리기', () => {
	assert.equal(D.maskPath('C:\\Users\\홍길동\\a.dll'), 'C:\\Users\\<사용자>\\a.dll');
	assert.equal(D.maskPath('d:\\users\\bob\\x'), 'd:\\users\\<사용자>\\x');
	assert.equal(D.maskPath('/home/alice/core'), '/home/<사용자>/core');
	assert.equal(D.maskPath('C:\\Windows\\System32\\ntdll.dll'), 'C:\\Windows\\System32\\ntdll.dll');
});
