/**
 * 컨테이너 안 JVM 메모리.
 * - paketo(): Paketo 메모리 계산기(libjvm calc + helper)와 같은 계산. 원본 Go 코드를 컴파일해 대조했다.
 * - ergonomics(): 옵션 없이 띄웠을 때 HotSpot 이 고르는 힙·GC·CPU 수. eclipse-temurin 17/21/25 컨테이너에서 잰 값과 대조했다.
 */

export const Ki = 1024;
export const Mi = 1024 * Ki;
export const Gi = 1024 * Mi;
export const Ti = 1024 * Gi;

/** 512m, 1g, 1.5G, 512Mi, 2Gi, 1073741824, 500M(=MiB) → 바이트. K8s 의 십진 단위(500M=500×10⁶)는 따로 k8s: true */
export function parseMem(s: string, opt: { k8s?: boolean } = {}): number | null {
	const m = /^\s*(\d+(?:\.\d+)?)\s*([kmgtKMGTE]?)(i?)([bB]?)\s*$/.exec(s);
	if (!m) return null;
	const n = parseFloat(m[1]);
	const u = m[2].toLowerCase();
	const binary = m[3] === 'i' || !opt.k8s;
	const base = binary ? 1024 : 1000;
	const pow = { '': 0, k: 1, m: 2, g: 3, t: 4, e: 6 }[u] ?? 0;
	// K8s 에서 소문자 m 은 밀리(1/1000)라 메모리에 쓰면 거의 0 이 된다
	if (opt.k8s && m[2] === 'm' && !m[3]) return n / 1000;
	return Math.floor(n * base ** pow);
}

/** 사람이 읽기 좋은 크기: 1.5 GiB, 512 MiB */
export function fmtMem(b: number, digits = 1): string {
	if (b >= Gi) return `${+(b / Gi).toFixed(digits)} GiB`;
	if (b >= Mi) return `${+(b / Mi).toFixed(digits)} MiB`;
	if (b >= Ki) return `${+(b / Ki).toFixed(digits)} KiB`;
	return `${b} B`;
}

/** Paketo Size.String(): KiB 로 내림한 뒤 나눠떨어지는 가장 큰 단위 */
export function paketoSize(v: number): string {
	const b = Math.trunc(v / Ki);
	if (b === 0) return '0';
	if (b % Gi === 0) return `${b / Gi}T`;
	if (b % Mi === 0) return `${b / Mi}G`;
	if (b % Ki === 0) return `${b / Ki}M`;
	return `${b}K`;
}

const SIZE_RE = '(\\d+)([kmgtKMGT]?)';
function flagSize(s: string): number {
	const m = new RegExp(`^${SIZE_RE}$`).exec(s)!;
	const p = { '': 0, k: 1, m: 2, g: 3, t: 4 }[m[2].toLowerCase()]!;
	return Number(m[1]) * 1024 ** p;
}

/** JAVA_TOOL_OPTIONS 를 낱말로 (go-shellwords 처럼 따옴표·역슬래시 처리) */
export function shellWords(s: string): string[] {
	const out: string[] = [];
	let cur = '';
	let has = false;
	let q: string | null = null;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (q) {
			if (c === q) q = null;
			else if (c === '\\' && q === '"' && i + 1 < s.length) cur += s[++i];
			else cur += c;
		} else if (c === '"' || c === "'") {
			q = c;
			has = true;
		} else if (c === '\\' && i + 1 < s.length) {
			cur += s[++i];
			has = true;
		} else if (/\s/.test(c)) {
			if (has || cur) out.push(cur);
			cur = '';
			has = false;
		} else cur += c;
	}
	if (q) throw new Error('따옴표가 닫히지 않았습니다');
	if (has || cur) out.push(cur);
	return out;
}

export type Region = { key: 'heap' | 'metaspace' | 'codeCache' | 'direct' | 'stack' | 'headroom'; label: string; flag: string; bytes: number; user: boolean };

export type PaketoInput = {
	total: number | null; // 컨테이너 메모리 제한 (null = 제한 없음 → 1G 로 계산)
	threads: number; // BPL_JVM_THREAD_COUNT (기본 250)
	headroom: number; // BPL_JVM_HEAD_ROOM % (기본 0)
	loadedClasses?: number | null; // BPL_JVM_LOADED_CLASS_COUNT (주면 아래 셋은 무시)
	jvmClasses: number;
	appClasses: number;
	agentClasses?: number;
	adjustment?: string; // BPL_JVM_CLASS_ADJUSTMENT: "120%" 또는 "1000"
	opts?: string; // JAVA_TOOL_OPTIONS 에 이미 있는 값
};
export type PaketoResult =
	| { ok: true; total: number; loaded: number; regions: Region[]; javaToolOptions: string; calculated: string }
	| { ok: false; total: number; loaded: number; error: string; need: number; regions: Region[] };

