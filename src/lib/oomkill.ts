/**
 * 커널 OOM killer 로그 읽기 (dmesg · dmesg -T · journalctl -k · /var/log/messages): 누가 죽었고, 한도가 얼마였고, 그때 누가 얼마를 썼나.
 * 정답: tests/fixtures/oomkill/make.sh 가 메모리 한도(--memory)를 건 컨테이너에서 OOM 을 일으키고 docker inspect 의 OOMKilled·한도와 함께 받은
 * 그 컨테이너의 블록 (tail·여러 프로세스·스왑·-Xmx 가 한도보다 큰 Java, -Xmx 없는 Java 는 커널이 아니라 Java 가 OutOfMemoryError)
 *  - 「java invoked oom-killer: gfp_mask=…」 는 메모리를 달라다 걸린 스레드 (죽는 프로세스와 다를 수 있다)
 *  - 컨테이너 한도: 「memory: usage 32768kB, limit 32768kB, failcnt …」 「swap: usage …, limit …」 (cgroup v2), 「oom-kill:constraint=CONSTRAINT_MEMCG,…」
 *    호스트 전체가 모자라면 constraint=CONSTRAINT_NONE
 *  - 「Tasks state (memory values in pages)」 표의 rss 는 페이지 수: 죽은 프로세스 줄의 kB 와 나눠 페이지 크기를 안다
 *  - 「Memory cgroup out of memory: Killed process 48282 (java) total-vm:…kB, anon-rss:…kB, file-rss:…kB, shmem-rss:…kB」
 */
import type { Hint } from './gclog';

export type OomTask = { pid: number; rssPages: number; swapPages: number; adj: number; name: string };
export type OomEvent = {
	time: string | null;
	trigger: string;
	constraint: string | null;
	memcg: string | null;
	/** 바이트 */
	memory: { usage: number; limit: number } | null;
	swap: { usage: number; limit: number } | null;
	tasks: OomTask[];
	victim: { pid: number; name: string; totalVm: number; anonRss: number; fileRss: number; shmemRss: number } | null;
	reaped: boolean;
	pageSize: number | null;
};

const K = 1024;
// 줄 머리 (시각 괄호는 소수점·날짜만: 「[  48282]」 같은 Tasks state 의 PID 칸은 시각이 아니다): 「[3471527.272577] 」 「[Fri Dec 25 08:30:26 2026] 」 「Dec 25 08:30:26 host kernel: 」 (+ 그 뒤 [  123.4])
const PREFIX = /^(?:[A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \S+ kernel: |\d{4}-\d\d-\d\dT[\d:.]+[+-Z\d:]* \S+ kernel: )?(?:\[\s*(\d+\.\d+|[A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d [\d:]+ \d{4})\] ?)?/;

export function isOomKill(text: string): boolean {
	return /\binvoked oom-killer: gfp_mask=/.test(text) || /\bKilled process \d+ \([^)]+\) total-vm:\d+kB/.test(text);
}

export function parseOomKill(text: string): OomEvent[] {
	const events: OomEvent[] = [];
	let cur: OomEvent | null = null;
	let inTasks = false;
	const start = (time: string | null, trigger: string): OomEvent => ({ time, trigger, constraint: null, memcg: null, memory: null, swap: null, tasks: [], victim: null, reaped: false, pageSize: null });
	for (const raw of text.split(/\r?\n/)) {
		if (raw.length > 2000) continue;
		const pm = PREFIX.exec(raw)!;
		const time = pm[1]?.trim() ?? null;
		const l = raw.slice(pm[0].length);
		const inv = /^(\S.*?) invoked oom-killer: gfp_mask=/.exec(l);
		if (inv) {
			cur = start(time, inv[1]);
			events.push(cur);
			inTasks = false;
			continue;
		}
		// 블록 머리를 잘라 붙여 넣은 것: Killed process 줄만 있어도 하나로
		const kp = /Killed process (\d+) \(([^)]+)\) total-vm:(\d+)kB, anon-rss:(\d+)kB, file-rss:(\d+)kB, shmem-rss:(\d+)kB/.exec(l);
		if (kp) {
			if (!cur || cur.victim) {
				cur = start(time, kp[2]);
				events.push(cur);
			}
			cur.victim = { pid: +kp[1], name: kp[2], totalVm: +kp[3] * K, anonRss: +kp[4] * K, fileRss: +kp[5] * K, shmemRss: +kp[6] * K };
			const t = cur.tasks.find((x) => x.pid === cur!.victim!.pid);
			if (t && t.rssPages > 0) {
				// 페이지 크기는 2의 거듭제곱 (4K·16K·64K): 가장 가까운 것
				const per = (cur.victim.anonRss + cur.victim.fileRss + cur.victim.shmemRss) / t.rssPages;
				cur.pageSize = 2 ** Math.round(Math.log2(per));
			}
			inTasks = false;
			continue;
		}
		if (!cur) continue;
		if (/^oom_reaper: reaped process \d+/.test(l)) cur.reaped = true;
		const mem = /^memory: usage (\d+)kB, limit (\d+)kB/.exec(l);
		if (mem) cur.memory = { usage: +mem[1] * K, limit: +mem[2] * K };
		const sw = /^swap: usage (\d+)kB, limit (\d+)kB/.exec(l);
		if (sw) cur.swap = { usage: +sw[1] * K, limit: +sw[2] * K };
		// cgroup v1: 「memory+swap: usage …」 은 스왑 포함 한도
		const ms = /^memory\+swap: usage (\d+)kB, limit (\d+)kB/.exec(l);
		if (ms && cur.memory) cur.swap = { usage: Math.max(0, (+ms[1] - cur.memory.usage / K) * K), limit: Math.max(0, (+ms[2] - cur.memory.limit / K) * K) };
		const ok = /^oom-kill:constraint=(\w+),.*?(?:oom_memcg=([^,]+),)?/.exec(l);
		if (ok) {
			cur.constraint = ok[1];
			cur.memcg = /oom_memcg=([^,]+)/.exec(l)?.[1] ?? null;
		}
		if (/^Tasks state \(memory values in pages\):/.test(l)) {
			inTasks = true;
			continue;
		}
		if (inTasks) {
			const tk = /^\[\s*(\d+)\]\s+\d+\s+\d+\s+\d+\s+(\d+)(?:\s+\d+){3}\s+\d+\s+(\d+)\s+(-?\d+)\s+(.+)$/.exec(l) ?? /^\[\s*(\d+)\]\s+\d+\s+\d+\s+\d+\s+(\d+)\s+\d+\s+(\d+)\s+(-?\d+)\s+(.+)$/.exec(l);
			// 표는 oom-kill:constraint · Killed process 줄에서 끝난다 (그 사이 줄은 표 꼴이 아니면 넘김)
			if (tk) cur.tasks.push({ pid: +tk[1], rssPages: +tk[2], swapPages: +tk[3], adj: +tk[4], name: tk[5].trim() });
		}
	}
	return events.filter((e) => e.victim);
}

