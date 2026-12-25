/**
 * 컨테이너 한도 읽기: cgroup v2 의 /sys/fs/cgroup (/server-tools 컨테이너 한도 탭). 정답: tests/fixtures/cgroup/make.sh 가
 * docker run --cpus · --memory · --pids-limit 로 한도를 건 컨테이너 안에서 쓰로틀링·OOM kill·fork 실패를 일으킨 뒤 찍은 것
 *  - grep -H . /sys/fs/cgroup/<파일> 꼴 「/sys/fs/cgroup/cpu.stat:nr_throttled 31」 (경로 앞은 무엇이든: kubepods.slice/... 도)
 *  - cat 하나 (cpu.stat · memory.events · memory.stat) 는 키로 어느 파일인지 안다
 *  - JVM(Temurin 21) 은 cpu.max 를 올림한 수를 CPU 로 보고 (1.5 → 2), memory.max 의 25% 를 기본 최대 힙으로,
 *    CPU 2개 미만이거나 메모리 1792MB 미만이면 G1 대신 SerialGC 를 고른다 (--memory 1g → SerialGC, 4g · CPU 2 → G1)
 *  - cgroup v1 (memory.limit_in_bytes · cpu.cfs_quota_us) 은 읽지 않는다
 */
import type { Hint } from './gclog';

export type Cgroup = { source: 'grep' | 'cpu.stat' | 'memory.events' | 'memory.stat'; files: Map<string, string | Map<string, string>> };

/** 「키 값」 줄이 여럿인 파일 */
const KEYED = new Set(['cpu.stat', 'memory.events', 'memory.events.local', 'memory.stat', 'pids.events', 'memory.swap.events']);
const FILE = /^(?:\S*\/)?((?:cpu|memory|pids|cgroup|io|cpuset)\.[a-z_.]+):(.*)$/;
const KV = /^([a-z_]+) (\S+)$/;

function bare(lines: string[]): Cgroup['source'] | null {
	const keys = new Set<string>();
	for (const l of lines) {
		const m = KV.exec(l);
		if (!m || !/^\d+$/.test(m[2])) return null;
		keys.add(m[1]);
	}
	if (keys.has('nr_throttled') && keys.has('usage_usec')) return 'cpu.stat';
	if (keys.has('oom_kill') && keys.has('max') && keys.has('high')) return 'memory.events';
	if (keys.has('anon') && keys.has('inactive_file')) return 'memory.stat';
	return null;
}

export function parseCgroup(t: string): Cgroup | null {
	const lines = t
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);
	if (!lines.length) return null;
	const files = new Map<string, string | Map<string, string>>();
	const b = bare(lines);
	if (b) {
		files.set(b, new Map(lines.map((l) => KV.exec(l)!.slice(1, 3) as [string, string])));
		return { source: b, files };
	}
	let hit = 0;
	for (const l of lines) {
		const m = FILE.exec(l);
		if (!m) continue;
		hit++;
		const [, f, v] = m;
		if (KEYED.has(f)) {
			const kv = KV.exec(v.trim());
			if (!kv) continue;
			let map = files.get(f);
			if (!(map instanceof Map)) files.set(f, (map = new Map()));
			map.set(kv[1], kv[2]);
		} else files.set(f, v.trim());
	}
	return hit >= 2 && hit >= lines.length * 0.8 ? { source: 'grep', files } : null;
}

export const isCgroup = (t: string) => parseCgroup(t) !== null;

const MAX = 'max';
/** 숫자, 'max' 는 null(한도 없음), 없으면 undefined */
function num(v: string | undefined): number | null | undefined {
	if (v === undefined) return undefined;
	if (v === MAX) return null;
	return /^\d+$/.test(v) ? Number(v) : undefined;
}
const one = (c: Cgroup, f: string) => {
	const v = c.files.get(f);
	return typeof v === 'string' ? v : undefined;
};
const key = (c: Cgroup, f: string, k: string) => {
	const v = c.files.get(f);
	return v instanceof Map ? num(v.get(k)) : undefined;
};

export function fmtBytes(n: number): string {
	const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
	let i = 0;
	let x = n;
	while (x >= 1024 && i < u.length - 1) {
		x /= 1024;
		i++;
	}
	return `${i ? (x >= 100 || Number.isInteger(x) ? Math.round(x) : x.toFixed(1)) : x} ${u[i]}`;
}
const fmt = (n: number) => n.toLocaleString('ko-KR');

export type Summary = {
	/** CPU 한도 (개수, 소수 가능), null = 없음 */
	cpus?: number | null;
	periods?: number;
	throttled?: number;
	throttledSec?: number;
	memMax?: number | null;
	memHigh?: number | null;
	memCurrent?: number;
	memPeak?: number;
	/** current − inactive_file (kubelet 이 축출에 쓰는 working set) */
	workingSet?: number;
	oomKill?: number;
	memMaxHits?: number;
	memHighHits?: number;
	pidsMax?: number | null;
	pidsCurrent?: number;
	pidsHits?: number;
};

