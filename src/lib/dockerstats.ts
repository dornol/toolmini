import { pushTo } from './utils.js';
// docker stats 출력 읽기: 컨테이너마다 메모리 사용·한도·여유, 합계, 한도 없는 컨테이너, 여러 번 잰 결과의 증가량
// 받는 형식 (Docker 29 로 직접 찍어 확인, tests/fixtures/docker-stats):
//   docker stats --no-stream [-a]          CONTAINER ID   NAME   CPU %   MEM USAGE / LIMIT   MEM %   NET I/O   BLOCK I/O   PIDS
//   docker compose stats --no-stream       같은 표
//   docker stats (스트리밍을 파일로 받음)  ESC[H … ESC[K 로 둘러싼 같은 표가 여러 번 → 잰 순서대로 비교
//   docker stats --format json             {"MemUsage":"4.977MiB / 100MiB", ...} 한 줄에 하나
//   --format 'table {{.Name}}\t{{.MemUsage}}'  머리줄의 열 이름으로 찾음
//   kubectl top pods [-A] [--containers]   NAME CPU(cores) MEMORY(bytes): 한도가 없어 화면이 안내하는 jsonpath 명령의 "파드 컨테이너=한도 …" 줄을 함께 받는다 (k3s 로 확인)
// MEM USAGE 는 cgroup 사용량에서 inactive_file(곧 비울 수 있는 페이지 캐시)을 뺀 값이다 (cgroup v2, docker CLI 와 API 값으로 대조).
// 그래서 active 페이지 캐시와 tmpfs(/dev/shm)는 들어가고, JVM 힙 크기와는 다르다.

export type Row = {
	/** 붙여 넣은 글의 줄 번호 (1부터) */
	line: number;
	id?: string;
	name: string;
	cpu: number | null;
	usage: number | null;
	limit: number | null;
	/** docker 가 찍은 MEM % */
	memPct: number | null;
	netIn: number | null;
	netOut: number | null;
	blockIn: number | null;
	blockOut: number | null;
	pids: number | null;
	/** Kubernetes: limits.memory 를 걸지 않음을 한도 목록으로 앎 */
	unlimited?: boolean;
};
export type Snapshot = { line: number; rows: Row[] };
export type Parsed = {
	snapshots: Snapshot[];
	skipped: { line: number; text: string }[];
	/** kubectl top 이면 k8s */
	kind: 'docker' | 'k8s';
	/** kubectl top 의 줄 중 한도 목록에서 한도를 찾은 수 */
	limited?: number;
};

const Ki = 1024;
const UNITS: Record<string, number> = {
	b: 1,
	kib: Ki,
	mib: Ki ** 2,
	gib: Ki ** 3,
	tib: Ki ** 4,
	pib: Ki ** 5,
	kb: 1e3,
	mb: 1e6,
	gb: 1e9,
	tb: 1e12,
	pb: 1e15,
	k: Ki,
	m: Ki ** 2,
	g: Ki ** 3,
	t: Ki ** 4
};

