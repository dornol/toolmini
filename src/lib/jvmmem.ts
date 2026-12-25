/**
 * JVM 과 컨테이너 메모리: 메모리·CPU 한도에서 JVM 이 고르는 힙·GC, 힙 밖 예산, 붙여 넣은 글의 컨테이너 한도.
 * 모든 규칙·기본값은 Temurin JDK 8~25 를 실제로 띄워 맞춘 것 (tests/fixtures/jvmflags/make-mem.sh · make-native.sh).
 */
import { GC_NATIVE } from './jvmflags-data.js';
import { ergonomics } from './jvm.js';
import { GCS, effective, sizeBytes } from './jvmflags.js';
import type { Flag, Issue, Jdk } from './jvmflags.js';

// ── 컨테이너 메모리 → 힙 (JVM 의 기본 크기 고르기) ──
// 실제 JVM 과 맞춘 규칙 (tests/fixtures/jvmflags/make-mem.sh → mem.json: JDK 8~25, 128MB~4GB, CPU 1·2, 옵션 6묶음 800줄 모두 같음):
//   최대 힙 = -Xmx 가 있으면 그것. 없으면 메모리 × MinRAMPercentage(50) 이 126MB(64비트 기본 최대 힙) 보다 작으면 그 값,
//            아니면 max(메모리 × MaxRAMPercentage(25), 126MB) — 그래서 250MB 남짓 아래 컨테이너에서는 MaxRAMPercentage 가 듣지 않는다
//   처음 힙 = -Xms 또는 메모리 × InitialRAMPercentage(1.5625), 8MB 이상, 최대 힙 이하
//   2MB 단위로 올림. GC 를 고르지 않으면 CPU 2개 이상 · 메모리 1792MB 이상(「서버급」)일 때 G1(JDK 8 은 Parallel), 아니면 Serial
const MB = 1048576;
const up = (n: number, a: number) => Math.ceil(n / a) * a;

export type Heap = { max: number; init: number; gc: string; gcAuto: boolean; serverClass: boolean; maxFrom: 'Xmx' | 'MaxRAMPercentage' | 'MinRAMPercentage' | '기본 최대 힙' | 'compressed oops'; notes: Issue[] };

export function heapFor(flags: Flag[], mem: number, cpus: number, jdk: Jdk): Heap {
	const eff = effective(flags);
	const pct = (k: string) => {
		const v = parseFloat(eff.get(k)?.value ?? '');
		return Number.isFinite(v) ? v : null;
	};
	const chosen = [...eff.values()].find((f) => GCS[f.key] && f.on);
	const chosenName = chosen ? GCS[chosen.key] : null;
	// 크기 계산은 /docker 와 같은 jvm.ts ergonomics 하나로. 정렬만 고른 GC 를 따른다 (G1 은 영역 크기, ZGC 는 compressed oops 없음)
	const ergoGc = chosenName === 'G1' ? 'G1' : chosenName === 'ZGC' ? 'Z' : chosenName === 'Parallel' ? 'Parallel' : chosenName ? 'Serial' : 'auto';
	const cpuSeen = Math.max(1, Math.ceil(cpus - 1e-9)); // --cpus=1.5 · K8s 1500m 은 JVM 에 CPU 2개로 보인다 (올림)
	const e = ergonomics({ jdk, mem, host: mem, cpus, hostCpus: cpuSeen, maxRamPct: pct('XX:MaxRAMPercentage'), minRamPct: pct('XX:MinRAMPercentage'), initialRamPct: pct('XX:InitialRAMPercentage'), gc: ergoGc, maxRam: sizeBytes(eff.get('XX:MaxRAM')?.value) });
	const xmx = sizeBytes(eff.get('Xmx')?.value);
	const xms = sizeBytes(eff.get('Xms')?.value);
	const max = xmx != null ? up(xmx, 2 * MB) : e.maxHeap;
	const maxFrom: Heap['maxFrom'] = xmx != null ? 'Xmx' : e.maxFrom;
	const init = Math.min(max, xms != null ? up(xms, 2 * MB) : e.initialHeap);
	const serverClass = cpuSeen >= 2 && mem >= 1792 * MB;
	const gc = chosenName ?? (e.gc === 'Z' ? 'ZGC' : e.gc);
	const minPct = pct('XX:MinRAMPercentage') ?? 50;
	const notes: Issue[] = [];
	const mb = (n: number) => `${Math.round(n / MB)}MB`;
	if (max >= mem) notes.push({ level: 'error', msg: `최대 힙(${mb(max)})이 컨테이너 메모리(${mb(mem)}) 이상: 힙이 차기 전에 컨테이너가 OOMKilled 된다` });
	else if (max > mem * 0.8) notes.push({ level: 'warn', msg: `최대 힙이 메모리의 ${Math.round((max / mem) * 100)}%: 메타스페이스·스레드 스택·코드 캐시·다이렉트 버퍼(힙 밖)에 ${mb(mem - max)} 만 남는다 (보통 75% 안팎)` });
	if (maxFrom === 'MinRAMPercentage' && eff.has('XX:MaxRAMPercentage')) notes.push({ level: 'warn', msg: `메모리 ${mb(mem)} 에서는 MaxRAMPercentage 가 듣지 않는다: ${mb(mem)} × MinRAMPercentage(${minPct}%) 가 126MB 보다 작아 그 값(${mb(max)})이 최대 힙` });
	if (maxFrom === '기본 최대 힙' && eff.has('XX:MaxRAMPercentage')) notes.push({ level: 'info', msg: `메모리 × MaxRAMPercentage 가 126MB 보다 작아 기본 최대 힙 126MB 가 쓰인다` });
	if (maxFrom === 'compressed oops') notes.push({ level: 'info', msg: `기본 비율이면 compressed oops 를 지키려고 최대 힙을 ${mb(max)} 로 줄인다` });
	if (!eff.has('Xmx') && !eff.has('XX:MaxRAMPercentage') && mem >= 512 * MB) notes.push({ level: 'info', msg: `옵션이 없으면 최대 힙은 메모리의 25%(${mb(max)}): 컨테이너에 JVM 하나뿐이면 -XX:MaxRAMPercentage=75.0 이 흔하다` });
	if (!chosen && gc === 'Serial') notes.push({ level: 'info', msg: `CPU ${cpus}개 · 메모리 ${mb(mem)}: 「서버급」(CPU 2개 이상 · 1792MB 이상)이 아니라 Serial GC 가 골라진다 — GC 멈춤이 길면 -XX:+UseG1GC 를 적는다` });
	return { max, init, gc, gcAuto: !chosen, serverClass, maxFrom, notes };
}

