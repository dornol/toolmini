// make.sh 의 상황마다 hserr.ts 가 내야 할 판단 (단위 테스트는 저장한 logs/, Docker 테스트는 새로 죽인 로그에 같이 쓴다)
import assert from 'node:assert/strict';
import * as H from '../../../src/lib/hserr.ts';

/** 파일 이름 <jdk>-<상황>.log 와 내용으로 검사 */
export function check(name, text) {
	const [, jdk, sc] = /^(\d+)-(\w+)\.log$/.exec(name);
	const j = Number(jdk);
	assert.ok(H.isHsErr(text), name);
	const h = H.parseHsErr(text);
	const r = H.analyzeHsErr(h);
	const err = r.findings[0];
	assert.equal(h.javaMajor, j, name);
	assert.equal(h.truncated, false, name);
	assert.equal(h.coreDump, 'disabled', name); // make.sh 는 ulimit -c 0
	assert.equal(h.os, 'Ubuntu 26.04.1 LTS', name);
	assert.match(h.libc ?? '', /^glibc 2\.\d+/, name);
	assert.match(h.platform ?? '', /^linux-(aarch64|amd64)$/, name);
	assert.equal(h.javaCommand, `Crash ${sc === 'container' || sc === 'threads' || sc === 'malloc' ? 'unsafe' : sc}`, name);
	assert.ok(h.memory?.physK > 0, name);
	assert.equal(h.container?.type, 'cgroupv2', name);
	assert.equal(err.level, 'error', name);
	const thread = () => {
		assert.equal(h.thread?.type, 'JavaThread', name);
		assert.equal(h.thread?.name, 'order-worker-1', name);
	};
	const segv = (addr) => {
		assert.equal(h.kind, 'signal', name);
		assert.equal(h.signal, 'SIGSEGV', name);
		assert.equal(h.siginfo?.code, 'SEGV_MAPERR', name);
		assert.equal(BigInt(h.siginfo.addr), BigInt(addr), name);
		assert.ok(err.facts.some((f) => /null 근처/.test(f)), name);
		thread();
	};
	switch (sc) {
		case 'unsafe':
		case 'container':
			segv(0);
			assert.equal(h.problematic?.kind, 'V', name);
			assert.equal(h.problematic?.lib, 'libjvm.so', name);
			assert.match(h.problematic?.symbol ?? '', j === 8 ? /^Unsafe_SetNativeAddress\+/ : /^Unsafe_PutLong\+/, name);
			assert.match(r.headline, /^잘못된 메모리 접근 \(SIGSEGV\) — JVM 내부\(libjvm\.so Unsafe_/, name);
			assert.match(err.causes[0], /^Unsafe 로 잘못된 주소에 읽고 씀 \(JVM 버그가 아님\): 부른 쪽 Crash\.main/, name);
			if (sc === 'container') {
				assert.equal(h.container.limitK, 512 * 1024, name);
				assert.equal(h.container.cpus, 2, name); // --cpus 1.5 → 올림
				assert.equal(h.memory.physK, 512 * 1024, name);
				assert.equal(H.analyzeHsErr(h).findings.some((f) => /^힙이 컨테이너/.test(f.title)), false, name); // 128MB / 512MB
				if (j > 8) assert.equal(h.heapMaxMB, 128, name);
			}
			break;
		case 'jni':
			segv(0);
			assert.equal(h.problematic?.kind, 'C', name);
			assert.equal(h.problematic?.lib, 'libcrash.so', name);
			assert.match(h.problematic?.symbol ?? '', /^write_record\+/, name);
			assert.equal(h.outsideJvm, true, name);
			assert.equal(H.libKind('libcrash.so', h.libs.find((l) => l.endsWith('libcrash.so'))), 'third', name);
			assert.match(r.headline, /— 네이티브 라이브러리\(libcrash\.so\)$/, name);
			assert.ok(err.checks.some((c) => c.cmd === '-Xcheck:jni'), name);
			assert.ok(err.facts.some((f) => /부른 쪽 첫 프레임 .*: Crash\.crash$/.test(f)), name);
			break;
		case 'jit':
			segv(8);
			assert.equal(h.problematic?.kind, 'J', name);
			assert.equal(h.problematic?.method, 'Crash.hot', name);
			assert.match(h.problematic?.compiler ?? '', /^c2$/i, name);
			assert.match(r.headline, /— JIT 컴파일된 코드\(Crash\.hot\)$/, name);
			assert.match(err.causes[0], /^Unsafe·DirectByteBuffer/, name);
			assert.ok(err.checks.some((c) => c.cmd === '-XX:CompileCommand=exclude,Crash::hot'), name);
			break;
		case 'heap':
			assert.equal(h.kind, 'internal', name);
			assert.match(h.internal.message, /OutOfMemory encountered: Java heap space/, name);
			assert.equal(r.headline, '힙 부족 — OutOfMemoryError: Java heap space (CrashOnOutOfMemoryError)', name);
			assert.equal(err.link?.slug, 'heap-histo', name);
			assert.ok(h.heap.usedK / h.heap.totalK > 0.6, name);
			assert.ok(err.facts.some((f) => f === '최대 힙 64MB'), name);
			thread();
			break;
		case 'threads':
			assert.equal(h.kind, 'oom', name);
			assert.equal(h.oom.detail, 'GC 스레드를 만들지 못함', name);
			assert.equal(h.oom.thread, true, name);
			assert.match(err.causes[0], /^스레드를 새로 만들지 못함 \(시작하는 중\): .*--pids-limit/, name);
			assert.ok(!err.facts.some((f) => /스레드 0개/.test(f)), name);
			break;
		case 'malloc':
			assert.equal(h.kind, 'oom', name);
			assert.deepEqual([h.oom.how, h.oom.bytes, h.oom.detail, h.oom.thread], ['malloc', 1048576, 'AllocateHeap', false], name);
			assert.ok(h.heapMaxMB > 0, name); // 시작 중이라 Heap address size 0 → MaxHeapSize
			assert.match(err.causes[0], /^-XX:MallocLimit=8m:oom 한도에 걸림/, name);
			break;
		default:
			assert.fail(name);
	}
	// 공유용 요약은 만들 수 있고, 가동 시간이 짧다는 안내가 붙는다
	assert.ok(H.summaryText(h, r).length > 100, name);
	assert.ok(r.findings.some((f) => /^시작 0초 만에 크래시/.test(f.title)), name);
	return { h, r };
}

/** 상황별로 있어야 할 로그: JDK 17 이상은 GC 스레드를 못 만들어도 hs_err 를 남기지 않고, MallocLimit 은 JDK 21 부터 */
export const EXPECTED = [8, 11, 17, 21, 25].flatMap((j) => ['unsafe', 'jni', 'heap', 'jit', 'container', ...(j <= 17 ? ['threads'] : []), ...(j >= 21 ? ['malloc'] : [])].map((s) => `${j}-${s}.log`));