/** 4.977MiB, 1.55kB, 0B, 7.748GiB, 4.678MB(podman 은 십진) → 바이트 */
export function parseSize(s: string): number | null {
	const m = /^(\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s*([a-z]*)$/i.exec(s.trim());
	if (!m) return null;
	const u = UNITS[(m[2] || 'b').toLowerCase()];
	return u == null ? null : parseFloat(m[1]) * u;
}

/** Kubernetes 수량: 64Mi·1Gi·128974848·100M(=100×10⁶)·1e9·1500m(밀리) → 바이트 */
export function parseQuantity(s: string): number | null {
	const m = /^(\d+(?:\.\d+)?(?:e[+-]?\d+)?)(Ki|Mi|Gi|Ti|Pi|Ei|k|K|M|G|T|P|E|m)?$/.exec(s.trim());
	if (!m) return null;
	const n = parseFloat(m[1]);
	const u: Record<string, number> = { Ki: Ki, Mi: Ki ** 2, Gi: Ki ** 3, Ti: Ki ** 4, Pi: Ki ** 5, Ei: Ki ** 6, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18, m: 1e-3 };
	return n * (m[2] ? u[m[2]] : 1);
}

function pct(s: string): number | null {
	const m = /^(\d+(?:\.\d+)?)%$/.exec(s.trim());
	return m ? parseFloat(m[1]) : null;
}

function pair(s: string | undefined): [number | null, number | null] {
	if (s == null) return [null, null];
	const [a, b] = s.split('/').map((x) => x.trim());
	return [a ? parseSize(a) : null, b ? parseSize(b) : null];
}

type Col = 'id' | 'container' | 'name' | 'cpu' | 'mem' | 'memPct' | 'net' | 'block' | 'pids' | 'priv' | 'cputime' | 'avgcpu';
/** 머리줄 열 이름 (긴 것부터 찾는다). 값에 " / " 가 들어가는 열은 slash */
const HEADS: [RegExp, Col, boolean][] = [
	[/^CONTAINER ID\b/, 'id', false],
	[/^MEM USAGE \/ LIMIT\b/, 'mem', true],
	[/^PRIV WORKING SET\b/, 'priv', false],
	[/^MEM %/, 'memPct', false],
	[/^CPU TIME\b/, 'cputime', false],
	[/^AVG CPU %/, 'avgcpu', false],
	[/^CPU %/, 'cpu', false],
	[/^NET I\/?O\b/, 'net', true],
	[/^BLOCK I\/?O\b/, 'block', true],
	[/^PIDS\b/, 'pids', false],
	[/^CONTAINER\b/, 'container', false],
	[/^NAME\b/, 'name', false],
	[/^ID\b/, 'id', false]
];

/** "CONTAINER ID   NAME  CPU %  MEM USAGE / LIMIT ..." → 열 목록. 알 수 없는 낱말이 있으면 null */
function header(line: string): { col: Col; slash: boolean }[] | null {
	const cols: { col: Col; slash: boolean }[] = [];
	let s = line.trim();
	while (s) {
		const h = HEADS.find(([re]) => re.test(s));
		if (!h) return null;
		cols.push({ col: h[1], slash: h[2] });
		s = s.replace(h[0], '').trim();
	}
	return cols.some((c) => c.col === 'mem' || c.col === 'priv' || c.col === 'memPct') ? cols : null;
}

const DEFAULT_COLS = header('CONTAINER ID   NAME   CPU %   MEM USAGE / LIMIT   MEM %   NET I/O   BLOCK I/O   PIDS')!;

/** 값 줄을 열에 맞춰 나눈다: "a / b" 를 한 칸으로 붙이고 공백으로 자른다 (붙여 넣으며 공백이 줄어도 읽힌다. 컨테이너 이름에는 / 가 없다) */
function cells(line: string, cols: { col: Col; slash: boolean }[]): Record<string, string> | null {
	const tok = line
		.trim()
		.replace(/\s*\/\s*/g, '/')
		.split(/\s+/);
	if (tok.length !== cols.length) return null;
	const out: Record<string, string> = {};
	cols.forEach((c, i) => {
		if (!c.slash && tok[i].includes('/')) return;
		out[c.col] = tok[i];
	});
	return Object.keys(out).length === cols.length ? out : null;
}

function toRow(c: Record<string, string>, line: number): Row | null {
	const name = c.name ?? c.container ?? c.id;
	if (!name) return null;
	const [usage, limit] = c.mem != null ? pair(c.mem) : [c.priv != null ? parseSize(c.priv) : null, null];
	if (c.mem != null && usage == null) return null;
	const [netIn, netOut] = pair(c.net);
	const [blockIn, blockOut] = pair(c.block);
	const pids = c.pids != null && /^\d+$/.test(c.pids) ? Number(c.pids) : null;
	const row: Row = { line, name, cpu: c.cpu != null ? pct(c.cpu) : null, usage, limit, memPct: c.memPct != null ? pct(c.memPct) : null, netIn, netOut, blockIn, blockOut, pids };
	if (c.id && c.id !== name) row.id = c.id;
	return row;
}

function fromJson(o: Record<string, unknown>, line: number): Row | null {
	const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : undefined);
	const c: Record<string, string> = {};
	const map: [string, Col][] = [
		['ID', 'id'],
		['Container', 'container'],
		['Name', 'name'],
		['CPUPerc', 'cpu'],
		['MemUsage', 'mem'],
		['MemPerc', 'memPct'],
		['NetIO', 'net'],
		['BlockIO', 'block'],
		['PIDs', 'pids']
	];
	for (const [k, col] of map) if (s(k) != null) c[col] = s(k)!;
	if (c.mem == null && c.memPct == null) return null;
	// Windows 컨테이너는 MemUsage 에 한도 없이 사용량만 ("12.3MiB")
	if (c.mem != null && !c.mem.includes('/')) {
		c.priv = c.mem;
		delete c.mem;
	}
	return toRow(c, line);
}