export function summarize(c: Cgroup): Summary {
	const s: Summary = {};
	const cm = /^(max|\d+) (\d+)$/.exec(one(c, 'cpu.max') ?? '');
	if (cm) s.cpus = cm[1] === MAX ? null : +cm[1] / +cm[2];
	const p = key(c, 'cpu.stat', 'nr_periods');
	if (p != null) {
		s.periods = p;
		s.throttled = key(c, 'cpu.stat', 'nr_throttled') ?? 0;
		s.throttledSec = (key(c, 'cpu.stat', 'throttled_usec') ?? 0) / 1e6;
	}
	const mm = num(one(c, 'memory.max'));
	if (mm !== undefined) s.memMax = mm;
	const mh = num(one(c, 'memory.high'));
	if (mh !== undefined) s.memHigh = mh;
	const cur = num(one(c, 'memory.current'));
	if (cur != null) s.memCurrent = cur;
	const pk = num(one(c, 'memory.peak'));
	if (pk != null) s.memPeak = pk;
	const inact = key(c, 'memory.stat', 'inactive_file');
	if (cur != null && inact != null) s.workingSet = Math.max(0, cur - inact);
	const ok = key(c, 'memory.events', 'oom_kill');
	if (ok != null) {
		s.oomKill = ok;
		s.memMaxHits = key(c, 'memory.events', 'max') ?? 0;
		s.memHighHits = key(c, 'memory.events', 'high') ?? 0;
	}
	const px = num(one(c, 'pids.max'));
	if (px !== undefined) s.pidsMax = px;
	const pc = num(one(c, 'pids.current'));
	if (pc != null) s.pidsCurrent = pc;
	const ph = key(c, 'pids.events', 'max');
	if (ph != null) s.pidsHits = ph;
	return s;
}

/** JVM 이 이 한도에서 고르는 기본값 (HotSpot 의 컨테이너 인식: Temurin 21 로 확인) */
export function jvmDefaults(s: Summary): { cpus: number | null; heap: number | null; gc: 'SerialGC' | 'G1GC' | null } {
	const cpus = s.cpus == null ? null : Math.max(1, Math.ceil(s.cpus));
	const heap = s.memMax == null ? null : Math.floor(s.memMax / 4);
	const gc = cpus === null || s.memMax == null ? null : cpus < 2 || s.memMax < 1792 * 1024 * 1024 ? 'SerialGC' : 'G1GC';
	return { cpus, heap, gc };
}

