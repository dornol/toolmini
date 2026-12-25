/**
 * free 와 /proc/meminfo 읽기 (/server-tools 메모리 탭). 정답: tests/fixtures/linuxmem/make.sh 가 debian·ubuntu·rocky·centos 7 (procps-ng 3.3.10 ~ 4.0.4)
 * 와 alpine·busybox (BusyBox 1.36) 컨테이너에서 찍은 free -b/-k/-m/-h/-w/-t 와 /proc/meminfo
 *  - 열: total used free shared buff/cache available (-w 는 buffers cache 로 나눔, 옛 procps 3.2 는 buffers cached 와 「-/+ buffers/cache」 줄)
 *  - 단위: -h 는 숫자 뒤 글자 (procps 3.3.10·busybox 는 G·M, 3.3.11+ 는 Gi·Mi), 나머지는 글자가 없어 크기로 짐작 (고를 수 있음)
 *  - used: procps-ng 3.3.17 부터 total − available (rocky 9 의 3.3.17 로 확인), 3.3.16 이전과 busybox 는 total − free − buff/cache
 */

export type Unit = 'B' | 'K' | 'M' | 'G';
export const UNIT_BYTES: Record<Unit, number> = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 };
export type MemRow = { total: number; used: number | null; free: number | null; shared: number | null; buffers: number | null; cache: number | null; buffCache: number | null; available: number | null };
export type MemReport = {
	source: 'free' | 'meminfo';
	mem: MemRow;
	swap: { total: number; used: number; free: number } | null;
	/** free 에서 단위 글자가 없어 짐작한 단위 (meminfo·-h 는 null) */
	guessedUnit: Unit | null;
	/** meminfo 만: 그 밖에 볼 만한 값 (바이트) */
	extra?: { dirty: number; shmem: number; commitLimit: number | null; committed: number | null; hugeTotal: number; sReclaimable: number };
};

const SUFFIX = /^(\d+(?:[.,]\d+)?)([BKMGTP])?i?$/;
const SUF_BYTES: Record<string, number> = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4, P: 1024 ** 5 };

/** 「free」 머리 줄: total used free 가 차례로 있고 아는 열 이름만 */
const HEAD_COLS = new Set(['total', 'used', 'free', 'shared', 'buff/cache', 'buffers', 'cache', 'cached', 'available']);
function freeHeader(line: string): string[] | null {
	const t = line.trim().split(/\s+/);
	if (t[0] !== 'total' || t[1] !== 'used' || t[2] !== 'free') return null;
	return t.every((c) => HEAD_COLS.has(c)) ? t : null;
}

export function isFree(text: string): boolean {
	const lines = text.split(/\r?\n/, 50);
	const i = lines.findIndex((l) => freeHeader(l));
	return i >= 0 && /^\s*Mem:\s+\d/.test(lines[i + 1] ?? '');
}

/** free -V 의 「procps-ng 3.3.17」 이상이면 used 가 total − available */
export function newUsedFormula(version: string): boolean | null {
	const m = /procps(?:-ng)? (\d+)\.(\d+)\.(\d+)/.exec(version);
	if (!m) return /BusyBox/.test(version) ? false : null;
	const [a, b, c] = [+m[1], +m[2], +m[3]];
	return a > 3 || (a === 3 && (b > 3 || (b === 3 && c >= 17)));
}

export function isMeminfo(text: string): boolean {
	return /^MemTotal:\s+\d+ kB$/m.test(text.slice(0, 4000)) && /^MemFree:\s+\d+ kB$/m.test(text.slice(0, 4000));
}

/** 단위 글자가 없을 때: Mem total 크기로 짐작 (1 GiB 미만이면 GiB, 1M 미만이면 MiB, 2^32 미만이면 KiB, 그 위는 바이트) */
export function guessUnit(total: number): Unit {
	if (total < 1024) return 'G';
	if (total < 1024 ** 2) return 'M';
	if (total < 2 ** 32) return 'K';
	return 'B';
}