export const CLASS_SIZE = 5_800;
export const CLASS_OVERHEAD = 14_000_000;
export const CLASS_LOAD_FACTOR = 0.35;
const MAX_JVM = 64 * Ti;

export function loadedClassCount(i: Pick<PaketoInput, 'loadedClasses' | 'jvmClasses' | 'appClasses' | 'agentClasses' | 'adjustment'>): number {
	if (i.loadedClasses != null) return Math.trunc(i.loadedClasses);
	let stat = 0;
	let factor = 100;
	const adj = (i.adjustment ?? '').trim();
	if (adj.endsWith('%')) factor = parseInt(adj, 10) || 0;
	else if (adj) stat = parseInt(adj, 10) || 0;
	const totalClasses = (i.jvmClasses + i.appClasses + (i.agentClasses ?? 0) + stat) * (factor / 100);
	return Math.trunc(totalClasses * CLASS_LOAD_FACTOR);
}

export function paketo(i: PaketoInput): PaketoResult {
	const total = i.total == null ? Gi : Math.min(i.total, MAX_JVM);
	const loaded = loadedClassCount(i);
	let direct = { v: 10 * Mi, user: false };
	let heap: { v: number; user: boolean } | null = null;
	let meta: { v: number; user: boolean } | null = null;
	let code = { v: 240 * Mi, user: false };
	let stack = { v: 1 * Mi, user: false };
	for (const f of shellWords(i.opts ?? '')) {
		const t = f.trim();
		let m: RegExpExecArray | null;
		if ((m = new RegExp(`^-XX:MaxDirectMemorySize=(${SIZE_RE})$`).exec(t))) direct = { v: flagSize(m[1]), user: true };
		else if ((m = new RegExp(`^-Xmx(${SIZE_RE})$`).exec(t))) heap = { v: flagSize(m[1]), user: true };
		else if ((m = new RegExp(`^-XX:MaxMetaspaceSize=(${SIZE_RE})$`).exec(t))) meta = { v: flagSize(m[1]), user: true };
		else if ((m = new RegExp(`^-XX:ReservedCodeCacheSize=(${SIZE_RE})$`).exec(t))) code = { v: flagSize(m[1]), user: true };
		else if ((m = new RegExp(`^-Xss(${SIZE_RE})$`).exec(t))) stack = { v: flagSize(m[1]), user: true };
	}
	meta ??= { v: CLASS_OVERHEAD + CLASS_SIZE * loaded, user: false };
	const fixed = direct.v + meta.v + code.v + stack.v * i.threads;
	const headroom = Math.trunc((i.headroom / 100) * total);
	const regionsOf = (h: number): Region[] => [
		{ key: 'heap', label: '힙', flag: `-Xmx${paketoSize(h)}`, bytes: h, user: !!heap?.user },
		{ key: 'metaspace', label: 'Metaspace', flag: `-XX:MaxMetaspaceSize=${paketoSize(meta!.v)}`, bytes: meta!.v, user: meta!.user },
		{ key: 'codeCache', label: '코드 캐시', flag: `-XX:ReservedCodeCacheSize=${paketoSize(code.v)}`, bytes: code.v, user: code.user },
		{ key: 'direct', label: 'Direct 메모리', flag: `-XX:MaxDirectMemorySize=${paketoSize(direct.v)}`, bytes: direct.v, user: direct.user },
		{ key: 'stack', label: `스레드 스택 ×${i.threads}`, flag: `-Xss${paketoSize(stack.v)}`, bytes: stack.v * i.threads, user: stack.user },
		{ key: 'headroom', label: '여유분', flag: '', bytes: headroom, user: false }
	];
	const need = Math.ceil(fixed / (1 - Math.min(i.headroom, 99.99) / 100));
	if (fixed > total)
		return { ok: false, total, loaded, need, regions: regionsOf(0), error: `고정 영역(${paketoSize(fixed)})이 메모리 ${paketoSize(total)} 보다 큽니다` };
	const nonHeap = fixed + headroom;
	if (nonHeap > total) return { ok: false, total, loaded, need, regions: regionsOf(0), error: `힙 밖 영역(${paketoSize(nonHeap)})이 메모리 ${paketoSize(total)} 보다 큽니다` };
	const h = heap ? heap.v : total - nonHeap;
	if (h + nonHeap > total) return { ok: false, total, loaded, need: h + need, regions: regionsOf(h), error: `모든 영역(${paketoSize(h + nonHeap)})이 메모리 ${paketoSize(total)} 보다 큽니다` };
	// Paketo 가 붙이는 순서: Direct, 힙, Metaspace, 코드 캐시, 스택 (사용자가 정한 것은 빼고)
	const calc: string[] = [];
	if (!direct.user) calc.push(`-XX:MaxDirectMemorySize=${paketoSize(direct.v)}`);
	if (!heap?.user) calc.push(`-Xmx${paketoSize(h)}`);
	if (!meta.user) calc.push(`-XX:MaxMetaspaceSize=${paketoSize(meta.v)}`);
	if (!code.user) calc.push(`-XX:ReservedCodeCacheSize=${paketoSize(code.v)}`);
	if (!stack.user) calc.push(`-Xss${paketoSize(stack.v)}`);
	const values = i.opts ? [i.opts, ...calc] : calc;
	return { ok: true, total, loaded, regions: regionsOf(h), javaToolOptions: values.join(' '), calculated: calc.join(' ') };
}

