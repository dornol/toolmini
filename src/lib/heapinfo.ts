/**
 * jcmd <pid> GC.heap_info 읽기: 지금 힙이 얼마나 찼는지 한 번 찍은 값.
 * GC 마다 모양이 다르다 (tests/fixtures/heapinfo: JDK 11·17·21·25 × Serial·Parallel·G1·Shenandoah·ZGC 실측)
 *  Serial·Parallel·CMS : (Serial 은 JDK 25 부터 def new generation·tenured generation 대신 DefNew·Tenured) 세대마다 「total XK, used YK [시작, 지금 끝, 예약 끝)」 → 최대 = 예약 끝 − 시작 의 합
 *  G1                  : 「garbage-first heap total XK, used YK [시작, 끝)」 (JDK 25 는 total reserved …, committed …)
 *  Shenandoah          : 「256M max, 256M soft max, 218M committed, 24853K used」
 *  ZGC                 : 「ZHeap used 114M, capacity 124M, max capacity 256M」
 *  Metaspace·class space 줄 (JDK 25 에는 없다: jcmd VM.metaspace 로 옮겨짐)
 */

import type { Hint } from './gclog';

export type HeapGen = { name: string; committed: number; used: number; reserved: number | null };
export type MetaLine = { used: number; committed: number; reserved: number };
export type HeapInfo = {
	gc: 'Serial' | 'Parallel' | 'G1' | 'CMS' | 'Shenandoah' | 'ZGC' | 'other';
	max: number | null;
	committed: number;
	used: number;
	gens: HeapGen[];
	/** G1: 젊은 세대 영역 크기 합 (eden + survivor), 영역 크기 */
	young: number | null;
	regionSize: number | null;
	metaspace: MetaLine | null;
	classSpace: MetaLine | null;
};

const UNIT: Record<string, number> = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };
const size = (n: string, u: string) => Math.round(+n * UNIT[u]);
const SZ = '(\\d+(?:\\.\\d+)?)([BKMGT])';

// 세대 이름은 낱말을 빈칸 하나로 이은 것: [\w -]*?\s+ 처럼 빈칸을 두 곳에서 먹으면 긴 빈칸 줄에 되짚기가 n² 이 된다
const GEN = /^\s*([A-Za-z][\w-]*(?: [\w-]+)*)\s+total (?:reserved (\d+)K, committed )?(\d+)K, used (\d+)K \[(0x[0-9a-f]+), ?(0x[0-9a-f]+)(?:, ?(0x[0-9a-f]+))?\)/;
const SHEN = new RegExp(`^\\s*${SZ} max, ${SZ} soft max, ${SZ} committed, ${SZ} used`);
const ZHEAP = new RegExp(`^\\s*ZHeap\\s+used ${SZ}, capacity ${SZ}, max capacity ${SZ}`);
const META = /^\s*(Metaspace|class space)\s+used (\d+)K, (?:capacity \d+K, )?committed (\d+)K, reserved (\d+)K/;
const REGION = /^\s*region size (\d+)K, (\d+) young \((\d+)K\), (\d+) survivors/;

const GC_OF: [RegExp, HeapInfo['gc']][] = [
	[/^def new generation$|^tenured generation$|^DefNew$|^Tenured$/, 'Serial'],
	[/^PSYoungGen$|^ParOldGen$/, 'Parallel'],
	[/^garbage-first heap$/, 'G1'],
	[/^par new generation$|^concurrent mark-sweep generation$/, 'CMS']
];

/** 세대 줄이나 Shenandoah·ZHeap 줄이 하나라도 있으면 */
export function isHeapInfo(text: string): boolean {
	const lines = text.split(/\r?\n/, 400);
	return lines.some((l) => (GEN.test(l) && GC_OF.some(([re]) => re.test(GEN.exec(l)![1]))) || ZHEAP.test(l) || (SHEN.test(l) && /^Shenandoah Heap/m.test(text)));
}

