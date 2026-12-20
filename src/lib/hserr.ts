// JVM 크래시 로그(hs_err_pid<pid>.log) 분석. HotSpot 이 죽을 때 남기는 글을 읽어 어디서(네이티브 라이브러리·JVM·JIT 코드) 어떤
// 오류(신호·네이티브 메모리 부족·내부 오류)로 죽었는지와 추정 원인을 짚는다. JDK 8 ~ 25, Linux·Windows·macOS 형식.
// 글은 브라우저 밖으로 나가지 않는다. 공유용 요약은 사용자 이름·비밀번호 같은 값을 가린다.

export type Level = 'error' | 'warning' | 'info' | 'success';
export type Finding = { level: Level; title: string; facts: string[]; causes: string[]; checks: { label: string; cmd: string }[]; link?: { slug: string; label: string } };

/** 프레임 종류: C 네이티브, J JIT 컴파일 코드, A AOT, j 인터프리터, V JVM, v JVM 이 만든 코드(스텁) */
export type FrameKind = 'C' | 'J' | 'A' | 'j' | 'V' | 'v';
export type Frame = { kind: FrameKind; text: string; lib?: string; offset?: string; symbol?: string; method?: string; compiler?: string };
export type LibKind = 'jdk' | 'system' | 'third';

export type HsErr = {
	kind: 'signal' | 'oom' | 'internal' | 'unknown';
	signal?: string;
	signalCode?: string;
	pc?: string;
	pid?: number;
	oom?: { how?: string; bytes?: number; detail?: string; where?: string; heapBlocking: boolean; thread: boolean };
	internal?: { where: string; message?: string };
	jreVersion?: string;
	javaMajor?: number;
	vm?: string;
	gc?: string;
	platform?: string;
	problematic?: Frame;
	outsideJvm: boolean;
	coreDump?: 'written' | 'disabled' | 'failed';
	thread?: { type: string; name?: string; state?: string; daemon: boolean };
	compileTask?: { compiler: string; method: string };
	stackFreeK?: number;
	nativeFrames: Frame[];
	javaFrames: Frame[];
	siginfo?: { code?: string; addr?: string; op?: string };
	commandLine?: string;
	jvmArgs?: string;
	javaCommand?: string;
	host?: string;
	time?: string;
	elapsedS?: number;
	heapMaxMB?: number;
	heap?: { name: string; totalK: number; usedK: number };
	metaspace?: { usedK: number; committedK: number };
	threads?: number;
	container?: { type?: string; limitK?: number; usageK?: number; cpus?: number };
	memory?: { physK?: number; freeK?: number; swapK?: number; swapFreeK?: number };
	rlimit?: Record<string, string>;
	libc?: string;
	os?: string;
	libs: string[];
	env: boolean;
	truncated: boolean;
};

const lc = (s: string) => s.toLowerCase();
const basename = (p: string) => p.split(/[\\/]/).pop() || p;
const num = (s?: string) => (s === undefined ? undefined : Number(s));
const pick = (t: string, re: RegExp) => re.exec(t)?.slice(1);

/** 512m·4g·1048576k → MB */
function sizeMB(n: string, unit = ''): number {
	const v = Number(n);
	switch (lc(unit)) {
		case 't':
			return v * 1024 * 1024;
		case 'g':
			return v * 1024;
		case 'm':
			return v;
		case 'k':
			return v / 1024;
		default:
			return v / 1048576;
	}
}