/** kubectl top pods 머리줄: [NAMESPACE] [POD] NAME CPU(cores) MEMORY(bytes) */
const K8S_HEAD = /^(NAMESPACE\s+)?(POD\s+)?NAME\s+CPU\(cores\)\s+MEMORY\(bytes\)\s*$/;
/** 화면이 안내하는 한도 명령의 한 줄: "[ns/]파드 컨테이너=64Mi 컨테이너2=" */
const K8S_LIMIT = /^(\S+)((?:\s+[a-z0-9][\w.-]*=\S*)+)$/;
export const K8S_LIMIT_CMD = `kubectl get pods -A -o jsonpath='{range .items[*]}{.metadata.namespace}/{.metadata.name}{range .spec.containers[*]}{" "}{.name}={.resources.limits.memory}{end}{"\\n"}{end}'`;

/** 붙여 넣은 글 → 잰 순서대로 스냅숏. 머리줄이 다시 나오거나 같은 컨테이너가 다시 나오면 다음 스냅숏 */
export function parseStats(text: string): Parsed {
	// 스트리밍 출력의 화면 지우기(ESC[H ESC[J ESC[K ESC[2J)와 색은 지운다. 표마다 머리줄이 다시 나와 스냅숏이 나뉜다.
	// Firefox·Safari 는 textarea 에 붙여 넣을 때 ESC 문자를 버려 "[K" 만 남고, cat -v 로 본 것은 "^[[K" 다 (컨테이너 이름·값에는 [ 가 없다)
	const lines = text
		.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
		.replace(/(\^\[)?\[[0-9;?]*[HJK]/g, '')
		.replace(/\r\n?/g, '\n')
		.split('\n');
	const snapshots: Snapshot[] = [];
	const skipped: Parsed['skipped'] = [];
	let cols: ReturnType<typeof header> = null;
	let k8s: { ns: boolean; pod: boolean } | null = null;
	// 파드 → 컨테이너 → 한도 (null: 걸지 않음). "ns/파드" 와 "파드" 둘 다로 찾는다
	const limits = new Map<string, Map<string, number | null>>();
	let cur: Snapshot | null = null;
	const push = (row: Row) => {
		if (!cur || cur.rows.some((r) => r.name === row.name)) {
			cur = { line: row.line, rows: [] };
			snapshots.push(cur);
		}
		cur.rows.push(row);
	};
	lines.forEach((raw, i) => {
		const line = i + 1;
		const t = raw.trim();
		if (!t) return;
		if (/^(\$|#|>)?\s*(sudo\s+)?((docker|podman)(\s+compose)?\s+(container\s+)?stats|kubectl\s+(top|get))\b/.test(t)) return;
		const kh = K8S_HEAD.exec(t);
		if (kh) {
			k8s = { ns: !!kh[1], pod: !!kh[2] };
			cols = null;
			cur = { line, rows: [] };
			snapshots.push(cur);
			return;
		}
		const lm = K8S_LIMIT.exec(t);
		if (lm) {
			const m = new Map<string, number | null>();
			for (const kv of lm[2].trim().split(/\s+/)) {
				const [c, v] = [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)];
				m.set(c, v ? parseQuantity(v) : null);
			}
			limits.set(lm[1], m);
			if (lm[1].includes('/')) limits.set(lm[1].slice(lm[1].indexOf('/') + 1), m);
			return;
		}
		if (k8s) {
			const tok = t.split(/\s+/);
			const want = 3 + (k8s.ns ? 1 : 0) + (k8s.pod ? 1 : 0);
			const usage = tok.length === want ? parseQuantity(tok[want - 1]) : null;
			const cpu = tok.length === want ? parseQuantity(tok[want - 2]) : null;
			if (usage == null || cpu == null) {
				skipped.push({ line, text: t });
				return;
			}
			const [ns, pod, ctr] = k8s.ns ? [tok[0], tok[1], k8s.pod ? tok[2] : null] : [null, tok[0], k8s.pod ? tok[1] : null];
			const name = `${ns ? ns + '/' : ''}${pod}${ctr ? '/' + ctr : ''}`;
			// CPU 는 코어 하나를 100% 로 (docker stats 와 같은 기준)
			push({
				line,
				name,
				cpu: Math.round(cpu * 1000) / 10,
				usage,
				limit: null,
				memPct: null,
				netIn: null,
				netOut: null,
				blockIn: null,
				blockOut: null,
				pids: null,
				k8s: { pod: ns ? `${ns}/${pod}` : pod, ctr }
			} as Row);
			return;
		}
		if (t.startsWith('{')) {
			try {
				const row = fromJson(JSON.parse(t), line);
				if (row) return push(row);
			} catch {
				// 아래에서 건너뜀
			}
			skipped.push({ line, text: t });
			return;
		}
		const h = header(t);
		if (h) {
			cols = h;
			cur = { line, rows: [] };
			snapshots.push(cur);
			return;
		}
		const c = cells(t, cols ?? DEFAULT_COLS);
		const row = c && toRow(c, line);
		if (row) push(row);
		else skipped.push({ line, text: t });
	});
	const snaps = snapshots.filter((s) => s.rows.length);
	if (!k8s) return { snapshots: snaps, skipped, kind: 'docker' };
	// kubectl top 의 줄에 한도 붙이기: 컨테이너 줄은 그 컨테이너, 파드 줄은 모든 컨테이너에 한도가 있을 때 합 (하나라도 없으면 파드 전체는 한도 없음)
	let limited = 0;
	for (const sn of snaps)
		for (const r of sn.rows as (Row & { k8s?: { pod: string; ctr: string | null } })[]) {
			const k = r.k8s!;
			delete r.k8s;
			const m = limits.get(k.pod) ?? limits.get(k.pod.slice(k.pod.indexOf('/') + 1));
			if (!m) continue;
			limited++;
			const vals = k.ctr ? [m.get(k.ctr)] : [...m.values()];
			if (vals.some((v) => v === undefined)) continue;
			if (vals.some((v) => v == null)) r.unlimited = true;
			else r.limit = (vals as number[]).reduce((a, b) => a + b, 0);
		}
	if (!limits.size) for (const sn of snaps) for (const r of sn.rows) delete (r as { k8s?: unknown }).k8s;
	return { snapshots: snaps, skipped, kind: 'k8s', limited };
}

export type Level = 'error' | 'warn' | 'info';
export type Note = { level: Level; text: string };
export type Trend = { first: number; last: number; samples: number[]; rising: boolean };
export type Item = {
	row: Row;
	/** 멈춘 컨테이너 (0B / 0B) */
	stopped: boolean;
	/** 한도가 호스트 메모리와 같음: 한도를 안 걸었거나 호스트보다 크게 걸었음 */
	noLimit: boolean;
	/** 한도 대비 사용률 (%). 한도가 없거나 모르면 null */
	pct: number | null;
	/** 한도까지 남은 양 */
	free: number | null;
	trend: Trend | null;
	notes: Note[];
	level: Level | 'ok';
};
export type Analysis = {
	items: Item[];
	/** 호스트(Docker VM) 메모리와 어떻게 알았나 */
	host: { bytes: number; from: 'input' | 'guess' } | null;
	running: number;
	stopped: number;
	usage: number;
	/** 한도를 건 컨테이너들의 한도 합 */
	limitSum: number;
	limited: number;
	noLimit: number;
	snapshots: number;
	notes: Note[];
	kind: Parsed['kind'];
};

const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 0.001;
const RANK: Record<Item['level'], number> = { error: 0, warn: 1, info: 2, ok: 3 };

export function fmt(b: number): string {
	const a = Math.abs(b);
	const s = b < 0 ? '-' : '';
	if (a >= Ki ** 3) return `${s}${+(a / Ki ** 3).toFixed(2)} GiB`;
	if (a >= Ki ** 2) return `${s}${+(a / Ki ** 2).toFixed(1)} MiB`;
	if (a >= Ki) return `${s}${+(a / Ki).toFixed(1)} KiB`;
	return `${s}${Math.round(a)} B`;
}

/**
 * 마지막 스냅숏을 기준으로 컨테이너마다 판정한다.
 * host: 호스트 메모리(바이트). 없으면 가장 큰 한도를 두 개 이상이 같이 쓰고 그 값이 MiB 로 떨어지지 않으면 호스트 메모리로 본다 (한도 없는 컨테이너는 LIMIT 에 호스트 메모리가 찍힌다)
 */
export function analyze(p: Parsed, opt: { host?: number | null } = {}): Analysis {
	const snaps = p.snapshots;
	// 컨테이너마다 마지막으로 본 줄 (중간에 빠진 컨테이너도 남긴다)
	const last = new Map<string, Row>();
	const series = new Map<string, number[]>();
	for (const s of snaps)
		for (const r of s.rows) {
			last.set(r.name, r);
			if (r.usage != null && !(r.usage === 0 && r.limit === 0)) pushTo(series, r.name, r.usage);
		}
	const rows = [...last.values()];
	const live = rows.filter((r) => !(r.usage === 0 && r.limit === 0));

	let host: Analysis['host'] = opt.host && opt.host > 0 ? { bytes: opt.host, from: 'input' } : null;
	if (!host && p.kind !== 'k8s') {
		const limits = live.map((r) => r.limit).filter((x): x is number => x != null && x > 0);
		const max = limits.length ? Math.max(...limits) : 0;
		// 사람이 건 한도(-m 512m, 1g)는 MiB 로 딱 떨어지고, 호스트 메모리(7.748GiB)는 커널이 떼어 간 만큼 떨어지지 않는다
		if (max && max % Ki ** 2 !== 0 && limits.filter((x) => same(x, max)).length >= 2) host = { bytes: max, from: 'guess' };
	}

	const items: Item[] = rows.map((row) => {
		const stopped = row.usage === 0 && row.limit === 0;
		const notes: Note[] = [];
		const noLimit = !!row.unlimited || (!stopped && host != null && row.limit != null && (same(row.limit, host.bytes) || row.limit > host.bytes));
		const pct = !stopped && !noLimit && row.usage != null && row.limit ? (row.usage / row.limit) * 100 : null;
		const free = pct != null ? row.limit! - row.usage! : null;
		if (stopped) notes.push({ level: 'info', text: '멈춘 컨테이너입니다 (docker stats -a 로 보면 0B / 0B).' });
		if (pct != null && pct >= 90)
			notes.push({
				level: 'error',
				text: `한도의 ${pct.toFixed(1)}% 를 씁니다. 남은 ${fmt(free!)} 를 넘기면 커널이 컨테이너 안 프로세스를 죽입니다 (OOMKilled, 종료 코드 137). 다만 페이지 캐시가 많으면 커널이 먼저 비웁니다.`
			});
		else if (pct != null && pct >= 80) notes.push({ level: 'warn', text: `한도의 ${pct.toFixed(1)}% 를 씁니다 (남은 ${fmt(free!)}).` });
		if (row.unlimited)
			notes.push({
				level: 'warn',
				text: `메모리 한도(resources.limits.memory)가 없는 컨테이너가 있습니다. 메모리가 새면 노드 메모리를 다 쓰고, 노드가 모자라면 이 파드가 먼저 쫓겨납니다(Evicted). limits.memory 를 거세요.`
			});
		else if (noLimit)
			notes.push({
				level: 'warn',
				text: `메모리 한도가 없습니다 (LIMIT 가 호스트 메모리 ${fmt(host!.bytes)}). 메모리가 새면 호스트 전체를 써 다른 컨테이너까지 함께 죽을 수 있습니다. docker run -m, compose 의 mem_limit 또는 deploy.resources.limits.memory 로 거세요.${row.limit! > host!.bytes * 1.001 ? '' : ' 호스트보다 큰 한도를 건 경우에도 이렇게 보입니다.'}`
			});
		if (row.pids != null && row.pids >= 500)
			notes.push({ level: 'info', text: `프로세스·스레드가 ${row.pids}개입니다 (PIDS 는 스레드까지 셉니다). JVM 이면 스레드마다 스택(보통 1 MiB 예약)이 힙 밖 메모리를 씁니다.` });
		let trend: Trend | null = null;
		const sm = series.get(row.name) ?? [];
		if (sm.length >= 2) {
			const first = sm[0];
			const lastU = sm[sm.length - 1];
			const distinct = sm.filter((v, i) => i === 0 || v !== sm[i - 1]).length;
			const grew = lastU - first;
			const big = grew >= Ki ** 2 && grew >= first * 0.05;
			const nondec = sm.every((v, i) => i === 0 || v >= sm[i - 1]);
			trend = { first, last: lastU, samples: sm, rising: big && nondec && distinct >= 3 };
			if (trend.rising) notes.push({ level: 'warn', text: `잴 때마다 늘었습니다: ${fmt(first)} → ${fmt(lastU)} (+${fmt(grew)}, ${sm.length}번). 계속 늘면 메모리 누수일 수 있습니다.` });
			else if (big) notes.push({ level: 'info', text: `처음보다 ${fmt(grew)} 늘었습니다 (${fmt(first)} → ${fmt(lastU)}).` });
		}
		const level = notes.reduce<Item['level']>((a, n) => (RANK[n.level] < RANK[a] ? n.level : a), 'ok');
		return { row, stopped, noLimit, pct, free, trend, notes, level };
	});
	items.sort((a, b) => RANK[a.level] - RANK[b.level] || (b.pct ?? -1) - (a.pct ?? -1) || (b.row.usage ?? 0) - (a.row.usage ?? 0));

	const running = items.filter((x) => !x.stopped);
	const limitedItems = running.filter((x) => !x.noLimit && x.row.limit != null && x.row.limit > 0 && (host != null || p.kind === 'k8s'));
	const usage = running.reduce((a, x) => a + (x.row.usage ?? 0), 0);
	const limitSum = limitedItems.reduce((a, x) => a + x.row.limit!, 0);
	const notes: Note[] = [];
	if (host && limitSum > host.bytes)
		notes.push({
			level: 'warn',
			text: `한도를 건 컨테이너 ${limitedItems.length}개의 한도 합 ${fmt(limitSum)} 가 호스트 메모리 ${fmt(host.bytes)} 보다 큽니다. 모두 한도까지 차면 호스트 메모리가 모자랍니다.`
		});
	if (host && usage >= host.bytes * 0.85) notes.push({ level: 'warn', text: `컨테이너들이 호스트 메모리의 ${((usage / host.bytes) * 100).toFixed(0)}% 를 씁니다.` });
	if (p.kind === 'k8s' && !p.limited)
		notes.push({ level: 'info', text: `kubectl top 은 한도를 찍지 않습니다. 이 명령의 출력도 함께 붙여 넣으면 한도 대비 사용률·한도 없는 컨테이너를 봅니다: ${K8S_LIMIT_CMD}` });
	// MiB 로 떨어지지 않는 한도(호스트 메모리처럼 보이는 값)가 있을 때만
	if (!host && p.kind !== 'k8s' && running.some((x) => x.row.limit != null && x.row.limit > 0 && x.row.limit % Ki ** 2 !== 0))
		notes.push({ level: 'info', text: '한도를 안 건 컨테이너는 LIMIT 에 호스트 메모리가 찍힙니다. 어느 것인지 알려면 호스트 메모리를 넣으세요 (docker info 의 Total Memory).' });
	return {
		items,
		host,
		running: running.length,
		stopped: items.length - running.length,
		usage,
		limitSum,
		limited: limitedItems.length,
		noLimit: running.filter((x) => x.noLimit).length,
		snapshots: snaps.length,
		notes,
		kind: p.kind
	};
}

/** 표 한 줄 요약 (복사용) */
export function summaryText(a: Analysis): string {
	const out = [`컨테이너 ${a.running}개 사용 합계 ${fmt(a.usage)}${a.host ? ` (호스트 ${fmt(a.host.bytes)}의 ${((a.usage / a.host.bytes) * 100).toFixed(0)}%)` : ''}`];
	for (const x of a.items) {
		const r = x.row;
		const lim = x.stopped ? '멈춤' : x.noLimit ? '한도 없음' : r.limit != null ? `/ ${fmt(r.limit)} (${x.pct?.toFixed(1)}%)` : '';
		out.push(
			`- ${r.name}: ${r.usage != null ? fmt(r.usage) : '?'} ${lim}${x.trend && x.trend.last !== x.trend.first ? `, ${fmt(x.trend.first)} → ${fmt(x.trend.last)}` : ''}${x.notes.length ? ` — ${x.notes.map((n) => n.text.split('. ')[0].replace(/\.$/, '')).join('; ')}` : ''}`
		);
	}
	for (const n of a.notes) out.push(`※ ${n.text}`);
	return out.join('\n');
}