export function parseFree(text: string, unit?: Unit): MemReport | null {
	const lines = text.split(/\r?\n/);
	const hi = lines.findIndex((l) => freeHeader(l));
	if (hi < 0) return null;
	const cols = freeHeader(lines[hi])!;
	const rows: Record<string, string[]> = {};
	for (const l of lines.slice(hi + 1)) {
		const m = /^\s*(Mem|Swap|Total|-\/\+ buffers\/cache):\s*(.*)$/.exec(l);
		if (m) rows[m[1]] = m[2].trim().split(/\s+/);
	}
	if (!rows.Mem) return null;
	const hasSuffix = rows.Mem.some((v) => /[BKMGTP]i?$/.test(v));
	const raw = rows.Mem.map((v) => SUFFIX.exec(v));
	if (raw.some((m) => !m)) return null;
	const totalRaw = +raw[0]![1].replace(',', '.');
	const u: Unit | null = hasSuffix ? null : (unit ?? guessUnit(totalRaw));
	const val = (v: string | undefined): number | null => {
		if (v === undefined) return null;
		const m = SUFFIX.exec(v);
		if (!m) return null;
		const n = +m[1].replace(',', '.');
		return Math.round(n * (m[2] ? SUF_BYTES[m[2]] : UNIT_BYTES[u ?? 'B']));
	};
	const get = (name: string) => (cols.includes(name) ? val(rows.Mem[cols.indexOf(name)]) : null);
	const buffers = get('buffers');
	const cache = get('cache') ?? get('cached');
	const mem: MemRow = {
		total: get('total')!,
		used: get('used'),
		free: get('free'),
		shared: get('shared'),
		buffers,
		cache,
		buffCache: get('buff/cache') ?? (buffers !== null && cache !== null ? buffers + cache : null),
		available: get('available')
	};
	// 옛 procps 3.2: available 이 없고 「-/+ buffers/cache: used free」 의 free 가 그에 가깝다
	if (mem.available === null && rows['-/+ buffers/cache']) mem.available = val(rows['-/+ buffers/cache'][1]);
	let swap: MemReport['swap'] = null;
	if (rows.Swap) {
		const [t, us, f] = rows.Swap.map((v) => val(v));
		if (t !== null && us !== null && f !== null) swap = { total: t, used: us, free: f };
	}
	return { source: 'free', mem, swap, guessedUnit: hasSuffix ? null : u };
}

export function parseMeminfo(text: string): MemReport | null {
	const kv: Record<string, number> = {};
	for (const m of text.matchAll(/^([\w()]+):\s+(\d+)(?: kB)?$/gm)) kv[m[1]] = +m[2] * (/ kB$/.test(m[0]) ? 1024 : 1);
	if (kv.MemTotal === undefined || kv.MemFree === undefined) return null;
	const buffers = kv.Buffers ?? 0;
	// procps 와 같게: cache = Cached + SReclaimable
	const cache = (kv.Cached ?? 0) + (kv.SReclaimable ?? 0);
	const available = kv.MemAvailable ?? null;
	return {
		source: 'meminfo',
		mem: { total: kv.MemTotal, used: available !== null ? kv.MemTotal - available : kv.MemTotal - kv.MemFree - buffers - cache, free: kv.MemFree, shared: kv.Shmem ?? null, buffers, cache, buffCache: buffers + cache, available },
		swap: kv.SwapTotal !== undefined ? { total: kv.SwapTotal, used: kv.SwapTotal - (kv.SwapFree ?? 0), free: kv.SwapFree ?? 0 } : null,
		guessedUnit: null,
		extra: { dirty: kv.Dirty ?? 0, shmem: kv.Shmem ?? 0, commitLimit: kv.CommitLimit ?? null, committed: kv.Committed_AS ?? null, hugeTotal: (kv.HugePages_Total ?? 0) * (kv.Hugepagesize ?? 0), sReclaimable: kv.SReclaimable ?? 0 }
	};
}