export const rss = (v: NonNullable<OomEvent['victim']>) => v.anonRss + v.fileRss + v.shmemRss;
const mib = (b: number) => `${(b / K / K).toLocaleString('ko-KR', { maximumFractionDigits: 1 })} MiB`;

export function oomHints(events: OomEvent[]): Hint[] {
	const out: Hint[] = [];
	if (!events.length) return out;
	if (events.length > 1) {
		const by = new Map<string, number>();
		for (const e of events) by.set(e.victim!.name, (by.get(e.victim!.name) ?? 0) + 1);
		out.push({ level: 'warning', title: `OOM killer 가 ${events.length}번 움직였습니다: ${[...by].map(([n, c]) => `${n} ${c}번`).join(', ')}`, body: '되풀이되면 한도가 실제 사용량보다 작은 것입니다. 마지막 것을 아래에 풀어 봅니다.' });
	}
	const e = events[events.length - 1];
	const v = e.victim!;
	const memcg = e.constraint === 'CONSTRAINT_MEMCG';
	out.push({
		level: 'error',
		title: `${v.name} (PID ${v.pid}) 이 ${memcg ? '컨테이너(cgroup) 메모리 한도' : e.constraint === 'CONSTRAINT_NONE' ? '서버 전체 메모리 부족' : '메모리 부족'}로 죽었습니다: RSS ${mib(rss(v))}${e.memory ? ` / 한도 ${mib(e.memory.limit)}` : ''}`,
		body: memcg ? `docker inspect 의 State.OOMKilled 가 true, 종료 코드 137 (SIGKILL) 입니다. Kubernetes 라면 Last State 의 Reason 이 OOMKilled 입니다.${e.memcg ? ` cgroup: ${e.memcg}` : ''}` : '컨테이너 한도가 아니라 서버(VM) 전체 메모리가 모자랐습니다. 아래 표에서 RSS 가 큰 다른 프로세스를 보세요.'
	});
	if (/^java$|^java\b/.test(v.name) && e.memory) {
		const want = Math.floor((e.memory.limit * 0.75) / K / K);
		out.push({ level: 'warning', title: 'Java 가 컨테이너 한도를 넘었습니다', body: `힙(-Xmx) 에 메타스페이스·스레드 스택·코드 캐시·direct buffer 가 더해진 것이 한도(${mib(e.memory.limit)})보다 컸습니다. -Xmx 를 한도보다 작게(대략 ${want}m 이하) 주거나 -XX:MaxRAMPercentage=75 로 한도에 맞추세요. 힙 밖이 얼마인지는 jcmd <pid> VM.native_memory summary 로 봅니다. -Xmx 가 작은데 죽었다면 힙 밖(direct buffer·스레드)이 늘어난 것입니다.` });
	}
	if (e.swap && e.swap.limit > 0 && e.swap.usage >= e.swap.limit * 0.9) out.push({ level: 'info', title: `스왑도 한도까지 썼습니다 (${mib(e.swap.usage)} / ${mib(e.swap.limit)})`, body: '스왑을 허용해도 결국 같은 곳에서 죽습니다. 스왑으로 버티는 동안은 GC 가 몇 배로 느려집니다.' });
	if (e.trigger !== v.name) out.push({ level: 'info', title: `메모리를 달라다 걸린 것은 ${e.trigger}, 죽은 것은 ${v.name}`, body: 'OOM killer 는 요청한 쪽이 아니라 점수(oom_score: 메모리를 많이 쓰고 oom_score_adj 가 큰 것)가 가장 높은 프로세스를 죽입니다.' });
	else if (e.tasks.length > 1) {
		const big = [...e.tasks].sort((a, b) => b.rssPages - a.rssPages)[0];
		if (big.pid !== v.pid) out.push({ level: 'info', title: `RSS 가 가장 큰 것은 ${big.name} (PID ${big.pid}) 인데 ${v.name} 이 죽었습니다`, body: 'oom_score_adj 로 우선순위를 바꿨을 수 있습니다 (Kubernetes 는 QoS 클래스마다 다르게 준다).' });
	}
	return out;
}