// ── JVM 기본 동작 (HotSpot ergonomics) ──

export type Ergo = {
	/** 8·11 은 jvmmem.ts(옵션 점검의 컨테이너 힙)가 쓴다: 8 은 서버급이면 Parallel */
	jdk: 8 | 11 | 17 | 21 | 25;
	/** 컨테이너 메모리 제한 (null = 제한 없음: 호스트 메모리) */
	mem: number | null;
	host: number; // 제한이 없거나 제한이 더 클 때 쓰는 호스트(노드) 메모리
	cpus: number | null; // --cpus / limits.cpu (null = 제한 없음)
	hostCpus: number;
	maxRamPct?: number | null; // -XX:MaxRAMPercentage
	minRamPct?: number | null;
	initialRamPct?: number | null;
	gc?: 'auto' | 'G1' | 'Serial' | 'Parallel' | 'Z';
	/** -XX:MaxRAM: 힙 크기를 셀 때만 메모리를 이만큼으로 본다 (서버급 판단은 실제 메모리) */
	maxRam?: number | null;
};
export type ErgoResult = {
	phys: number;
	cpuCount: number;
	gc: 'G1' | 'Serial' | 'Parallel' | 'Z';
	gcReason: string;
	maxHeap: number;
	/** 최대 힙이 어디서 왔나: 메모리 × MaxRAMPercentage · 작은 메모리의 MinRAMPercentage · 기본 최대 힙(126MB) · compressed oops 한계 */
	maxFrom: 'MaxRAMPercentage' | 'MinRAMPercentage' | '기본 최대 힙' | 'compressed oops';
	initialHeap: number;
	compressedOops: boolean;
	notes: string[];
};

const alignUp = (v: number, a: number) => Math.ceil(v / a) * a;
const alignDown = (v: number, a: number) => Math.floor(v / a) * a;
/** 64비트 HotSpot 의 MaxHeapSize 기본값 ScaleForWordSize(96M) */
const DEFAULT_MAX_HEAP = alignDown((96 * Mi * 13) / 10, 8);
/** compressed oops 로 쓸 수 있는 최대 힙: 32G − HeapBaseMinAddress(2G) − 보수적 정렬(G1 32M, 그 밖 2M). 실측 30688/30718 MiB */
const maxCoopHeap = (gc: string) => 32 * Gi - 2 * Gi - (gc === 'G1' ? 32 * Mi : 2 * Mi);