export function cgroupHints(c: Cgroup): Hint[] {
	const s = summarize(c);
	const h: Hint[] = [];
	const lim = s.memMax ? ` (메모리 한도 ${fmtBytes(s.memMax)})` : '';
	if (s.oomKill)
		h.push({
			level: 'error',
			title: `OOM 으로 ${fmt(s.oomKill)}번 죽음${lim}`,
			body: '이 cgroup 안의 프로세스가 메모리 한도를 넘어 커널에 죽었습니다 (종료 코드 137, Kubernetes 는 OOMKilled). JVM 이면 힙(-Xmx 또는 MaxRAMPercentage) 에 메타스페이스·스레드 스택·코드 캐시·다이렉트 버퍼가 더해져 넘습니다: 힙은 한도의 75% 쯤까지로 두세요. 누가 얼마로 죽었는지는 dmesg 를 OOM 탭에.'
		});
	else if (s.memMaxHits) h.push({ level: 'warning', title: `메모리 한도에 ${fmt(s.memMaxHits)}번 닿음${lim}`, body: '죽지는 않았지만 한도에 닿아 커널이 캐시·익명 메모리를 거둬 갔습니다 (그동안 그 프로세스는 멈칫함). 한도를 올리거나 쓰는 양을 줄이세요.' });
	if (s.memHighHits) h.push({ level: 'warning', title: `memory.high 를 ${fmt(s.memHighHits)}번 넘음`, body: 'memory.high 를 넘으면 커널이 그 cgroup 을 느리게 하면서 메모리를 거둡니다 (죽이지는 않음). 응답이 느려졌다면 이 때문일 수 있습니다.' });
	if (s.periods !== undefined && s.periods >= 10 && s.throttled) {
		const r = s.throttled / s.periods;
		if (r >= 0.05)
			h.push({
				level: r >= 0.25 ? 'error' : 'warning',
				title: `CPU 쓰로틀링 ${Math.round(r * 100)}% (구간 ${fmt(s.periods)}개 중 ${fmt(s.throttled)}개, ${s.throttledSec!.toFixed(1)}초 멈춤)`,
				body: `CPU 한도${s.cpus ? ` ${+s.cpus.toFixed(2)}개` : ''} 를 구간(보통 100ms)마다 다 써서, 그 구간의 남은 시간 동안 멈췄습니다. 평균 사용률이 낮아도 GC·JIT 스레드가 한꺼번에 돌면 걸려 응답 시간 꼬리가 길어집니다. 한도를 올리거나 (Kubernetes 는 CPU limits 를 빼고 requests 만 두는 방법도), GC 스레드를 줄이세요 (-XX:ParallelGCThreads · -XX:ActiveProcessorCount).`
			});
	}
	if (s.pidsHits)
		h.push({
			level: 'error',
			title: `프로세스·스레드 한도에 ${fmt(s.pidsHits)}번 막힘 (pids.max ${s.pidsMax ?? '?'})`,
			body: '새 프로세스·스레드를 만들지 못했습니다. Java 는 「OutOfMemoryError: unable to create native thread」, 셸은 「can\'t fork」. 스레드 풀이 끝없이 늘지 않는지 보고, 한도(docker --pids-limit · Kubernetes podPidsLimit)를 올리세요.'
		});
	else if (s.pidsMax && s.pidsCurrent !== undefined && s.pidsCurrent >= s.pidsMax * 0.9) h.push({ level: 'warning', title: `프로세스·스레드 ${fmt(s.pidsCurrent)} / ${fmt(s.pidsMax)}`, body: '한도에 거의 닿았습니다. 더 만들면 「unable to create native thread」.' });
	const used = s.workingSet ?? s.memCurrent;
	if (s.memMax && used !== undefined && used >= s.memMax * 0.9 && !s.oomKill)
		h.push({ level: 'warning', title: `메모리 ${Math.round((used / s.memMax) * 100)}% 사용 (${fmtBytes(used)} / ${fmtBytes(s.memMax)})`, body: `${s.workingSet !== undefined ? 'working set(current − inactive_file, Kubernetes 가 축출을 정할 때 보는 값)' : 'memory.current(파일 캐시 포함)'} 이 한도에 가깝습니다. 더 쓰면 OOM kill.` });
	const j = jvmDefaults(s);
	if (s.memMax === null) h.push({ level: 'info', title: '메모리 한도 없음 (memory.max max)', body: 'JVM 은 호스트(노드) 메모리를 보고 그 25% 를 기본 최대 힙으로 잡습니다. 노드에 여러 컨테이너가 있으면 서로 모자랄 수 있으니 한도를 주거나 -Xmx 를 정하세요.' });
	else if (j.heap !== null)
		h.push({
			level: 'info',
			title: `JVM 기본값: 최대 힙 ${fmtBytes(j.heap)}${j.cpus !== null ? ` · CPU ${j.cpus}개 · ${j.gc}` : ''}`,
			body: `JDK 10 이후 JVM 은 컨테이너 한도를 보고, -Xmx 가 없으면 메모리 한도의 25% 만 힙으로 씁니다 (나머지 75% 는 놀기 쉬움). 힙을 더 쓰려면 -XX:MaxRAMPercentage=75 (→ ${fmtBytes(Math.floor(s.memMax! * 0.75))}).${j.cpus !== null && s.cpus! % 1 ? ` CPU 한도 ${+s.cpus!.toFixed(2)}개는 올려서 ${j.cpus}개로 봅니다.` : ''}${j.gc === 'SerialGC' ? ' CPU 2개 미만이거나 메모리 1792MB 미만이라 G1 대신 SerialGC 를 고릅니다 (한 스레드로 멈추는 GC): 서버라면 -XX:+UseG1GC 를 주거나 한도를 올리세요.' : ''}`
		});
	if (!h.length) h.push({ level: 'info', title: '눈에 띄는 한도 문제 없음', body: `읽은 파일 ${c.files.size}개: OOM kill · 메모리 한도 닿음 · CPU 쓰로틀링 · 프로세스 한도에 걸린 것이 없습니다.` });
	return h;
}

/** 표: [항목, 값] */
export function summaryRows(c: Cgroup): [string, string][] {
	const s = summarize(c);
	const r: [string, string][] = [];
	if (s.cpus !== undefined) r.push(['CPU 한도 (cpu.max)', s.cpus === null ? '없음' : `${+s.cpus.toFixed(2)}개`]);
	if (s.periods !== undefined) r.push(['쓰로틀링 (cpu.stat)', `구간 ${fmt(s.periods)}개 중 ${fmt(s.throttled!)}개 · ${s.throttledSec!.toFixed(1)}초`]);
	if (s.memMax !== undefined) r.push(['메모리 한도 (memory.max)', s.memMax === null ? '없음' : fmtBytes(s.memMax)]);
	if (s.memHigh !== undefined && s.memHigh !== null) r.push(['memory.high', fmtBytes(s.memHigh)]);
	if (s.memCurrent !== undefined) r.push(['지금 (memory.current)', fmtBytes(s.memCurrent)]);
	if (s.workingSet !== undefined) r.push(['working set (current − inactive_file)', fmtBytes(s.workingSet)]);
	if (s.memPeak !== undefined) r.push(['최고 (memory.peak)', fmtBytes(s.memPeak)]);
	if (s.oomKill !== undefined) r.push(['OOM kill · 한도 닿음 (memory.events)', `${fmt(s.oomKill)} · ${fmt(s.memMaxHits!)}`]);
	if (s.pidsMax !== undefined) r.push(['프로세스·스레드 (pids)', `${s.pidsCurrent !== undefined ? fmt(s.pidsCurrent) : '?'} / ${s.pidsMax === null ? '없음' : fmt(s.pidsMax)}${s.pidsHits ? ` · 막힘 ${fmt(s.pidsHits)}번` : ''}`]);
	return r;
}