/** 메모리 크기 낱말: JVM·docker 식(512m·1g, 1024 진법)과 K8s 식(512Mi·1Gi 는 1024, 1G·500M 은 1000 진법).
 * jvm.ts 의 parseMem 은 대문자 M·G 도 1024 로(또는 k8s 모드에서 소문자 m 을 밀리로) 읽어, 한 칸에 docker·K8s 식이 섞여 들어오는 여기와 다르다 */
export function memSize(v: string): number | undefined {
	const m = /^(\d+(?:\.\d+)?)\s*(Ki|Mi|Gi|Ti|K|M|G|T|k|m|g|t|b|B)?$/.exec(v.trim().replace(/^["']|["']$/g, ''));
	if (!m) return undefined;
	const u = m[2] ?? '';
	const bin = ({ Ki: 1, Mi: 2, Gi: 3, Ti: 4 } as Record<string, number>)[u];
	if (bin) return Math.round(+m[1] * 1024 ** bin);
	const dec = ({ K: 1, M: 2, G: 3, T: 4 } as Record<string, number>)[u];
	if (dec) return Math.round(+m[1] * 1000 ** dec);
	return sizeBytes(m[1] + (/^[bB]$/.test(u) ? '' : u)) ?? undefined;
}

/** 붙여 넣은 글에서 컨테이너 한도: docker run --memory·-m·--cpus, compose mem_limit·cpus, K8s limits memory·cpu (512Mi·1Gi·500m) */
export function containerLimits(text: string): { mem?: number; cpus?: number } {
	const out: { mem?: number; cpus?: number } = {};
	const k8s = memSize;
	let m: RegExpExecArray | null;
	if ((m = /(?:--memory|(?:^|\s)-m)[=\s]+(\d+(?:\.\d+)?[bkmgBKMG]?)\b/.exec(text))) out.mem = memSize(m[1].toLowerCase());
	else if ((m = /\bmem_limit:\s*["']?(\d+(?:\.\d+)?[bkmgBKMG]?)/.exec(text))) out.mem = memSize(m[1].toLowerCase());
	else if ((m = /limits:[\s\S]*?\bmemory:\s*["']?([\d.]+[A-Za-z]*)/.exec(text))) out.mem = k8s(m[1]);
	if ((m = /--cpus[=\s]+["']?(\d+(?:\.\d+)?)/.exec(text)) || (m = /\bcpus:\s*["']?(\d+(?:\.\d+)?)/.exec(text))) out.cpus = +m[1];
	else if ((m = /limits:[\s\S]*?\bcpu:\s*["']?(\d+(?:\.\d+)?)(m?)/.exec(text))) out.cpus = m[2] ? +m[1] / 1000 : +m[1];
	return out;
}

// ── 힙 밖 메모리 (컨테이너 예산) ──
// 기본값은 실제 JVM 의 PrintFlagsFinal, GC 자리는 NMT 로 잰 값 (tests/fixtures/jvmflags/make-native.sh → native.json)

export type NativeItem = { key: 'heap' | 'gc' | 'meta' | 'code' | 'threads' | 'direct'; label: string; bytes: number | null; note: string; inTotal: boolean };
export type Native = { items: NativeItem[]; total: number; notes: Issue[] };

/** GC 가 힙 크기에 따라 잡는 자리: 잰 힙 크기 사이는 직선으로 잇고, 4GB 밖은 마지막 두 점의 기울기로 */
export function gcNative(jdk: Jdk, gc: string, heap: number): number | null {
	const pts = GC_NATIVE[jdk]?.[gc]?.map(([h, b]) => [sizeBytes(h)!, b] as const);
	if (!pts?.length) return null;
	let i = pts.findIndex(([h]) => h >= heap);
	if (i === 0) i = 1;
	if (i < 0) i = pts.length - 1;
	const [[h0, b0], [h1, b1]] = [pts[i - 1], pts[i]];
	return Math.max(0, Math.round(b0 + ((b1 - b0) * (heap - h0)) / (h1 - h0)));
}

/** -Xss512k · -XX:ThreadStackSize=512 (KB) · 기본 1MB (x86-64 리눅스) */
export function threadStack(flags: Flag[]): number {
	const eff = effective(flags);
	const xss = sizeBytes(eff.get('Xss')?.value);
	if (xss != null) return xss;
	const kb = Number(eff.get('XX:ThreadStackSize')?.value);
	return Number.isFinite(kb) && kb > 0 ? kb * 1024 : 1024 * 1024;
}

/** 코드 캐시 최대: -XX:ReservedCodeCacheSize, 없으면 240MB (단계별 JIT, JDK 25 는 240MB + 4KB) · 48MB (-XX:-TieredCompilation) */
export function codeCache(flags: Flag[], jdk: Jdk = 21): number {
	const eff = effective(flags);
	return sizeBytes(eff.get('XX:ReservedCodeCacheSize')?.value) ?? (eff.get('XX:TieredCompilation')?.on === false ? 48 * MB : 240 * MB + (jdk >= 25 ? 4096 : 0));
}

export function nativeFor(flags: Flag[], jdk: Jdk, heap: Heap, mem: number, opts: { threads: number; metaspace: number }): Native {
	const eff = effective(flags);
	const mb = (n: number) => `${Math.round(n / MB)}MB`;
	const stack = threadStack(flags);
	const maxMeta = sizeBytes(eff.get('XX:MaxMetaspaceSize')?.value);
	const meta = maxMeta != null ? Math.min(maxMeta, opts.metaspace) : opts.metaspace;
	const gcB = gcNative(jdk, heap.gc, heap.max);
	const direct = sizeBytes(eff.get('XX:MaxDirectMemorySize')?.value) ?? heap.max;
	const code = codeCache(flags, jdk);
	const items: NativeItem[] = [
		{ key: 'heap', label: '힙', bytes: heap.max, note: '최대 힙', inTotal: true },
		{ key: 'gc', label: `GC 자료 (${heap.gc})`, bytes: gcB, note: gcB == null ? (heap.gc === 'ZGC' ? 'ZGC 는 JDK 마다 세는 곳이 달라 잰 값이 없다 — jcmd VM.native_memory 로' : '잰 값 없음') : `힙 ${mb(heap.max)} 을 다 잡았을 때 (CPU 2개에서 잰 값, CPU 가 많으면 조금 늘어남)`, inTotal: true },
		{ key: 'meta', label: '메타스페이스', bytes: meta, note: maxMeta != null ? `MaxMetaspaceSize ${mb(maxMeta)} 안에서 어림값` : '어림값 (클래스가 많은 Spring Boot 앱은 보통 100~200MB) — 한도 없음', inTotal: true },
		{ key: 'code', label: '코드 캐시', bytes: code, note: `최대 (ReservedCodeCacheSize${eff.has('XX:ReservedCodeCacheSize') ? '' : ' 기본'}) — 큰 앱도 보통 50~100MB 만 씀`, inTotal: true },
		{ key: 'threads', label: `스레드 스택 × ${opts.threads}`, bytes: stack * opts.threads, note: `스택 ${Math.round(stack / 1024)}KB 씩 — 깊이 쓴 만큼만 실제 메모리`, inTotal: true },
		{ key: 'direct', label: '다이렉트 버퍼 (최대)', bytes: direct, note: eff.has('XX:MaxDirectMemorySize') ? 'MaxDirectMemorySize' : '정하지 않으면 최대 힙만큼까지 (Netty·NIO 가 쓰는 만큼)', inTotal: false }
	];
	const total = items.filter((x) => x.inTotal).reduce((s, x) => s + (x.bytes ?? 0), 0);
	const notes: Issue[] = [];
	if (total > mem) notes.push({ level: 'warn', msg: `힙과 힙 밖(어림)의 합 ${mb(total)} 이 메모리 ${mb(mem)} 를 넘는다: 다 쓰면 컨테이너가 OOMKilled — 최대 힙을 줄이거나 메모리를 늘린다` });
	if (!eff.has('XX:MaxDirectMemorySize') && total + direct > mem && total <= mem) notes.push({ level: 'info', msg: `다이렉트 버퍼는 정하지 않으면 최대 힙(${mb(heap.max)})만큼까지 쓸 수 있다: 많이 쓰는 앱이면 -XX:MaxDirectMemorySize 로 묶는다` });
	return { items, total, notes };
}