function parseFrame(line: string): Frame | undefined {
	const m = /^([CJAjVv])\s+(.*\S)\s*$/.exec(line.trim());
	if (!m) return;
	const kind = m[1] as FrameKind;
	const text = m[2];
	const f: Frame = { kind, text };
	const lib = /^\[([^\]+]+)\+(0x[0-9a-f]+)\](?:\s+(.+))?/i.exec(text);
	if (lib) Object.assign(f, { lib: lib[1], offset: lib[2], symbol: lib[3]?.trim() });
	else if (/^\[([^\]]+)\]/.test(text)) f.lib = /^\[([^\]]+)\]/.exec(text)![1];
	const jit = /^(\d+)\s+(c1|c2|jvmci|aot)?\s*([\w$.<>/]+)\(/i.exec(text);
	if (kind === 'J' && jit) Object.assign(f, { compiler: jit[2], method: jit[3] });
	else if ((kind === 'j' || kind === 'J' || kind === 'A') && /([\w$]+(?:[./][\w$<>]+)+)\(/.test(text)) f.method = /([\w$]+(?:[./][\w$<>]+)+)\(/.exec(text)![1];
	if (kind === 'v') f.symbol = text.replace(/^~/, '');
	return f;
}

/** 줄 묶음: 제목 줄 다음부터 빈 줄 전까지 */
function block(lines: string[], start: RegExp): string[] {
	const i = lines.findIndex((l) => start.test(l));
	if (i < 0) return [];
	const out: string[] = [];
	for (let j = i + 1; j < lines.length && lines[j].trim(); j++) out.push(lines[j]);
	return out;
}

export function isHsErr(text: string): boolean {
	return /^#\s+(A fatal error has been detected by the Java Runtime Environment|There is insufficient memory for the Java Runtime Environment to continue)/m.test(text);
}

export function parseHsErr(text: string): HsErr {
	const t = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '');
	if (!isHsErr(t)) throw new Error('JVM 크래시 로그(hs_err_pid*.log)가 아닙니다. 첫 줄이 "# A fatal error has been detected by the Java Runtime Environment" 나 "# There is insufficient memory …" 인 파일을 넣으세요.');
	const lines = t.split('\n');
	const h: HsErr = { kind: 'unknown', outsideJvm: /The crash happened outside the Java Virtual Machine in native code/.test(t), nativeFrames: [], javaFrames: [], libs: [], env: /^Environment Variables:/m.test(t), truncated: !/^END\.\s*$/m.test(t) };

	// ── 머리(# 줄) ──
	const sig = /^#\s+(SIG[A-Z]+|EXCEPTION_[A-Z_]+)\s*\((0x[0-9a-f]+)\)\s+at pc=(0x[0-9a-f]+),\s*pid=(\d+)/im.exec(t);
	if (sig) Object.assign(h, { kind: 'signal', signal: sig[1], signalCode: sig[2], pc: sig[3], pid: Number(sig[4]) });
	if (/^#\s+There is insufficient memory for the Java Runtime Environment to continue/m.test(t)) {
		const a = /^#\s+Native memory allocation \((\w+)\) failed to (?:map|allocate) (\d+) bytes(?:\.?\s*(?:Error detail:|for)\s*(.+?))?\.?\s*$/m.exec(t);
		const where = pick(t, /^#\s+Out of Memory Error \(([^)]+)\)(?:,\s*pid=(\d+))?/m);
		h.kind = 'oom';
		h.oom = {
			how: a?.[1],
			bytes: num(a?.[2]),
			detail: a?.[3]?.trim(),
			where: where?.[0],
			// "may be blocking" 은 Compressed Oops 면 늘 쓰는 문구라, 힙이 낮은 주소에 놓였다는 안내가 함께 있을 때만
			heapBlocking: /Java Heap may be blocking the growth of the native heap/.test(t) && /placed in the first (?:4|32)GB address space/.test(t),
			// "Decrease Java thread stack sizes (-Xss)" 같은 늘 붙는 안내문은 빼고, 오류 줄·위치로만 본다
			thread: /^#\s+Cannot create (?:GC|worker GC) thread|pthread_create failed|unable to create (?:new )?native thread/im.test(t) || /thread|os_linux|os_windows/i.test(where?.[0] ?? '')
		};
		if (where?.[1]) h.pid = Number(where[1]);
		if (/^#\s+Cannot create (?:GC|worker GC) thread/m.test(t)) h.oom.detail ??= 'GC 스레드를 만들지 못함';
	}
	const ie = /^#\s+Internal Error \(([^)]+)\)(?:,\s*pid=(\d+))?/m.exec(t);
	if (ie && h.kind === 'unknown') {
		const msg = /^#\s+((?:guarantee|assert|fatal error|Error|ShouldNotReachHere)\b.*)$/m.exec(t.slice(ie.index + ie[0].length));
		h.kind = 'internal';
		h.internal = { where: ie[1], message: msg?.[1].trim() };
		if (ie[2]) h.pid = Number(ie[2]);
	}
	const jre = pick(t, /^#\s+JRE version:\s*(.*)$/m)?.[0];
	if (jre) {
		// Java(TM) SE Runtime Environment (8.0_202-b08) 처럼 앞에 (TM) 이 올 수 있어 숫자로 시작하는 괄호를 찾는다
		h.jreVersion = /\((\d[^)]*)\)/.exec(jre)?.[1] ?? jre.trim();
		const mj = /^(?:1\.)?(\d+)/.exec(h.jreVersion);
		if (mj) h.javaMajor = Number(mj[1]);
	}
	h.vm = pick(t, /^#\s+Java VM:\s*(.*)$/m)?.[0].trim();
	h.platform = /\b((?:linux|windows|bsd|macos|aix|solaris)-(?:amd64|aarch64|x86|i386|ppc64le|ppc64|s390x|arm|riscv64))\b/.exec(h.vm ?? '')?.[1];
	const pf = lines.findIndex((l) => /^#\s+Problematic frame:/.test(l));
	if (pf >= 0) h.problematic = parseFrame(lines[pf + 1]?.replace(/^#\s*/, '') ?? '');
	if (/^# Core dump will be written|^# Core dumps may be processed/m.test(t)) h.coreDump = 'written';
	// JDK 8 은 ulimit -c 0 일 때도 "Failed to write core dump. Core dumps have been disabled." 라고 쓴다
	else if (/^# No core dump will be written|^# Failed to write core dump\. Core dumps have been disabled/m.test(t)) h.coreDump = 'disabled';
	else if (/^# Failed to write core dump/m.test(t)) h.coreDump = 'failed';

	// ── 요약·스레드 ──
	h.commandLine = pick(t, /^Command Line:\s*(.+)$/m)?.[0].trim();
	h.jvmArgs = pick(t, /^jvm_args:\s*(.+)$/m)?.[0].trim();
	h.javaCommand = pick(t, /^java_command:\s*(.+)$/m)?.[0].trim();
	h.host = pick(t, /^Host:\s*(.+)$/m)?.[0].trim();
	const time = /^[Tt]ime:\s*(.+?)(?:\s+elapsed time:\s*([\d.]+) seconds.*)?$/m.exec(t);
	if (time) h.time = time[1].trim();
	const el = time?.[2] ?? pick(t, /^elapsed time:\s*([\d.]+) seconds/m)?.[0];
	if (el) h.elapsedS = Number(el);
	const cur = /^Current thread \([^)]*\):\s+(\w+)(?:\s+"([^"]*)")?(.*)$/m.exec(t);
	if (cur) h.thread = { type: cur[1], name: cur[2], state: /\[(_thread_\w+)/.exec(cur[3])?.[1], daemon: /\bdaemon\b/.test(cur[3]) };
	else if (/^Current thread is native thread/m.test(t)) h.thread = { type: 'native', daemon: false };
	const ct = /^Current CompileTask:\s*\n\s*(C1|C2|JVMCI)\s*:.*?\s([\w$.]+::[\w$<>]+)\s+\(\d+ bytes\)/m.exec(t);
	if (ct) h.compileTask = { compiler: ct[1], method: ct[2] };
	const free = pick(t, /free space=(\d+)k/)?.[0];
	if (free) h.stackFreeK = Number(free);
	h.nativeFrames = block(lines, /^Native frames:/).map(parseFrame).filter((f): f is Frame => !!f);
	h.javaFrames = block(lines, /^Java frames:/).map(parseFrame).filter((f): f is Frame => !!f);
	const si = /^siginfo:\s*(.+)$/m.exec(t)?.[1];
	if (si) {
		h.siginfo = { code: /si_code: \d+ \((\w+)\)/.exec(si)?.[1], addr: /(?:si_addr|address):?\s*(0x[0-9a-f]+)/i.exec(si)?.[1], op: /\b(reading|writing|executing)\b/.exec(si)?.[1] };
	}

	// ── 프로세스 ──
	// 시작하다 죽으면 힙을 아직 안 잡아 size: 0 MB → 플래그 목록의 MaxHeapSize
	const heap = Number(pick(t, /^Heap address: 0x[0-9a-f]+, size: (\d+) MB/m)?.[0] ?? 0) || Number(pick(t, /^\s*size_t MaxHeapSize\s+= (\d+)/m)?.[0] ?? 0) / 1048576;
	if (heap) h.heapMaxMB = heap;
	const hb = block(lines, /^Heap:\s*$/);
	let totalK = 0;
	let usedK = 0;
	const names: string[] = [];
	for (const l of hb) {
		// JDK 25: "garbage-first heap   total reserved 2031616K, committed 129024K, used 1167K"
		const g = /^ (\S.*?)\s+total (?:reserved \d+K, committed )?(\d+)K, used (\d+)K/.exec(l);
		if (g && !/Metaspace|class space/.test(g[1])) {
			names.push(g[1].trim());
			totalK += Number(g[2]);
			usedK += Number(g[3]);
		}
		const z = /^ (ZHeap|Shenandoah Heap)\s+used (\d+)M, capacity (\d+)M/.exec(l);
		if (z) {
			names.push(z[1]);
			totalK += Number(z[3]) * 1024;
			usedK += Number(z[2]) * 1024;
		}
		const ms = /^\s*Metaspace\s+used (\d+)K,(?: capacity \d+K,)? committed (\d+)K/.exec(l);
		if (ms) h.metaspace = { usedK: Number(ms[1]), committedK: Number(ms[2]) };
	}
	if (names.length) h.heap = { name: names.join(' + '), totalK, usedK };
	const gcName = /\b(g1|parallel|serial|z|shenandoah|cms|epsilon) gc\b/i.exec(h.vm ?? '')?.[1];
	const args = `${h.commandLine ?? ''} ${h.jvmArgs ?? ''}`;
	const GC_LABEL: Record<string, string> = { g1: 'G1', parallel: 'Parallel', serial: 'Serial', z: 'ZGC', shenandoah: 'Shenandoah', cms: 'CMS', epsilon: 'Epsilon' };
	if (gcName) h.gc = GC_LABEL[lc(gcName)];
	else if (/-XX:\+Use(G1|Parallel|ParallelOld|Serial|Z|Shenandoah|ConcMarkSweep)GC/.test(args)) {
		const g = /-XX:\+Use(G1|Parallel|ParallelOld|Serial|Z|Shenandoah|ConcMarkSweep)GC/.exec(args)![1];
		h.gc = { G1: 'G1', Parallel: 'Parallel', ParallelOld: 'Parallel', Serial: 'Serial', Z: 'ZGC', Shenandoah: 'Shenandoah', ConcMarkSweep: 'CMS' }[g];
	} else if (h.heap) h.gc = /garbage-first/.test(h.heap.name) ? 'G1' : /PSYoungGen/.test(h.heap.name) ? 'Parallel' : /par new|concurrent mark-sweep/i.test(h.heap.name) ? 'CMS' : /def new/.test(h.heap.name) ? 'Serial' : /ZHeap/.test(h.heap.name) ? 'ZGC' : /Shenandoah/.test(h.heap.name) ? 'Shenandoah' : undefined;
	const smr = pick(t, /_java_thread_list=0x[0-9a-f]+, length=(\d+)/)?.[0];
	h.threads = smr ? Number(smr) : block(lines, /^Java Threads:/).filter((l) => /JavaThread "/.test(l)).length || undefined;
	for (const l of block(lines, /^Dynamic libraries:/)) {
		const p = /((?:[A-Za-z]:\\|\/)[^\t]*?\.(?:so(?:\.[\d.]+)?|dylib|dll|exe|jnilib))\s*$/i.exec(l)?.[1] ?? /\s(\/\S+\.so[\d.]*)\b/.exec(l)?.[1];
		if (p && !h.libs.includes(p.trim())) h.libs.push(p.trim());
	}

	// ── 시스템 ──
	const cg = block(lines, /^container \(cgroup\) information:/).join('\n');
	if (cg) {
		const lim = /^memory_limit_in_bytes:\s*(\d+)(\s*k)?\s*$/m.exec(cg);
		const use = /^memory_usage_in_bytes:\s*(\d+)(\s*k)?\s*$/m.exec(cg);
		const toK = (m: RegExpExecArray | null) => (m ? (m[2] ? Number(m[1]) : Number(m[1]) / 1024) : undefined);
		h.container = { type: pick(cg, /^container_type:\s*(\S+)/m)?.[0], limitK: toK(lim), usageK: toK(use), cpus: num(pick(cg, /^active_processor_count:\s*(\d+)/m)?.[0]) };
		if (h.container.limitK !== undefined && h.container.limitK > 2 ** 40) h.container.limitK = undefined; // 제한 없음(아주 큰 값)
	}
	const mem = /^Memory:.*?physical (\d+)([kKMG])\s?\((\d+)([kKMG]) free\)(?:,\s*swap (\d+)([kKMG])\s?\((\d+)([kKMG]) free\))?/m.exec(t);
	if (mem) {
		const k = (v: string, u: string) => sizeMB(v, u) * 1024;
		h.memory = { physK: k(mem[1], mem[2]), freeK: k(mem[3], mem[4]), swapK: mem[5] ? k(mem[5], mem[6]) : undefined, swapFreeK: mem[7] ? k(mem[7], mem[8]) : undefined };
	}
	const rl = pick(t, /^rlimit(?: \(soft\/hard\))?:\s*(.+)$/m)?.[0];
	if (rl) {
		h.rlimit = {};
		for (const m of rl.matchAll(/\b([A-Z]+)\s+([^\s,]+)/g)) h.rlimit[m[1]] = m[2];
	}
	h.libc = pick(t, /^libc:\s*(.+)$/m)?.[0].trim();
	// OS: 한 줄(Windows·옛 JDK) 이거나, 다음 줄부터 /etc/os-release·lsb-release 내용
	const q = (k: string) => pick(t, new RegExp(`^${k}="?([^"\\n]+?)"?\\s*$`, 'm'))?.[0];
	// JDK 8·11 은 "OS:DISTRIB_ID=Ubuntu" 처럼 OS: 바로 뒤에 lsb-release 첫 줄을 붙인다
	h.os = pick(t, /^OS:[ \t]*(\S(?![A-Z_]+=).*|(?![A-Z_]+=)\S.*)$/m)?.[0].trim() ?? q('PRETTY_NAME') ?? (q('NAME') ? `${q('NAME')}${q('VERSION_ID') ? ` ${q('VERSION_ID')}` : ''}` : undefined) ?? q('DISTRIB_DESCRIPTION') ?? (q('DISTRIB_ID') ? `${q('DISTRIB_ID')}${q('DISTRIB_RELEASE') ? ` ${q('DISTRIB_RELEASE')}` : ''}` : undefined);
	// JDK 9+ 는 마지막에 END. 를 쓴다 (JDK 8 은 쓰지 않음)
	if ((h.javaMajor ?? 9) < 9) h.truncated = false;
	return h;
}

// ── 라이브러리 구분 ──

const JDK_LIB = /^(?:lib)?(?:jvm|java|jli|verify|zip|nio|net|jimage|management(?:_ext|_agent)?|instrument|attach|j2pkcs11|sunec|prefs|extnet|jsound|splashscreen|awt(?:_xawt|_headless|_lwawt)?|fontmanager|lcms|mlib_image|javajpeg|jawt|freetype|harfbuzz|dt_socket|jdwp|jaas(?:_unix|_nt)?|sctp|rmi|saproc|jsig|syslookup|sspi_bridge|w2k_lsa_auth|unpack|t2k|dcpr|j2gss|j2pcsc|jsdt|le|osxapp|osx|osxui|osxkrb5)\.(?:so|dylib|dll)$/i;
const SYSTEM_LIB =
	/^(?:libc[.-]|libc\.so|libpthread|libdl[.-]|libm[.-]|libm\.so|librt[.-]|ld-linux|ld-musl|libgcc_s|libstdc\+\+|linux-vdso|libz\.so|libnss_|libresolv|libselinux|libcrypt[.-]|libsystem_|libdyld|libobjc|ntdll\.dll|kernel32\.dll|kernelbase\.dll|msvcr\d+\.dll|msvcp\d+\.dll|ucrtbase\.dll|vcruntime\d+(?:_\d)?\.dll|user32\.dll|gdi32\.dll|ws2_32\.dll|ole32\.dll|combase\.dll|advapi32\.dll|win32u\.dll|rpcrt4\.dll)/i;

/** 잘 알려진 JNI 라이브러리 (크래시가 그 안이면 이름으로 짚는다) */
const KNOWN: [RegExp, string][] = [
	[/netty[_-]?(transport[_-]native|tcnative|quiche|resolver|io[_-]?uring|incubator)|netty_tcnative/i, 'Netty 네이티브 전송·TLS'],
	[/jnidispatch|^jna[\d-]*\.dll$|jna\d+\.dll/i, 'JNA'],
	[/sqlitejdbc/i, 'SQLite JDBC'],
	[/rocksdbjni|librocksdb/i, 'RocksDB'],
	[/zstd-jni/i, 'zstd-jni (Zstandard 압축)'],
	[/snappyjava|snappy-\d/i, 'snappy-java'],
	[/lz4-java|liblz4/i, 'lz4-java'],
	[/asyncProfiler/i, 'async-profiler'],
	[/yjpagent/i, 'YourKit 프로파일러'],
	[/jprofilerti/i, 'JProfiler'],
	[/ddprof|ddwaf|javaProfiler/i, 'Datadog 에이전트'],
	[/conscrypt/i, 'Conscrypt (TLS)'],
	[/brotli/i, 'Brotli'],
	[/leveldbjni/i, 'LevelDB JNI'],
	[/opencv_java/i, 'OpenCV'],
	[/tensorflow/i, 'TensorFlow'],
	[/onnxruntime/i, 'ONNX Runtime'],
	[/libtorch|djl_torch/i, 'PyTorch (DJL)'],
	[/jemalloc/i, 'jemalloc (malloc 교체)'],
	[/tcmalloc/i, 'tcmalloc (malloc 교체)'],
	[/jffi|jnr/i, 'JNR·jffi'],
	[/sigar/i, 'Hyperic Sigar'],
	[/jansi/i, 'Jansi'],
	[/wrapper/i, 'Java Service Wrapper'],
	[/lwjgl/i, 'LWJGL'],
	[/swt-/i, 'SWT'],
	[/jacob/i, 'JACOB (COM)'],
	[/ocijdbc|libclntsh/i, 'Oracle OCI JDBC'],
	[/sapjco/i, 'SAP JCo']
];

export function knownLib(name: string): string | undefined {
	return KNOWN.find(([re]) => re.test(basename(name)))?.[1];
}

export function libKind(name: string, path?: string): LibKind {
	const b = basename(name);
	if (JDK_LIB.test(b) || (path && /[\\/](?:jre[\\/])?(?:lib|bin)[\\/](?:server|client)[\\/]|[\\/]jvm[\\/]|openjdk|[\\/]jdk[^\\/]*[\\/]|[\\/]jre[^\\/]*[\\/]/i.test(path) && !knownLib(b))) return 'jdk';
	if (SYSTEM_LIB.test(b) || (path && /^(?:\/lib|\/usr\/lib|\/lib64|\/usr\/lib64|\/System\/|[A-Za-z]:\\Windows\\)/i.test(path) && !/[\\/]jvm[\\/]/.test(path))) return 'system';
	return 'third';
}

const libPath = (h: HsErr, name: string) => h.libs.find((p) => basename(p) === name);
const isJdkMethod = (m?: string) => !!m && /^(java|javax|jdk|sun|com\.sun)\./.test(m);
const LTS = new Set([8, 11, 17, 21, 25]);

export const KIND_LABEL: Record<FrameKind, string> = { C: '네이티브', J: 'JIT 코드', A: 'AOT 코드', j: '인터프리터', V: 'JVM', v: 'JVM 스텁' };

const SIGNAL: Record<string, string> = {
	SIGSEGV: '잘못된 메모리 접근 (SIGSEGV)',
	EXCEPTION_ACCESS_VIOLATION: '잘못된 메모리 접근 (EXCEPTION_ACCESS_VIOLATION)',
	SIGBUS: '매핑한 메모리 접근 실패 (SIGBUS)',
	EXCEPTION_IN_PAGE_ERROR: '매핑한 파일을 읽지 못함 (EXCEPTION_IN_PAGE_ERROR)',
	SIGILL: '이 CPU 가 모르는 명령 (SIGILL)',
	EXCEPTION_ILLEGAL_INSTRUCTION: '이 CPU 가 모르는 명령 (EXCEPTION_ILLEGAL_INSTRUCTION)',
	SIGFPE: '산술 오류 (SIGFPE, 0 으로 나눔 등)',
	EXCEPTION_INT_DIVIDE_BY_ZERO: '0 으로 나눔 (EXCEPTION_INT_DIVIDE_BY_ZERO)',
	SIGABRT: '네이티브 코드가 스스로 중단 (SIGABRT)',
	EXCEPTION_STACK_OVERFLOW: '네이티브 스택 넘침 (EXCEPTION_STACK_OVERFLOW)'
};
const SI_CODE: Record<string, string> = {
	SEGV_MAPERR: '매핑되지 않은 주소',
	SEGV_ACCERR: '권한 없는 주소 (읽기 전용·실행 금지 영역)',
	BUS_ADRERR: '매핑된 파일 범위 밖 (파일이 잘렸거나 디스크가 가득 참)',
	BUS_ADRALN: '정렬되지 않은 주소',
	BUS_OBJERR: '매핑 대상 장치 오류',
	FPE_INTDIV: '정수 0 으로 나눔',
	ILL_ILLOPN: '잘못된 피연산자',
	ILL_ILLOPC: '잘못된 명령 코드'
};

/** 문제 프레임이 가리키는 곳을 사람이 읽는 말로 */
export function whereText(h: HsErr): string | undefined {
	const f = h.problematic;
	if (!f) return;
	if (f.kind === 'C') {
		const lib = f.lib ?? '알 수 없는 라이브러리';
		const k = libKind(lib, libPath(h, lib));
		const known = knownLib(lib);
		return k === 'jdk' ? `JDK 네이티브 라이브러리(${lib})` : k === 'system' ? `시스템 라이브러리(${lib})` : `네이티브 라이브러리(${known ? `${known}, ` : ''}${lib})`;
	}
	if (f.kind === 'V') return `JVM 내부(${f.lib ?? 'libjvm'}${f.symbol ? ` ${f.symbol.replace(/\(.*$/, '')}` : ''})`;
	if (f.kind === 'J' || f.kind === 'A') return `JIT 컴파일된 코드(${f.method ?? f.text})`;
	if (f.kind === 'j') return `인터프리터 실행 중(${f.method ?? f.text})`;
	return `JVM 이 만든 코드 조각(${f.symbol ?? f.text})`;
}

const cmdName = (m: string) => {
	// com.example.Foo.bar → com.example.Foo::bar
	const i = m.lastIndexOf('.');
	return i > 0 ? `${m.slice(0, i)}::${m.slice(i + 1)}` : m;
};

function allFrames(h: HsErr): Frame[] {
	return h.nativeFrames.length ? h.nativeFrames : h.javaFrames;
}

const isJava = (f: Frame) => f.kind === 'J' || f.kind === 'j' || f.kind === 'A';

/**
 * 부른 쪽 첫 프레임: 문제 프레임이 아닌 것 중 JDK·시스템 밖의 첫 프레임.
 * 네이티브 라이브러리 안에서 죽었으면 그 라이브러리를 부른 첫 Java 코드(JDK 밖)
 */
export function firstOwnFrame(h: HsErr): Frame | undefined {
	const p = h.problematic;
	const rest = allFrames(h).filter((f) => f.text !== p?.text);
	if (p?.kind === 'C' && p.lib && libKind(p.lib, libPath(h, p.lib)) === 'third') return rest.find((f) => isJava(f) && f.method && !isJdkMethod(f.method));
	return rest.find((f) => (f.kind === 'C' && f.lib && libKind(f.lib, libPath(h, f.lib)) === 'third') || (isJava(f) && f.method && !isJdkMethod(f.method)));
}

const fmtMB = (k: number) => (k >= 1024 * 1024 ? `${(k / 1048576).toFixed(1)}GB` : `${Math.round(k / 1024)}MB`);

function xmxMB(h: HsErr): number | undefined {
	const all = [...`${h.commandLine ?? ''} ${h.jvmArgs ?? ''}`.matchAll(/-Xmx(\d+)([kKmMgGtT]?)\b/g)];
	if (all.length) {
		const m = all.at(-1)!;
		return sizeMB(m[1], m[2] || 'b');
	}
	return h.heapMaxMB;
}

export function agents(h: HsErr): string[] {
	const out = new Set<string>();
	for (const m of `${h.commandLine ?? ''} ${h.jvmArgs ?? ''}`.matchAll(/-(javaagent|agentpath|agentlib):(\S+)/g)) out.add(`-${m[1]}:${m[2].replace(/=.*$/, '')}`);
	return [...out];
}

const ARGS_SECRET = /(-D[\w.-]*(?:password|passwd|pwd|secret|token|apikey|api[._-]key|credential|private[._-]?key)[\w.-]*=)("[^"]*"|\S+)/gi;

/** 공유용 가리기: 사용자 이름(경로), -D…password= 같은 값 */
export function maskText(s: string): string {
	return s
		.replace(/([A-Za-z]:\\(?:Users|Documents and Settings)\\)([^\\\r\n\t ]+)/gi, '$1<사용자>')
		.replace(/(\/(?:home|Users)\/)([^/\r\n\t ]+)/g, '$1<사용자>')
		.replace(ARGS_SECRET, '$1***');
}

export function hasSecrets(h: HsErr): boolean {
	return new RegExp(ARGS_SECRET.source, 'i').test(`${h.commandLine ?? ''} ${h.jvmArgs ?? ''}`);
}

// ── 진단 ──

export type Report = { headline: string; findings: Finding[] };

export function analyzeHsErr(h: HsErr): Report {
	const F: Finding[] = [];
	const frames = allFrames(h);
	const own = firstOwnFrame(h);
	const xmx = xmxMB(h);
	const lim = h.container?.limitK;
	const musl = h.libs.some((p) => /ld-musl/.test(p)) || /musl/i.test(h.libc ?? '');
	const ags = agents(h);
	const coreCheck =
		h.coreDump === 'disabled'
			? [{ label: '다음에는 코어 덤프를 남기기 (JVM 을 띄우는 셸·서비스 설정에서)', cmd: 'ulimit -c unlimited' }]
			: h.coreDump === 'written' && h.platform?.startsWith('linux')
				? [{ label: '코어 덤프에서 Java·네이티브 스택 보기 (같은 JDK 로)', cmd: 'jhsdb jstack --mixed --exe $JAVA_HOME/bin/java --core core.<pid>' }]
				: [];
	let headline = '';

	if (h.kind === 'oom') {
		const o = h.oom!;
		const facts: string[] = [];
		if (o.how) facts.push(`네이티브 메모리 할당 실패: ${o.how} ${o.bytes !== undefined ? `${o.bytes.toLocaleString()}바이트` : ''}${o.detail ? ` (${o.detail})` : ''}`.trim());
		if (o.where) facts.push(`JVM 위치 ${o.where}`);
		if (lim !== undefined) facts.push(`컨테이너 메모리 한도 ${fmtMB(lim)}${h.container?.usageK !== undefined ? `, 그때 사용 ${fmtMB(h.container.usageK)} (${Math.round((h.container.usageK / lim) * 100)}%)` : ''}`);
		if (xmx !== undefined) facts.push(`최대 힙 ${Math.round(xmx)}MB${lim ? ` (컨테이너 한도의 ${Math.round(((xmx * 1024) / lim) * 100)}%)` : ''}`);
		if (h.metaspace) facts.push(`Metaspace 확보 ${fmtMB(h.metaspace.committedK)}`);
		if (h.threads) facts.push(`Java 스레드 ${h.threads.toLocaleString()}개`);
		if (h.memory?.freeK !== undefined) facts.push(`물리 메모리 남은 것 ${fmtMB(h.memory.freeK)}${h.memory.swapK !== undefined ? `, 스왑 ${h.memory.swapK ? fmtMB(h.memory.swapK) : '없음'}` : ''}`);
		const causes: string[] = [];
		const ml = /-XX:MallocLimit=(\S+)/.exec(`${h.commandLine ?? ''} ${h.jvmArgs ?? ''}`)?.[1];
		if (ml) {
			facts.push(`-XX:MallocLimit=${ml} 이 켜져 있음`);
			causes.push(`-XX:MallocLimit=${ml} 한도에 걸림: 실제 메모리가 모자란 것이 아니라 JVM 이 정한 한도를 넘어 멈춘 것. 한도를 늘리거나 NMT 로 어느 영역이 늘었는지 보세요`);
		}
		if (lim !== undefined && xmx !== undefined && (xmx * 1024) / lim >= 0.75)
			causes.push(`컨테이너 한도(${fmtMB(lim)})에 비해 힙(${Math.round(xmx)}MB)이 너무 큼: 힙 밖(Metaspace·스레드 스택·코드 캐시·다이렉트 버퍼·GC 자료구조)에 쓸 자리가 모자람. 보통 힙은 한도의 50~75%`);
		if ((h.threads ?? 0) >= 500) causes.push(`스레드가 많음 (${h.threads!.toLocaleString()}개): 스레드마다 스택(-Xss, 기본 1MB)을 잡음. 무한히 늘어나는 스레드 풀·요청마다 새 스레드`);
		else if (o.thread)
			causes.push(`스레드를 새로 만들지 못함${h.threads ? '' : ' (시작하는 중)'}: 프로세스·컨테이너의 스레드 수 제한(ulimit -u, docker --pids-limit, K8s 파드 PID 제한)에 걸렸거나 스택(-Xss)을 잡을 메모리가 없음. GC·JIT 스레드 수(-XX:ParallelGCThreads·ConcGCThreads·CICompilerCount)는 CPU 수를 따름`);
		if (o.heapBlocking) causes.push('Compressed Oops 로 힙이 낮은 주소(4GB 아래)를 차지해 네이티브 힙이 자랄 자리가 없음 (힙이 32GB 보다 훨씬 작은데 주소 공간이 막힐 때)');
		causes.push('다이렉트 버퍼·JNI 라이브러리·스레드 등 힙 밖 메모리가 계속 늚 (누수)', '같은 서버·노드의 다른 프로세스가 메모리를 다 씀, 스왑 없음');
		const checks = [
			{ label: '힙 밖 메모리를 나눠 보기 (재시작할 때 켜고, 늘어나는 항목 비교)', cmd: '-XX:NativeMemoryTracking=summary\njcmd <pid> VM.native_memory summary' },
			{ label: '컨테이너에서는 힙을 비율로 낮게 (한도의 50~75%)', cmd: '-XX:MaxRAMPercentage=70.0' },
			{ label: '스레드 수 보기 (스레드 덤프)', cmd: 'jcmd <pid> Thread.print | grep -c "^\\""' },
			...(o.thread ? [{ label: '스레드 수 제한 보기 (프로세스·컨테이너)', cmd: 'ulimit -u\ncat /sys/fs/cgroup/pids.max /sys/fs/cgroup/pids.current' }] : []),
			...(o.heapBlocking ? [{ label: '힙을 4GB 위 주소에 두기', cmd: '-XX:HeapBaseMinAddress=4g' }] : []),
			{ label: '커널 OOM Killer 기록도 함께 (리눅스)', cmd: 'dmesg -T | grep -i -E "oom|killed process"' }
		];
		F.push({ level: 'error', title: '네이티브 메모리 부족으로 JVM 이 끝남 (힙 OutOfMemoryError 가 아님)', facts, causes, checks: [...checks, ...coreCheck] });
		headline = `네이티브 메모리 부족${o.detail ? ` — ${o.detail}` : ''}`;
	} else if (h.kind === 'internal' && /OutOfMemory encountered: (.+)/.test(h.internal!.message ?? '')) {
		// -XX:+CrashOnOutOfMemoryError: 힙 OutOfMemoryError 가 나면 JVM 이 일부러 멈추며 debug.cpp 의 fatal 로 남긴다
		const what = /OutOfMemory encountered: (.+)/.exec(h.internal!.message!)![1].trim();
		const facts = [`OutOfMemoryError: ${what}`, '-XX:+CrashOnOutOfMemoryError 가 켜져 있어 JVM 이 일부러 멈춤 (JVM 버그가 아님)'];
		if (h.heap) facts.push(`힙 ${h.heap.name}: ${fmtMB(h.heap.usedK)} / ${fmtMB(h.heap.totalK)} 사용`);
		if (xmx !== undefined) facts.push(`최대 힙 ${Math.round(xmx)}MB`);
		if (h.thread) facts.push(`스레드: ${h.thread.type}${h.thread.name ? ` "${h.thread.name}"` : ''}`);
		const heapSpace = /Java heap space|GC overhead/.test(what);
		F.push({
			level: 'error',
			title: `힙 부족(OutOfMemoryError: ${what})으로 JVM 을 멈춤`,
			facts,
			causes: heapSpace
				? ['힙(-Xmx)이 처리량에 비해 작음', '메모리 누수: 컬렉션·캐시·세션에 객체가 계속 쌓임', '한 번에 큰 데이터(파일·쿼리 결과 전체)를 메모리에 올림']
				: [`${what} 은 힙이 아닌 영역(Metaspace·스레드·다이렉트 메모리)이 모자란 것`],
			checks: [
				{ label: '다음에 힙 덤프를 남기기 (멈추기 전에 씀)', cmd: '-XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/tmp' },
				{ label: '살아 있을 때 많이 차지한 클래스 보기', cmd: 'jcmd <pid> GC.class_histogram' },
				...coreCheck
			],
			link: { slug: 'heap-histo', label: '힙 히스토그램 분석' }
		});
		headline = `힙 부족 — OutOfMemoryError: ${what} (CrashOnOutOfMemoryError)`;
	} else if (h.kind === 'internal') {
		const ie = h.internal!;
		const facts = [`JVM 내부 검사 실패: ${ie.where}`, ...(ie.message ? [ie.message] : []), ...(h.thread ? [`스레드: ${h.thread.type}${h.thread.name ? ` "${h.thread.name}"` : ''}`] : [])];
		F.push({
			level: 'error',
			title: `JVM 내부 오류: ${ie.where}`,
			facts,
			causes: ['JVM 버그: 같은 메이저 버전의 최신 업데이트에서 고쳐졌을 수 있음', 'Unsafe·JNI·에이전트가 JVM 자료구조를 망가뜨림', '메모리(RAM) 하드웨어 불량'],
			checks: [{ label: '오류 위치·메시지로 JDK 버그 찾기 (bugs.openjdk.org 검색어)', cmd: `${ie.where.replace(/:\d+$/, '')} ${ie.message ?? ''}`.trim() }, ...coreCheck]
		});
		headline = `JVM 내부 오류 — ${ie.where}`;
	} else if (h.kind === 'signal') {
		const s = h.signal!;
		const where = whereText(h);
		const desc = SIGNAL[s] ?? s;
		const facts: string[] = [`${s} (${h.signalCode}) pc=${h.pc}`];
		if (h.siginfo?.addr) {
			const a = BigInt(h.siginfo.addr);
			facts.push(`${h.siginfo.op === 'writing' ? '쓰려던' : h.siginfo.op === 'executing' ? '실행하려던' : h.siginfo.op === 'reading' ? '읽으려던' : '접근한'} 주소 ${h.siginfo.addr}${a < 0x1000n ? ' (null 근처: null 포인터 + 오프셋)' : ''}${h.siginfo.code ? ` — ${SI_CODE[h.siginfo.code] ?? h.siginfo.code}` : ''}`);
		}
		if (h.problematic) facts.push(`문제 프레임: ${h.problematic.kind}  ${h.problematic.text}`);
		if (h.thread) facts.push(`스레드: ${h.thread.type}${h.thread.name ? ` "${h.thread.name}"` : ''}${h.thread.state ? ` (${h.thread.state})` : ''}`);
		if (own) facts.push(`부른 쪽 첫 프레임 (JDK·시스템 밖): ${own.method ?? own.lib ?? own.text}`);
		if (h.outsideJvm) facts.push('JVM 이 "JVM 밖 네이티브 코드에서 났다" 고 판단함');
		if (h.stackFreeK !== undefined && h.stackFreeK < 32) facts.push(`스레드 스택이 거의 다 참 (남은 ${h.stackFreeK}KB)`);
		const causes: string[] = [];
		const checks: Finding['checks'] = [];
		const f = h.problematic;
		const unsafe = frames.some((x) => /\bUnsafe\b|DirectByteBuffer|MappedByteBuffer|ByteBuffer\.(get|put)/.test(x.text));
		if (s === 'SIGBUS' || s === 'EXCEPTION_IN_PAGE_ERROR')
			causes.push('MappedByteBuffer·mmap 으로 연 파일을 다른 프로세스·스레드가 잘랐거나(truncate) 지움', '디스크·/tmp·/dev/shm 이 가득 참 (컨테이너의 /dev/shm 기본 64MB, JVM 의 hsperfdata)', '네트워크 파일 시스템(NFS·SMB)에 있는 파일을 매핑함');
		if (s === 'SIGILL' || s === 'EXCEPTION_ILLEGAL_INSTRUCTION') causes.push('이 CPU 가 지원하지 않는 명령: 다른 CPU(AVX2·AVX-512·ARM 확장)용으로 빌드된 네이티브 라이브러리, 가상 머신·컨테이너가 CPU 기능을 숨김');
		if (s === 'SIGABRT') causes.push('네이티브 코드가 스스로 멈춤: glibc 가 힙 손상(double free·corrupted)을 발견했거나 C++ 예외·assert. 표준 오류(stderr) 로그에 바로 앞 메시지가 남음');
		if (s === 'EXCEPTION_STACK_OVERFLOW' || (h.stackFreeK !== undefined && h.stackFreeK < 32)) causes.push('깊은 재귀(네이티브·JNI 콜백 포함)이거나 스레드 스택(-Xss)이 작음');
		if (!f) causes.push('문제 프레임이 기록되지 않음: 아래 스택과 스레드를 보세요');
		else if (f.kind === 'C') {
			const lib = f.lib ?? '';
			const k = libKind(lib, libPath(h, lib));
			if (k === 'third') {
				causes.push(`${knownLib(lib) ?? lib} 의 버그이거나 JDK·OS 와 버전이 맞지 않음: 그 라이브러리를 최신으로`, '이미 닫은(close) 네이티브 객체를 다시 쓰거나 여러 스레드가 잠금 없이 같이 씀 (해제 뒤 사용)', 'JNI 로 넘긴 버퍼·배열·길이가 맞지 않음');
				if (musl) causes.push('Alpine(musl libc) 위에서 glibc 용으로 빌드된 네이티브 라이브러리를 씀: musl 용 빌드나 glibc 기반 이미지로');
				checks.push({ label: 'JNI 호출 검사를 켜고 재현 (느려지므로 테스트 환경에서)', cmd: '-Xcheck:jni' });
				const p = libPath(h, lib);
				if (p) checks.push({ label: '그 라이브러리 파일 (어느 jar 에서 풀렸는지·버전)', cmd: p });
			} else if (k === 'system') {
				causes.push('시스템 라이브러리는 대개 부른 쪽이 원인: 잘못된 주소·길이를 넘긴 JNI 라이브러리·Unsafe·다이렉트 버퍼');
				if (unsafe) causes.push('Unsafe·DirectByteBuffer 로 이미 해제됐거나 범위 밖인 네이티브 메모리에 접근');
				if (own) causes.push(`부른 쪽: ${own.method ?? own.lib}`);
				causes.push('같은 메모리를 두 번 해제하는 등 네이티브 힙 손상 (malloc 교체 라이브러리 jemalloc·tcmalloc 포함)');
				checks.push({ label: 'JNI 호출 검사를 켜고 재현', cmd: '-Xcheck:jni' });
			} else {
				if (/zip/i.test(lib)) causes.unshift('실행 중에 JAR·ZIP 파일을 덮어씀 (배포가 실행 중인 jar 를 바꿈): 새 파일로 바꾼 뒤 재시작');
				if (/awt|fontmanager|freetype|lcms|mlib/i.test(lib)) causes.unshift('AWT·폰트·이미지 처리: 서버에서는 -Djava.awt.headless=true, 폰트 패키지(fontconfig) 확인');
				causes.push('JDK 네이티브 코드의 버그: 같은 메이저 버전의 최신 업데이트로', 'Unsafe·JNI 가 넘긴 잘못된 메모리');
			}
		} else if (f.kind === 'V') {
			const gcThread = /GC|Gang|Parallel|G1|ZDriver|ZWorker|Shenandoah|ConcurrentMark|Refine/i.test(`${h.thread?.type ?? ''} ${h.thread?.name ?? ''}`) || /\b(G1|PS|ZGC|Z[A-Z]\w+|Shenandoah|ParallelScavenge|CardTable|OopClosure|MarkSweep|Scavenge)/.test(f.symbol ?? '');
			const compiler = !!h.compileTask || /Compiler/i.test(`${h.thread?.type ?? ''} ${h.thread?.name ?? ''}`) || /\b(Compile|Parse|PhaseIdealLoop|PhaseOutput|Matcher|GraphKit|LIRGenerator)/.test(f.symbol ?? '');
			if (compiler) {
				causes.push('JIT 컴파일러(C2·C1) 버그: 컴파일하던 메서드를 제외하면 피할 수 있음', 'JDK 최신 업데이트에서 고쳐졌을 수 있음');
				if (h.compileTask) checks.push({ label: `컴파일하던 메서드(${h.compileTask.compiler}) 제외하기`, cmd: `-XX:CompileCommand=exclude,${h.compileTask.method}` });
			} else if (gcThread) {
				causes.push(`GC${h.gc ? `(${h.gc})` : ''} 중 망가진 객체를 만남: Unsafe·JNI·에이전트가 힙을 잘못 씀`, 'GC 버그: 같은 메이저 버전의 최신 업데이트로, 또는 다른 GC 로 재현되는지', '메모리(RAM) 하드웨어 불량: 같은 서버에서만 나면 의심');
				checks.push({ label: '힙 검증을 켜고 재현 (매우 느림, 테스트 환경에서)', cmd: '-XX:+UnlockDiagnosticVMOptions -XX:+VerifyBeforeGC -XX:+VerifyAfterGC' });
			} else if (/^Unsafe_/.test(f.symbol ?? '')) {
				// Unsafe_PutLong·Unsafe_SetNativeAddress 등: JVM 이 Unsafe 호출을 대신 하다 넘겨받은 주소에서 죽음 (실제로 재현해 확인)
				causes.push(`Unsafe 로 잘못된 주소에 읽고 씀 (JVM 버그가 아님): ${own ? `부른 쪽 ${own.method ?? own.text}` : 'Unsafe 를 부른 코드'} 가 넘긴 주소·길이를 보세요`, '이미 해제한 다이렉트 메모리(freeMemory·Cleaner 로 풀린 DirectByteBuffer)를 다시 씀', 'Netty·Kryo·Chronicle 처럼 Unsafe 를 쓰는 라이브러리가 JDK 버전과 맞지 않음');
			} else causes.push('JVM 버그: 같은 메이저 버전의 최신 업데이트에서 고쳐졌을 수 있음', 'Unsafe·JNI·에이전트가 JVM 자료구조를 망가뜨림', '메모리(RAM) 하드웨어 불량');
			if (ags.length) causes.push(`Java 에이전트(${ags.map((a) => basename(a.replace(/^-\w+:/, ''))).join(', ')})가 바이트코드·JVM 을 건드림: 빼고 재현되는지`);
			if (f.symbol) checks.push({ label: '문제 함수로 JDK 버그 찾기 (bugs.openjdk.org 검색어)', cmd: f.symbol.replace(/\(.*$/, '') });
		} else if (f.kind === 'J' || f.kind === 'A') {
			if (unsafe) causes.push('Unsafe·DirectByteBuffer 로 잘못된·이미 해제된 메모리에 접근 (JIT 코드 안에 인라인됨)');
			causes.push('JIT 컴파일러(C2·C1) 버그: 이 메서드 컴파일을 빼면 재현되지 않는지', 'JDK 최신 업데이트에서 고쳐졌을 수 있음');
			if (ags.length) causes.push(`Java 에이전트(${ags.map((a) => basename(a.replace(/^-\w+:/, ''))).join(', ')})가 만든 바이트코드`);
			if (f.method) checks.push({ label: '이 메서드를 JIT 컴파일에서 빼기 (임시 우회)', cmd: `-XX:CompileCommand=exclude,${cmdName(f.method)}` });
		} else if (f.kind === 'j') {
			causes.push('Unsafe·JNI 로 잘못된 주소를 읽거나 씀', '바이트코드를 바꾸는 에이전트', 'JVM 버그');
		} else {
			causes.push('Unsafe.copyMemory·배열 복사 대상 메모리가 잘못됨 (해제된 DirectByteBuffer, 잘린 MappedByteBuffer)', 'JVM 버그');
		}
		F.push({ level: 'error', title: `${desc}${where ? ` — ${where}` : ''}`, facts, causes, checks: [...checks, ...coreCheck] });
		headline = `${desc}${where ? ` — ${where}` : ''}`;
	} else {
		headline = 'JVM 크래시 (종류를 알아내지 못함)';
		F.push({ level: 'warning', title: headline, facts: ['머리 부분(# 줄)에서 신호·메모리 부족·내부 오류를 찾지 못했습니다'], causes: ['로그가 잘렸거나 아주 오래된·다른 JVM 의 형식'], checks: [] });
	}

	// ── 덧붙이는 진단 ──
	if (h.kind !== 'oom' && lim !== undefined && xmx !== undefined && (xmx * 1024) / lim >= 0.8)
		F.push({
			level: 'warning',
			title: `힙이 컨테이너 메모리 한도의 ${Math.round(((xmx * 1024) / lim) * 100)}%`,
			facts: [`최대 힙 ${Math.round(xmx)}MB, 컨테이너 한도 ${fmtMB(lim)}`],
			causes: ['힙 밖 메모리(Metaspace·스레드·코드 캐시·다이렉트 버퍼)가 모자라 네이티브 메모리 부족이나 컨테이너 OOM Kill 로 이어지기 쉬움'],
			checks: [{ label: '힙은 한도의 50~75% 로', cmd: '-XX:MaxRAMPercentage=70.0' }]
		});
	const thirdLibs = h.libs.filter((p) => libKind(basename(p), p) === 'third' && !/\.(exe)$/i.test(p) && !/\/bin\/java$/.test(p));
	const pfLib = h.problematic?.kind === 'C' ? h.problematic.lib : undefined;
	const others = thirdLibs.filter((p) => basename(p) !== pfLib);
	if (others.length)
		F.push({
			level: 'info',
			title: `JDK·OS 밖 네이티브 라이브러리 ${others.length}개`,
			facts: others.slice(0, 20).map((p) => `${basename(p)}${knownLib(basename(p)) ? ` (${knownLib(basename(p))})` : ''} — ${p}`),
			causes: ['JNI 라이브러리는 JVM 힙·스택을 직접 건드릴 수 있어, 크래시 위치가 JVM 이어도 원인일 수 있음'],
			checks: []
		});
	if (ags.length)
		F.push({
			level: h.problematic?.kind === 'V' || h.problematic?.kind === 'J' ? 'warning' : 'info',
			title: `Java 에이전트 ${ags.length}개`,
			facts: ags,
			causes: ['APM·프로파일러 에이전트는 바이트코드를 바꾸고 JVMTI 로 JVM 내부를 건드림: 빼고 재현되는지, 에이전트 버전이 이 JDK 를 지원하는지'],
			checks: []
		});
	if (h.javaMajor !== undefined && !LTS.has(h.javaMajor))
		F.push({ level: 'warning', title: `JDK ${h.javaMajor} 는 LTS 가 아님`, facts: [`JRE ${h.jreVersion}`], causes: ['LTS 가 아닌 버전은 다음 버전이 나오면 업데이트가 끊겨 크래시 버그 수정도 받지 못함: LTS(8·11·17·21·25)로'], checks: [] });
	if (h.elapsedS !== undefined && h.elapsedS < 60)
		F.push({ level: 'info', title: `시작 ${Math.round(h.elapsedS)}초 만에 크래시`, facts: [`가동 시간 ${h.elapsedS}초`], causes: ['시작할 때 읽는 네이티브 라이브러리·JVM 옵션·에이전트 문제일 가능성이 큼 (매번 재현되면 옵션을 하나씩 빼 보기)'], checks: [] });
	if (h.truncated) F.push({ level: 'info', title: '로그가 끝까지 기록되지 않음', facts: ['마지막 줄 "END." 가 없습니다'], causes: ['기록 중 디스크가 가득 찼거나 프로세스가 강제로 끝남: 보이는 부분까지만 분석했습니다'], checks: [] });
	return { headline, findings: F };
}

export function uptimeText(s: number): string {
	const d = Math.floor(s / 86400);
	const hh = Math.floor((s % 86400) / 3600);
	const mm = Math.floor((s % 3600) / 60);
	return d ? `${d}일 ${hh}시간` : hh ? `${hh}시간 ${mm}분` : mm ? `${mm}분 ${Math.round(s % 60)}초` : `${Math.round(s)}초`;
}

/** 공유용 요약 (mask: 사용자 이름·비밀번호 값 가리기). 환경 변수·레지스터는 넣지 않는다 */
export function summaryText(h: HsErr, r: Report, mask = true): string {
	const m = (s: string) => (mask ? maskText(s) : s);
	const L: string[] = [];
	L.push(`[요약] ${m(r.headline)}`);
	if (h.jreVersion) L.push(`[JDK] ${h.jreVersion}${h.gc ? `, ${h.gc} GC` : ''}${h.platform ? `, ${h.platform}` : ''}`);
	const osLine = [h.os, h.host].filter(Boolean).map((x) => m(x!)).join(' / ');
	if (osLine) L.push(`[OS] ${osLine}`);
	if (h.elapsedS !== undefined) L.push(`[가동] ${uptimeText(h.elapsedS)}${h.time ? ` (${h.time})` : ''}`);
	const mem: string[] = [];
	if (h.heapMaxMB ?? xmxMB(h)) mem.push(`최대 힙 ${Math.round((h.heapMaxMB ?? xmxMB(h))!)}MB`);
	if (h.heap) mem.push(`힙 사용 ${fmtMB(h.heap.usedK)} / ${fmtMB(h.heap.totalK)}`);
	if (h.metaspace) mem.push(`Metaspace ${fmtMB(h.metaspace.usedK)}`);
	if (h.threads !== undefined) mem.push(`스레드 ${h.threads}개`);
	if (h.container?.limitK !== undefined) mem.push(`컨테이너 한도 ${fmtMB(h.container.limitK)}`);
	if (mem.length) L.push(`[메모리] ${mem.join(', ')}`);
	for (const f of r.findings) {
		L.push(`- ${m(f.title)}`);
		for (const x of f.facts) L.push(`    · ${m(x)}`);
	}
	const fr = allFrames(h);
	if (fr.length) {
		L.push(`[스택] ${h.thread ? `${h.thread.type}${h.thread.name ? ` "${m(h.thread.name)}"` : ''}` : ''}`.trimEnd());
		for (const f of fr.slice(0, 15)) L.push(`  ${f.kind}  ${m(f.text)}`);
		if (fr.length > 15) L.push(`  … ${fr.length - 15}줄 더`);
	}
	const args = h.commandLine ?? [h.jvmArgs, h.javaCommand].filter(Boolean).join(' ');
	if (args) L.push(`[실행 인자] ${m(args)}`);
	return L.join('\n');
}