export function parseHeapInfo(text: string): HeapInfo | null {
	const out: HeapInfo = { gc: 'other', max: null, committed: 0, used: 0, gens: [], young: null, regionSize: null, metaspace: null, classSpace: null };
	let maxSum = 0;
	let maxKnown = true;
	for (const line of text.split(/\r?\n/)) {
		let m: RegExpExecArray | null;
		if ((m = GEN.exec(line))) {
			const name = m[1].trim();
			const gc = GC_OF.find(([re]) => re.test(name))?.[1];
			if (!gc) continue;
			out.gc = gc;
			const lo = BigInt(m[5]);
			const hi = BigInt(m[7] ?? m[6]);
			const reserved = m[2] ? +m[2] * 1024 : hi > lo ? Number(hi - lo) : null;
			out.gens.push({ name, committed: +m[3] * 1024, used: +m[4] * 1024, reserved });
			if (reserved === null) maxKnown = false;
			else maxSum += reserved;
		} else if ((m = SHEN.exec(line))) {
			out.gc = 'Shenandoah';
			out.max = size(m[1], m[2]);
			out.committed = size(m[5], m[6]);
			out.used = size(m[7], m[8]);
		} else if ((m = ZHEAP.exec(line))) {
			out.gc = 'ZGC';
			out.used = size(m[1], m[2]);
			out.committed = size(m[3], m[4]);
			out.max = size(m[5], m[6]);
		} else if ((m = REGION.exec(line))) {
			out.regionSize = +m[1] * 1024;
			out.young = +m[3] * 1024;
		} else if ((m = META.exec(line))) {
			const v = { used: +m[2] * 1024, committed: +m[3] * 1024, reserved: +m[4] * 1024 };
			if (m[1] === 'Metaspace') out.metaspace = v;
			else out.classSpace = v;
		}
	}
	if (out.gens.length) {
		out.committed = out.gens.reduce((a, g) => a + g.committed, 0);
		out.used = out.gens.reduce((a, g) => a + g.used, 0);
		out.max = maxKnown ? maxSum : null;
	}
	if (out.gc === 'other') return null;
	return out;
}

/** Old 세대: Serial·Parallel·CMS 는 두 번째 세대, G1 은 전체 − 젊은 영역 */
export function oldGen(h: HeapInfo): { used: number; reserved: number | null } | null {
	if (h.gc === 'G1' && h.young !== null) return { used: Math.max(0, h.used - h.young), reserved: h.max };
	if (h.gens.length === 2) return { used: h.gens[1].used, reserved: h.gens[1].reserved };
	return null;
}

const mib = (n: number) => `${(n / 1024 ** 2).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}MiB`;
const pct = (a: number, b: number) => `${((a / b) * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`;

export function heapHints(h: HeapInfo): Hint[] {
	const out: Hint[] = [];
	const old = oldGen(h);
	if (old && old.reserved && old.used / old.reserved >= 0.85) {
		out.push({
			level: 'warning',
			title: `Old 가 ${pct(old.used, old.reserved)} 찼습니다 (${mib(old.used)} / ${mib(old.reserved)})`,
			body: 'Young GC 로는 비워지지 않는 영역입니다. 잠시 뒤 다시 찍어도 그대로면 Full GC 직전이거나 누수입니다: jstat -gcutil -t <pid> 1s 60 으로 Full GC 뒤에도 남는지 보세요.'
		});
	} else if (!old && h.max && h.used / h.max >= 0.9) {
		out.push({ level: 'warning', title: `힙이 ${pct(h.used, h.max)} 찼습니다 (${mib(h.used)} / ${mib(h.max)})`, body: `${h.gc} 는 세대를 나눠 찍지 않아 한 번 찍은 값으로는 GC 직전인지 알 수 없습니다. 몇 번 더 찍어 보세요.` });
	}
	if (h.classSpace && h.classSpace.used / h.classSpace.reserved >= 0.8) {
		out.push({
			level: 'error',
			title: `Compressed class space 가 ${pct(h.classSpace.used, h.classSpace.reserved)} 찼습니다`,
			body: '다 차면 「OutOfMemoryError: Compressed class space」 입니다. 클래스를 계속 만드는(프록시·스크립트 엔진·재배포) 곳을 찾거나 -XX:CompressedClassSpaceSize 를 늘리세요.'
		});
	}
	if (!h.metaspace) out.push({ level: 'info', title: 'Metaspace 줄이 없습니다', body: 'JDK 25 부터 GC.heap_info 에 Metaspace 가 빠졌습니다: jcmd <pid> VM.metaspace 로 보세요.' });
	out.push({ level: 'info', title: '한 번 찍은 값', body: 'Young 쪽은 GC 마다 오르내립니다. 추세는 jstat -gcutil -t 나 GC 로그로 보세요 (둘 다 이 페이지에 붙여 넣으면 됩니다).' });
	return out;
}
