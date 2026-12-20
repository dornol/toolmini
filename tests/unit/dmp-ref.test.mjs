import { it } from 'vitest';
// dmp.ts 의 minidump 해석을 rust-minidump 의 minidump-stackwalk 0.28.1 과 맞춘다 (tests/fixtures/dmp/stackwalk.json, run.sh·Docker 시험 dmp 가 만듦).
// 합성 덤프(gen.mjs)는 늘, rust-minidump 시험 덤프(실제 Windows·Crashpad·Linux 덤프)는 download.sh 로 받아 둔 경우에만 본다
// (남의 컴퓨터에서 만든 덤프라 경로가 들어 있을 수 있어 저장소에는 두지 않음). 기호 없이 읽은 것만 비교한다: 시스템·예외·모듈·스레드
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as D from '../../src/lib/dmp.ts';
import { DUMPS } from '../fixtures/dmp/gen.mjs';

const SW = JSON.parse(fs.readFileSync(new URL('../fixtures/dmp/stackwalk.json', import.meta.url), 'utf8'));
const CACHE = process.env.TOOLMINI_DMP_CACHE ?? path.join(os.homedir(), '.cache/toolmini/dmp');
const REAL = ['test', 'invalid-parameter', 'full-dump', 'simple-crashpad', 'linux-mini'];
const haveReal = REAL.every((n) => fs.existsSync(path.join(CACHE, `${n}.dmp`)));

const ARCH = { amd64: 'x64', x86: 'x86', arm64: 'arm64', arm: 'arm' };
const CODE = { EXCEPTION_ACCESS_VIOLATION_WRITE: 0xc0000005, EXCEPTION_ACCESS_VIOLATION_READ: 0xc0000005, EXCEPTION_BREAKPOINT: 0x80000003, STATUS_INVALID_PARAMETER: 0xc000000d, EXCEPTION_STACK_OVERFLOW: 0xc00000fd, 'Unhandled C++ Exception': 0xe06d7363 };
const h = (v, w) => '0x' + BigInt(v).toString(16).padStart(w, '0');

async function compare(name, bytes) {
	const r = SW[name];
	const d = await D.parseMinidump(D.bytesSource(bytes));
	const w = d.ptr * 2;
	const diffs = [];
	const eq = (what, a, b) => JSON.stringify(a) !== JSON.stringify(b) && diffs.push(`${what}: 우리 ${JSON.stringify(a)} ≠ stackwalk ${JSON.stringify(b)}`);
	eq('arch', d.sys?.arch, ARCH[r.cpu_arch]);
	eq('cpus', d.sys?.cpus, r.cpu_count);
	if (r.os === 'Windows NT') eq('os_ver', `${d.sys.major}.${d.sys.minor}.${d.sys.build}${d.sys.csd ? ' ' + d.sys.csd : ''}`, r.os_ver);
	const win = r.os === 'Windows NT';
	// Linux 덤프의 pid(LinuxProcStatus)·ELF build-id 는 읽지 않는다 (Windows 덤프 분석기)
	if (win || r.os === 'Mac OS X') eq('pid', d.pid ?? null, r.pid);
	if (r.crash.thread !== null) {
		eq('crash thread', d.exception?.threadId, r.crash.thread);
		if (CODE[r.crash.type] !== undefined) eq('crash code', d.exception.code, CODE[r.crash.type]);
		// 접근 위반은 읽거나 쓴 주소(둘째 인자), 그 밖은 예외 주소
		const addr = d.exception.code === 0xc0000005 ? d.exception.params[1] : d.exception.address;
		if (r.os === 'Windows NT') eq('crash address', h(addr, w), r.crash.address);
	}
	eq(
		'modules',
		d.modules.map((m) => ({ base: h(m.base, w), end: h(m.end, w), name: m.name, version: m.version ?? null, debug: m.pdb ? [m.pdb.file.split(/[\\/]/).pop(), m.pdb.key] : null })),
		r.modules.map((m) => ({ base: m.base_addr, end: m.end_addr, name: m.filename.split(/[\\/]/).pop(), version: m.version, debug: m.debug_id && m.debug_file && r.os !== 'Linux' ? [m.debug_file.split(/[\\/]/).pop(), m.debug_id] : null }))
	);
	// 예외 스레드의 호출 스택: stackwalk 가 믿는 프레임(문맥·프레임 포인터)과 처음 몇 개의 스캔 프레임이 우리 스택에 있다.
	// Breakpad 는 돌아갈 주소에서 1을 빼서 보여 주므로(호출 명령 쪽) 문맥 프레임 말고는 +1 해서 찾는다
	if (r.crash.thread !== null && r.os !== 'Linux') {
		const ours = new Set(d.crashStack.map((f) => h(f.addr, w)));
		const want = r.crash_frames.filter(([, trust], i) => trust !== 'scan' || i < 4).map(([o, trust]) => (trust === 'context' ? o : h(BigInt(o) + 1n, w)));
		eq('crash stack', want.filter((a) => !ours.has(a)), []);
	}
	eq('unloaded', d.unloaded.map((m) => [h(m.base, w), h(m.end, w), m.name]), r.unloaded.map((m) => [m.base_addr, m.end_addr, m.filename.split(/[\\/]/).pop()]));
	// 첫 프레임: 예외 스레드는 예외 문맥(.ecxr)의 IP, 나머지는 스레드 문맥. stackwalk 가 프레임을 안 낸 스레드(덤프를 쓴 스레드)는 IP 를 비교하지 않는다
	eq(
		'threads',
		d.threads.map((t, i) => [t.id, t.name ?? null, r.threads[i]?.ip == null ? null : h((t.id === d.exception?.threadId && d.exception.ctx ? d.exception.ctx : t.ctx).ip, w)]),
		r.threads.map((t) => [t.id, t.name, t.ip])
	);
	return diffs;
}

it('합성 덤프: rust-minidump 도 오류 없이 읽고(dmp-build 가 맞는 minidump 를 만듦), 우리 해석과 같다', async () => {
	for (const [name, make] of Object.entries(DUMPS)) {
		assert.equal(SW[name].status, 'OK', name);
		assert.deepEqual(await compare(name, make()), [], name);
	}
});

it.skipIf(!haveReal)('rust-minidump 시험 덤프 (Windows XP x86·Windows 10 x64 전체 덤프·잘못된 인자·Crashpad macOS·Linux): 시스템·예외·모듈·스레드가 같다', async () => {
	const all = {};
	for (const n of REAL) all[n] = await compare(n, new Uint8Array(fs.readFileSync(path.join(CACHE, `${n}.dmp`))));
	assert.deepEqual(all, Object.fromEntries(REAL.map((n) => [n, []])));
});

it.skipIf(!haveReal)('고친 것: 전체 덤프는 스택을 메모리 목록에서 읽어 스캔하고, 예외 주소가 0 인 예외는 첫 프레임에 문맥 IP 를 둔다', async () => {
	const full = await D.parseMinidump(D.bytesSource(new Uint8Array(fs.readFileSync(path.join(CACHE, 'full-dump.dmp')))));
	assert.equal(full.threads[0].stackRva, 0);
	assert.ok(full.crashStack.length > 5, `${full.crashStack.length} 프레임`);
	const inv = await D.parseMinidump(D.bytesSource(new Uint8Array(fs.readFileSync(path.join(CACHE, 'invalid-parameter.dmp')))));
	assert.equal(inv.exception.address, 0n);
	assert.equal(inv.crashStack[0].addr, inv.exception.ctx.ip);
});