/** procps 의 used 두 가지: 3.3.17+ 는 total − available, 그 전(과 busybox)은 total − free − buff/cache */
export function usedBy(m: MemRow, newFormula: boolean): number | null {
	if (newFormula) return m.available === null ? null : m.total - m.available;
	return m.free === null || m.buffCache === null ? null : m.total - m.free - m.buffCache;
}

export type MemHint = { level: 'error' | 'warning' | 'info'; title: string; body: string };
const g = (n: number) => `${(n / 1024 ** 3).toLocaleString('ko-KR', { maximumFractionDigits: 2 })} GiB`;
const pc = (a: number, b: number) => `${((a / b) * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`;

export function memHints(r: MemReport): MemHint[] {
	const out: MemHint[] = [];
	const { mem, swap } = r;
	const avail = mem.available;
	if (avail !== null) {
		const share = avail / mem.total;
		if (share < 0.05) out.push({ level: 'error', title: `쓸 수 있는 메모리가 ${g(avail)} (${pc(avail, mem.total)}) 뿐입니다`, body: '캐시를 비워도 이만큼만 남습니다. 곧 OOM killer 가 프로세스를 죽일 수 있습니다: dmesg 나 journalctl -k 에서 「Out of memory」 를 보고, 많이 쓰는 프로세스는 ps aux --sort=-rss | head 로 찾으세요.' });
		else if (share < 0.1) out.push({ level: 'warning', title: `쓸 수 있는 메모리가 ${pc(avail, mem.total)} 입니다`, body: '여유가 10% 아래입니다. 많이 쓰는 프로세스(ps aux --sort=-rss | head)와 늘어나는지를 보세요.' });
		if (mem.free !== null && mem.free / mem.total < 0.1 && share >= 0.3) out.push({ level: 'info', title: `free 는 ${g(mem.free)} 지만 쓸 수 있는 건 ${g(avail)} 입니다`, body: 'buff/cache 는 파일 캐시라 필요하면 커널이 비웁니다. 부족한지는 free 가 아니라 available 로 보세요.' });
	} else out.push({ level: 'info', title: 'available 열이 없습니다', body: '옛 free (procps 3.2 이전·옛 busybox) 입니다. 대략 free + buffers + cache 가 쓸 수 있는 양입니다. /proc/meminfo 를 붙여 넣으면 MemAvailable 로 정확히 봅니다.' });
	if (swap && swap.total > 0 && swap.used / swap.total >= 0.5) out.push({ level: 'warning', title: `스왑을 ${pc(swap.used, swap.total)} 쓰고 있습니다 (${g(swap.used)})`, body: '예전에 밀려난 뒤 그대로 남은 것일 수도 있습니다. 지금도 오가는지는 vmstat 1 의 si·so 열로 보세요 (계속 0 이 아니면 메모리가 모자람).' });
	if (r.extra?.committed && r.extra.commitLimit && r.extra.committed > r.extra.commitLimit) out.push({ level: 'info', title: `약속한 메모리(Committed_AS ${g(r.extra.committed)})가 CommitLimit ${g(r.extra.commitLimit)} 를 넘었습니다`, body: 'vm.overcommit_memory=0(기본)이면 그대로 동작하지만, 실제로 다 쓰면 OOM 이 납니다.' });
	if (r.extra && r.extra.hugeTotal > 0) out.push({ level: 'info', title: `HugePages 로 ${g(r.extra.hugeTotal)} 를 따로 잡아 두었습니다`, body: '이만큼은 일반 프로세스가 쓸 수 없습니다 (JVM 은 -XX:+UseLargePages 로 씀).' });
	out.push({ level: 'info', title: '컨테이너 안에서 찍었다면 호스트 메모리입니다', body: 'free·/proc/meminfo 는 컨테이너 한도가 아니라 노드(Docker VM) 전체를 보입니다. 한도는 cat /sys/fs/cgroup/memory.max (cgroup v1 은 memory/memory.limit_in_bytes), 사용량은 docker stats 로 보세요.' });
	return out;
}
