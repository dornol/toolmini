import { it } from 'vitest';
// hserr.ts 단위 테스트. 예시는 hserr-samples.ts (실제 형식을 따른 지어낸 값), 경계 사례는 그 글을 조금씩 바꿔 만든다.
import assert from 'node:assert/strict';
import * as H from '../../src/lib/hserr.ts';
import * as S from '../../src/lib/hserr-samples.ts';
import { detect } from '../../src/lib/detect.ts';

const run = (t) => {
	const h = H.parseHsErr(t);
	return { h, r: H.analyzeHsErr(h) };
};
const titles = (r) => r.findings.map((f) => f.title);

it('홈 화면 감지: hs_err 는 이 도구로', () => {
	for (const k of ['NATIVE', 'OOM', 'JIT', 'JDK8_WINDOWS']) assert.equal(detect(S[k])[0]?.slug, 'hserr', k);
	assert.throws(() => H.parseHsErr('Exception in thread "main" java.lang.NullPointerException'), /hs_err_pid/);
});

it('네이티브 라이브러리 SIGSEGV (JDK 17, Alpine 컨테이너)', () => {
	const { h, r } = run(S.NATIVE);
	assert.equal(h.kind, 'signal');
	assert.equal(h.signal, 'SIGSEGV');
	assert.equal(h.pid, 1);
	assert.deepEqual([h.jreVersion, h.javaMajor, h.gc, h.platform], ['17.0.12+7', 17, 'G1', 'linux-amd64']);
	assert.deepEqual([h.problematic.kind, h.problematic.lib, h.problematic.symbol], ['C', 'libzstd-jni-1.5.5-11.so', 'ZSTD_decompressStream+0x2f']);
	assert.equal(H.libKind('libzstd-jni-1.5.5-11.so', '/tmp/libzstd-jni-1.5.5-11.so'), 'third');
	assert.equal(H.libKind('libjvm.so', '/opt/java/openjdk/lib/server/libjvm.so'), 'jdk');
	assert.equal(H.libKind('ld-musl-x86_64.so.1', '/lib/ld-musl-x86_64.so.1'), 'system');
	assert.deepEqual([h.thread.type, h.thread.name, h.thread.state, h.thread.daemon], ['JavaThread', 'kafka-consumer-3', '_thread_in_native', true]);
	assert.equal(h.nativeFrames.length, 11);
	assert.equal(h.javaFrames.length, 6);
	assert.equal(h.nativeFrames[4].method, 'com.example.events.EventReader.next');
	assert.equal(h.nativeFrames[4].compiler, 'c2');
	assert.deepEqual(h.siginfo, { code: 'SEGV_MAPERR', addr: '0x0000000000000010', op: undefined });
	assert.equal(h.threads, 38);
	assert.equal(h.heapMaxMB, 512);
	assert.deepEqual(h.heap, { name: 'garbage-first heap', totalK: 524288, usedK: 301234 });
	assert.deepEqual(h.container, { type: 'cgroupv2', limitK: 1048576, usageK: 702345, cpus: 2 });
	assert.equal(h.os, 'Alpine Linux 3.19.1');
	assert.equal(h.coreDump, 'written');
	assert.equal(h.truncated, false);
	assert.equal(h.env, true);
	assert.deepEqual(H.agents(h), ['-javaagent:/opt/agent/demo-apm-agent.jar']);

	assert.equal(r.headline, '잘못된 메모리 접근 (SIGSEGV) — 네이티브 라이브러리(zstd-jni (Zstandard 압축), libzstd-jni-1.5.5-11.so)');
	const f = r.findings[0];
	assert.ok(f.facts.includes('접근한 주소 0x0000000000000010 (null 근처: null 포인터 + 오프셋) — 매핑되지 않은 주소'));
	assert.ok(f.facts.includes('부른 쪽 첫 프레임 (JDK·시스템 밖): com.github.luben.zstd.ZstdInputStreamNoFinalizer.decompressStream'));
	assert.match(f.causes[0], /zstd-jni .* 의 버그이거나/);
	assert.ok(f.causes.some((c) => /Alpine\(musl libc\)/.test(c)));
	assert.ok(f.checks.some((c) => c.cmd === '-Xcheck:jni'));
	assert.ok(f.checks.some((c) => /jhsdb jstack/.test(c.cmd)));
	// 문제 라이브러리는 "밖 라이브러리" 목록에서 뺌, 에이전트는 따로
	assert.ok(!titles(r).some((x) => /JDK·OS 밖 네이티브 라이브러리/.test(x)));
	assert.ok(titles(r).includes('Java 에이전트 1개'));

	// 공유용 요약: 비밀번호 값 가림, 환경 변수 넣지 않음
	const sum = H.summaryText(h, r);
	assert.match(sum, /-Dspring\.datasource\.password=\*\*\*/);
	assert.ok(!sum.includes('s3cr3t-demo'));
	assert.ok(!sum.includes('JAVA_HOME='));
	assert.match(sum, /^\[JDK\] 17\.0\.12\+7, G1 GC, linux-amd64$/m);
	assert.match(H.summaryText(h, r, false), /s3cr3t-demo/);
	assert.equal(H.hasSecrets(h), true);
});

