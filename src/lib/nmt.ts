/**
 * jcmd <pid> VM.native_memory summary (NMT) 읽기: 힙 밖에서 JVM 이 쓰는 메모리. 컨테이너가 OOMKilled 인데 힙이 여유 있을 때 보는 것.
 * 정답: tests/fixtures/nmt/make.sh 가 JDK 11·17·21·25 × G1·Serial (+25 ZGC) 로 스레드 50개·direct buffer 64MiB 부하를 찍은 실제 출력
 *  - 「Total: reserved=…KB, committed=…KB」 와 범주 줄 「-  Java Heap (reserved=…, committed=…)」 (JDK 25 Shared class space 는 「, readonly=…」 가 더 붙음)
 *  - scale=MB 면 단위가 MB (작은 범주는 빠짐: 「Omitting categories weighting less than 1MB」)
 *  - 스레드 수는 JDK 11 「(thread #67)」, 그 뒤 「(threads #74)」
 *  - ZGC 의 Java Heap reserved 는 MaxHeapSize 보다 크다 (주소 공간을 여러 배로 잡음): 256MiB 에 4GiB
 */
import type { Hint } from './gclog';

export type NmtCategory = { name: string; reserved: number; committed: number };
export type Nmt = { total: { reserved: number; committed: number }; categories: NmtCategory[]; threads: number | null; classes: number | null; scale: 'KB' | 'MB' | 'GB' | 'B' };

const U: Record<string, number> = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
const TOTAL = /^Total: reserved=(\d+)(B|KB|MB|GB), committed=(\d+)(B|KB|MB|GB)/m;
const CAT = /^-\s+([A-Za-z][\w ]*?) \(reserved=(\d+)(B|KB|MB|GB), committed=(\d+)(B|KB|MB|GB)(?:, [\w ]+=\d+(?:B|KB|MB|GB))*\)\s*$/;

export function isNmt(text: string): boolean {
	return /^Native Memory Tracking:\s*$/m.test(text.slice(0, 2000)) && TOTAL.test(text.slice(0, 4000));
}

export function parseNmt(text: string): Nmt | null {
	const t = TOTAL.exec(text);
	if (!t) return null;
	const categories: NmtCategory[] = [];
	let threads: number | null = null;
	let classes: number | null = null;
	for (const line of text.split(/\r?\n/)) {
		if (line.length > 300) continue;
		const m = CAT.exec(line);
		if (m) {
			categories.push({ name: m[1].trim(), reserved: +m[2] * U[m[3]], committed: +m[4] * U[m[5]] });
			continue;
		}
		const th = /^\s+\(threads? #(\d+)\)/.exec(line);
		if (th && threads === null) threads = +th[1];
		const cl = /^\s+\(classes #(\d+)\)/.exec(line);
		if (cl && classes === null) classes = +cl[1];
	}
	if (!categories.length) return null;
	return { total: { reserved: +t[1] * U[t[2]], committed: +t[3] * U[t[4]] }, categories, threads, classes, scale: t[4] as Nmt['scale'] };
}

export const cat = (n: Nmt, name: string) => n.categories.find((c) => c.name === name);
/** 힙을 뺀 committed (컨테이너 메모리에서 -Xmx 말고 더 드는 것) */
export const nonHeap = (n: Nmt) => n.total.committed - (cat(n, 'Java Heap')?.committed ?? 0);

const mib = (b: number) => `${(b / 1024 ** 2).toLocaleString('ko-KR', { maximumFractionDigits: 1 })} MiB`;

export function nmtHints(n: Nmt): Hint[] {
	const out: Hint[] = [];
	const heap = cat(n, 'Java Heap');
	const nh = nonHeap(n);
	out.push({
		level: 'info',
		title: `힙 밖에서 ${mib(nh)} 를 쓰고 있습니다 (전체 committed ${mib(n.total.committed)}${heap ? ` 중 힙 ${mib(heap.committed)}` : ''})`,
		body: '컨테이너 메모리 한도는 힙(-Xmx)에 이만큼을 더한 것보다 커야 합니다. 실제 RSS 는 이보다 조금 더 큽니다 (NMT 가 못 세는 glibc malloc 조각 등). 아래 표에서 큰 범주를 보세요.'
	});
	const other = cat(n, 'Other');
	if (other && other.committed >= 32 * 1024 ** 2)
		out.push({ level: 'info', title: `Other ${mib(other.committed)}: 대개 direct ByteBuffer 입니다`, body: 'NIO·Netty·Kafka 클라이언트가 쓰는 힙 밖 버퍼입니다. -XX:MaxDirectMemorySize 를 안 주면 상한이 -Xmx 와 같아 컨테이너 한도를 넘기 쉽습니다. 상한을 정해 두세요.' });
	const thread = cat(n, 'Thread');
	if (thread && n.threads !== null && n.threads >= 200)
		out.push({ level: 'warning', title: `스레드 ${n.threads.toLocaleString('ko-KR')}개 (스택 committed ${mib(thread.committed)})`, body: '스레드마다 스택을 예약합니다 (-Xss 기본 1MiB). 스레드 풀 크기를 보거나, 블로킹 작업이 많으면 가상 스레드(JDK 21+)를 고려하세요.' });
	const gc = cat(n, 'GC');
	if (gc && heap && heap.committed > 0 && gc.committed / heap.committed >= 0.3)
		out.push({ level: 'info', title: `GC 자료구조가 힙 committed 의 ${Math.round((gc.committed / heap.committed) * 100)}% (${mib(gc.committed)})`, body: 'G1 은 remembered set·마킹 비트맵으로 힙의 10~20% 를 더 씁니다. 힙이 작을수록 비율이 큽니다.' });
	const code = cat(n, 'Code');
	if (code && code.committed >= 200 * 1024 ** 2) out.push({ level: 'info', title: `Code cache ${mib(code.committed)}`, body: 'JIT 로 컴파일된 코드입니다. 상한은 -XX:ReservedCodeCacheSize (기본 240MiB): 다 차면 「CodeCache is full」 경고와 함께 JIT 가 멈춥니다.' });
	return out;
}
