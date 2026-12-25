// java -XshowSettings:vm|system|all -version 출력 읽기 (/docker JVM 메모리 탭). 옵션을 둘 주면 마지막 것만 찍힌다.
//  - vm: 「Max. Heap Size (Estimated): 1.94G」 = Runtime.maxMemory(). MaxHeapSize 와 다르다: Serial GC 는 생존 공간 하나를 빼고 센다
//    (기본 NewRatio=2·SurvivorRatio=8 이면 힙의 1/30: 1 GiB 컨테이너의 MaxHeapSize 256M 이 247.50M 로 찍힌다). G1 은 같다
//  - system: cgroup 한도 (Memory Limit: 1.00G | Unlimited, CPU Quota: 150000us, CPU Period: 100000us, Effective CPU Count: 2 — 소수 CPU 는 올림)
// 크기는 JVM 이 2진 단위(K=1024)·소수 둘째 자리로 찍는다. JDK 17·21·25 출력으로 시험 (tests/fixtures/showsettings)

export type ShowSettings = {
	/** Max. Heap Size (Estimated), 바이트 */
	maxHeapShown: number | null;
	vm: string | null;
	provider: string | null;
	effectiveCpus: number | null;
	/** CPU Quota ÷ Period (제한 없으면 null) */
	cpus: number | null;
	/** Memory Limit (Unlimited 면 null, 줄이 없으면 undefined) */
	memLimit: number | null | undefined;
	jdk: number | null;
};

const SIZE = /^(\d+(?:\.\d+)?)([KMGT])$/;
const UNIT: Record<string, number> = { K: 1, M: 2, G: 3, T: 4 };
/** 「1.94G」「247.50M」「0.00K」 → 바이트 (2진) */
export function jvmSize(s: string): number | null {
	const m = SIZE.exec(s.trim());
	return m ? Math.round(+m[1] * 1024 ** UNIT[m[2]]) : null;
}

export const isShowSettings = (text: string) => /^VM settings:\s*$/m.test(text) || (/^Operating System Metrics:\s*$/m.test(text) && /^\s+(?:Provider|Memory Limit|Effective CPU Count): /m.test(text));

export function parseShowSettings(text: string): ShowSettings {
	const get = (re: RegExp) => re.exec(text)?.[1]?.trim() ?? null;
	const heap = get(/^\s+Max\. Heap Size(?: \(Estimated\))?: (\S+)/m);
	const mem = get(/^\s+Memory Limit: (\S+)/m);
	const quota = get(/^\s+CPU Quota: (-?\d+)(?:us)?\s*$/m);
	const period = get(/^\s+CPU Period: (-?\d+)(?:us)?\s*$/m);
	const eff = get(/^\s+Effective CPU Count: (\d+)/m);
	const jdk = get(/^openjdk version "(?:1\.)?(\d+)/m) ?? get(/^\s+java\.specification\.version = (?:1\.)?(\d+)/m) ?? get(/^java version "(?:1\.)?(\d+)/m);
	return {
		maxHeapShown: heap ? jvmSize(heap) : null,
		vm: get(/^\s+Using VM: (.+)$/m),
		provider: get(/^\s+Provider: (.+)$/m),
		effectiveCpus: eff ? +eff : null,
		cpus: quota && period && +quota > 0 && +period > 0 ? +quota / +period : null,
		memLimit: mem === null ? undefined : mem === 'Unlimited' ? null : jvmSize(mem),
		jdk: jdk ? +jdk : null
	};
}

/**
 * MaxHeapSize 를 -XshowSettings:vm 이 찍는 값(Runtime.maxMemory)으로: Serial 은 생존 공간 하나를 뺀다.
 * 기본 NewRatio=2 (젊은 세대 = 힙/3), SurvivorRatio=8 (생존 공간 = 젊은 세대/10), 둘 다 64K(SpaceAlignment)로 내림:
 * 256M → 젊은 세대 85.3125M → 생존 공간 8.5M → 247.50M
 */
export function shownHeap(maxHeap: number, gc: string): number {
	if (gc !== 'Serial') return maxHeap;
	const A = 64 * 1024;
	const down = (n: number) => Math.floor(n / A) * A;
	return maxHeap - down(down(maxHeap / 3) / 10);
}

/** 찍힌 값(소수 둘째 자리)과 계산이 같은지: JVM 이 쓴 단위의 0.005 만큼은 반올림 */
export function sameShown(shown: number, computed: number): boolean {
	const unit = shown >= 1024 ** 3 ? 1024 ** 3 : shown >= 1024 ** 2 ? 1024 ** 2 : 1024;
	return Math.abs(shown - computed) <= unit * 0.005 + 1;
}