it('네이티브 메모리 부족 (JDK 21, 컨테이너 1GB 에 힙 90%, 스레드 1043개)', () => {
	const { h, r } = run(S.OOM);
	assert.equal(h.kind, 'oom');
	assert.deepEqual(h.oom, { how: 'mmap', bytes: 16384, detail: 'committing reserved memory', where: 'os_linux.cpp:2804', heapBlocking: true, thread: true });
	assert.equal(h.pid, 1);
	assert.equal(h.javaMajor, 21);
	assert.equal(h.threads, 1043);
	assert.equal(h.heapMaxMB, 922);
	assert.equal(h.coreDump, 'disabled');
	assert.equal(h.os, 'Ubuntu 22.04');
	assert.equal(r.headline, '네이티브 메모리 부족 — committing reserved memory');
	const f = r.findings[0];
	assert.equal(f.title, '네이티브 메모리 부족으로 JVM 이 끝남 (힙 OutOfMemoryError 가 아님)');
	assert.ok(f.facts.includes('최대 힙 922MB (컨테이너 한도의 90%)'));
	assert.ok(f.facts.includes('Java 스레드 1,043개'));
	assert.match(f.causes[0], /^컨테이너 한도\(1\.0GB\)에 비해 힙\(922MB\)이 너무 큼/);
	assert.match(f.causes[1], /^스레드가 많음 \(1,043개\)/);
	assert.match(f.causes[2], /Compressed Oops/);
	const cmds = f.checks.map((c) => c.cmd);
	assert.ok(cmds.includes('-XX:MaxRAMPercentage=70.0'));
	assert.ok(cmds.includes('-XX:HeapBaseMinAddress=4g'));
	assert.ok(cmds.includes('ulimit -c unlimited'));
	// OOM 이면 "힙이 한도의 n%" 를 따로 붙이지 않음 (본 진단에 이미 있음)
	assert.ok(!titles(r).some((x) => /^힙이 컨테이너 메모리 한도의/.test(x)));
});

it('JIT 컴파일된 코드 안의 SIGSEGV (JDK 11, Parallel)', () => {
	const { h, r } = run(S.JIT);
	assert.equal(h.problematic.kind, 'J');
	assert.equal(h.problematic.method, 'com.example.pricing.RuleEngine.evaluate');
	assert.equal(h.gc, 'Parallel');
	assert.deepEqual(h.heap, { name: 'PSYoungGen + ParOldGen', totalK: 1223168 + 2796544, usedK: 512340 + 1834220 });
	assert.deepEqual(h.metaspace, { usedK: 121044, committedK: 126464 });
	assert.equal(h.os, 'Rocky Linux release 8.9 (Green Obsidian)');
	assert.equal(h.rlimit.NOFILE, '65536');
	assert.match(r.headline, /JIT 컴파일된 코드\(com\.example\.pricing\.RuleEngine\.evaluate\)$/);
	const f = r.findings[0];
	assert.match(f.causes[0], /JIT 컴파일러\(C2·C1\) 버그/);
	assert.ok(f.facts.includes('부른 쪽 첫 프레임 (JDK·시스템 밖): com.example.pricing.PriceService.quote'));
	assert.ok(f.checks.some((c) => c.cmd === '-XX:CompileCommand=exclude,com.example.pricing.RuleEngine::evaluate'));
});

it('JDK 8 Windows: GC 스레드가 jvm.dll 안에서 접근 위반', () => {
	const { h, r } = run(S.JDK8_WINDOWS);
	assert.deepEqual([h.jreVersion, h.javaMajor, h.platform], ['8.0_202-b08', 8, 'windows-amd64']);
	assert.equal(h.signal, 'EXCEPTION_ACCESS_VIOLATION');
	assert.equal(h.gc, 'Parallel'); // Java VM 줄에 GC 가 없어 실행 인자로
	assert.equal(h.thread.type, 'GCTaskThread');
	assert.deepEqual(h.siginfo, { code: undefined, addr: '0x0000000000000008', op: 'reading' });
	assert.equal(h.elapsedS, 18234);
	assert.equal(h.truncated, false); // JDK 8 은 END. 를 쓰지 않음
	assert.equal(h.coreDump, 'failed');
	assert.equal(r.headline, '잘못된 메모리 접근 (EXCEPTION_ACCESS_VIOLATION) — JVM 내부(jvm.dll)');
	const f = r.findings[0];
	assert.ok(f.facts.includes('읽으려던 주소 0x0000000000000008 (null 근처: null 포인터 + 오프셋)'));
	assert.match(f.causes[0], /^GC\(Parallel\) 중 망가진 객체를 만남/);
	assert.ok(f.checks.some((c) => /VerifyBeforeGC/.test(c.cmd)));
	const libs = r.findings.find((x) => /JDK·OS 밖 네이티브 라이브러리/.test(x.title));
	assert.equal(libs.facts.length, 1);
	assert.match(libs.facts[0], /^jna9876543210\.dll \(JNA\)/);
	// 경로의 사용자 이름 가리기
	assert.match(H.maskText(libs.facts[0]), /C:\\Users\\<사용자>\\AppData/);
});