export function ergonomics(e: Ergo): ErgoResult {
	const notes: string[] = [];
	// JDK 17 은 제한이 호스트 메모리보다 크면 호스트 메모리를 쓰고, 21 이상은 제한값을 그대로 믿는다 (실측)
	const phys = e.mem == null ? e.host : e.jdk >= 21 ? e.mem : Math.min(e.mem, e.host);
	if (e.mem != null && e.mem > e.host)
		notes.push(e.jdk >= 21 ? '컨테이너 제한이 노드 메모리보다 큽니다. JDK 21 이상은 제한값을 그대로 기준으로 삼아 실제보다 큰 힙을 잡을 수 있습니다' : '컨테이너 제한이 노드 메모리보다 커서 JDK 17 은 노드 메모리를 기준으로 계산합니다');
	// CPU: 쿼터를 올림 (JDK 19+ 와 11.0.17+ 는 cpu-shares 를 보지 않는다)
	const cpuCount = Math.max(1, e.cpus != null ? Math.min(Math.ceil(e.cpus - 1e-9), e.hostCpus) : e.hostCpus);
	// GC: 프로세서 2개 이상 + 메모리 1792MiB 이상이면 "서버급"이라 G1, 아니면 Serial
	const server = cpuCount >= 2 && phys >= 2 * Gi - 256 * Mi;
	let gc: ErgoResult['gc'];
	let gcReason: string;
	if (e.gc && e.gc !== 'auto') {
		gc = e.gc;
		gcReason = '직접 지정';
	} else if (server) {
		gc = e.jdk === 8 ? 'Parallel' : 'G1';
		gcReason = `CPU 2개 이상, 메모리 1792 MiB 이상이라 ${gc}`;
	} else {
		gc = 'Serial';
		gcReason = cpuCount < 2 ? 'CPU 가 1개라 Serial GC (멈춤이 길 수 있음)' : '메모리가 1792 MiB 미만이라 Serial GC (멈춤이 길 수 있음)';
	}
	const maxPct = e.maxRamPct ?? 25;
	const minPct = e.minRamPct ?? 50;
	const sizing = e.maxRam != null ? Math.min(phys, e.maxRam) : phys;
	let reasonableMax = Math.floor((sizing * maxPct) / 100);
	const reasonableMin = Math.floor((sizing * minPct) / 100);
	let maxFrom: ErgoResult['maxFrom'];
	if (reasonableMin < DEFAULT_MAX_HEAP) [reasonableMax, maxFrom] = [reasonableMin, 'MinRAMPercentage']; // 메모리가 작으면 MinRAMPercentage
	else [reasonableMax, maxFrom] = reasonableMax >= DEFAULT_MAX_HEAP ? [reasonableMax, 'MaxRAMPercentage'] : [DEFAULT_MAX_HEAP, '기본 최대 힙'];
	let compressedOops = gc !== 'Z'; // ZGC 는 compressed oops 를 쓰지 않는다
	const coop = maxCoopHeap(gc);
	if (reasonableMax > coop) {
		const override = e.maxRamPct != null || e.minRamPct != null;
		if (override) {
			if (compressedOops) notes.push('힙이 약 30 GiB 를 넘어 compressed oops 가 꺼집니다. 객체 참조가 8바이트가 되어 같은 데이터에 메모리를 더 씁니다');
			compressedOops = false;
		} else {
			reasonableMax = coop;
			maxFrom = 'compressed oops';
			notes.push(`기본 비율(25%)이면 compressed oops 를 지키려고 힙을 ${fmtMem(coop)} 로 줄입니다`);
		}
	}
	// 정렬: 2MiB, G1 은 영역 크기 (힙/2048 을 1~32MiB 로 자르고 2의 거듭제곱으로 올림: HotSpot round_up_power_of_2, 실측 확인)
	let align = 2 * Mi;
	if (gc === 'G1') {
		let region = Math.min(Math.max(reasonableMax / 2048, Mi), 32 * Mi);
		region = 2 ** Math.ceil(Math.log2(region));
		region = Math.min(Math.max(region, Mi), 32 * Mi);
		align = Math.max(align, region);
	}
	const maxHeap = alignUp(reasonableMax, align);
	const initPct = e.initialRamPct ?? 100 / 64;
	let initialHeap = Math.max(8 * Mi, alignUp(Math.floor((sizing * initPct) / 100), 2 * Mi));
	initialHeap = Math.min(initialHeap, maxHeap);
	if (cpuCount === 1 && gc === 'Serial' && (e.gc ?? 'auto') === 'auto') notes.push('CPU 1개면 GC 스레드·JIT 컴파일러 스레드도 1개라 처음 뜰 때 느립니다');
	return { phys, cpuCount, gc, gcReason, maxHeap, maxFrom, initialHeap, compressedOops, notes };
}

/** 이미지별 JVM 클래스 수 (eclipse-temurin JRE 의 jrt:/ 에서 센 값) */
export const JVM_CLASSES: Record<17 | 21 | 25, number> = { 17: 20589, 21: 21787, 25: 20837 };