it('경계 사례: 내부 오류·옛 malloc 형식·SIGBUS·libzip·LTS 아닌 JDK·시작 직후·잘린 로그·컴파일러 스레드', () => {
	// JVM 내부 오류 (guarantee)
	const ie = run(S.JIT.replace(/#  SIGSEGV \(0xb\) at pc=\S+, pid=2345, tid=2378\n/, '#  Internal Error (g1ConcurrentMark.cpp:1234), pid=2345, tid=2378\n#  guarantee(obj->is_oop()) failed: not an oop\n'));
	assert.equal(ie.h.kind, 'internal');
	assert.deepEqual(ie.h.internal, { where: 'g1ConcurrentMark.cpp:1234', message: 'guarantee(obj->is_oop()) failed: not an oop' });
	assert.equal(ie.r.headline, 'JVM 내부 오류 — g1ConcurrentMark.cpp:1234');
	assert.equal(ie.r.findings[0].checks[0].cmd, 'g1ConcurrentMark.cpp guarantee(obj->is_oop()) failed: not an oop');

	// JDK 8 식 malloc 실패 문구
	const old = run(S.OOM.replace(/# Native memory allocation .*\n/, '# Native memory allocation (malloc) failed to allocate 1048576 bytes for Chunk::new\n'));
	assert.deepEqual([old.h.oom.how, old.h.oom.bytes, old.h.oom.detail], ['malloc', 1048576, 'Chunk::new']);

	// SIGBUS: 매핑한 파일
	const bus = run(S.NATIVE.replace('SIGSEGV (0xb)', 'SIGBUS (0x7)').replace(/si_signo: 11 \(SIGSEGV\), si_code: 1 \(SEGV_MAPERR\)/, 'si_signo: 7 (SIGBUS), si_code: 2 (BUS_ADRERR)'));
	assert.match(bus.r.headline, /^매핑한 메모리 접근 실패 \(SIGBUS\)/);
	assert.match(bus.r.findings[0].causes[0], /MappedByteBuffer/);
	assert.ok(bus.r.findings[0].facts.some((x) => /파일이 잘렸거나 디스크가 가득 참/.test(x)));

	// JDK 의 libzip: 실행 중 jar 덮어쓰기
	const zip = run(S.NATIVE.replace('# C  [libzstd-jni-1.5.5-11.so+0x5ae4f]  ZSTD_decompressStream+0x2f', '# C  [libzip.so+0x12a3f]  newEntry+0x6f'));
	assert.match(zip.r.headline, /JDK 네이티브 라이브러리\(libzip\.so\)/);
	assert.match(zip.r.findings[0].causes[0], /실행 중에 JAR·ZIP 파일을 덮어씀/);

	// LTS 아닌 버전, 시작 직후, END. 없음
	const odd = run(S.NATIVE.replace('(17.0.12+7) (build', '(23.0.1+11) (build').replace('elapsed time: 52311.402871 seconds', 'elapsed time: 4.2 seconds').replace(/\nEND\.\n$/, '\n'));
	assert.equal(odd.h.javaMajor, 23);
	assert.ok(titles(odd.r).includes('JDK 23 는 LTS 가 아님'));
	assert.ok(titles(odd.r).includes('시작 4초 만에 크래시'));
	assert.ok(titles(odd.r).includes('로그가 끝까지 기록되지 않음'));
	assert.ok(titles(odd.r).includes('힙이 컨테이너 메모리 한도의 50%') === false); // 80% 미만이면 붙이지 않음

	// 컴파일러 스레드 안의 V 프레임: 컴파일하던 메서드 제외 명령
	const c2 = run(
		S.JIT.replace(/# J 15234 c2 .*\n/, '# V  [libjvm.so+0x9a1b2c]  PhaseIdealLoop::build_loop_late_post_work(Node*, bool)+0x5c\n')
			.replace(/Current thread \(.*\n/, 'Current thread (0x00007f1c5c0a1000):  JavaThread "C2 CompilerThread0" daemon [_thread_in_native, id=2360, stack(0x00007f1c3d1f0000,0x00007f1c3d2f0000)]\n')
			.replace('\nStack: ', '\nCurrent CompileTask:\nC2:   7322551 15301       4       com.example.pricing.RuleEngine::evaluate (412 bytes)\n\nStack: ')
	);
	assert.deepEqual(c2.h.compileTask, { compiler: 'C2', method: 'com.example.pricing.RuleEngine::evaluate' });
	assert.match(c2.r.findings[0].causes[0], /JIT 컴파일러\(C2·C1\) 버그: 컴파일하던 메서드/);
	assert.ok(c2.r.findings[0].checks.some((c) => c.cmd === '-XX:CompileCommand=exclude,com.example.pricing.RuleEngine::evaluate'));

	// 힙이 컨테이너 한도의 80% 이상이면 경고 (크래시 종류와 무관)
	const big = run(S.NATIVE.replace(/-Xmx512m/g, '-Xmx900m'));
	assert.ok(titles(big.r).includes('힙이 컨테이너 메모리 한도의 88%'));
});
