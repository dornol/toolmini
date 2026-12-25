import { pushTo } from './utils.js';
// Spring Boot Actuator 메트릭 분석: /actuator/prometheus (Prometheus 텍스트·OpenMetrics) 와 /actuator/metrics JSON 을 읽어
// HTTP 요청(URI 별 건수·오류·p50/p95/p99), HikariCP 풀, Tomcat 스레드, JVM 메모리·GC·스레드, 로그 레벨 개수를 정리하고
// 바닥난 자원을 짚는다. 이전 스냅숏을 주면 카운터·히스토그램은 그 사이 증가량으로 계산한다.

export type Labels = Record<string, string>;
export type Sample = { name: string; labels: Labels; value: number };
export type Family = { name: string; type: string; help: string; samples: Sample[] };
export type Parsed = { format: 'prometheus' | 'openmetrics' | 'actuator-json'; samples: Sample[]; families: Map<string, Family>; names?: string[]; errors: string[] };

const SUFFIXES = ['_bucket', '_count', '_sum', '_total', '_created', '_max', '_gcount', '_gsum', '_info'];

function parseLabels(s: string): Labels {
	const out: Labels = {};
	const re = /\s*([a-zA-Z_][\w]*)\s*=\s*"((?:[^"\\]|\\.)*)"\s*,?/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(s))) out[m[1]] = m[2].replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
	return out;
}

function num(s: string): number {
	if (/^\+?Inf$/i.test(s)) return Infinity;
	if (/^-Inf$/i.test(s)) return -Infinity;
	if (/^NaN$/i.test(s)) return NaN;
	return Number(s);
}

export function parse(text: string): Parsed {
	const t = text.trim();
	if (t.startsWith('{') || t.startsWith('[')) return parseJson(t);
	const families = new Map<string, Family>();
	const samples: Sample[] = [];
	const errors: string[] = [];
	let open = false;
	const fam = (name: string) => {
		let f = families.get(name);
		if (!f) families.set(name, (f = { name, type: 'untyped', help: '', samples: [] }));
		return f;
	};
	for (const raw of t.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line) continue;
		if (line.startsWith('#')) {
			const m = /^#\s*(HELP|TYPE|UNIT)\s+(\S+)\s*(.*)$/.exec(line);
			if (m?.[1] === 'HELP') fam(m[2]).help = m[3];
			else if (m?.[1] === 'TYPE') fam(m[2]).type = m[3].trim();
			if (/^#\s*EOF/.test(line)) open = true;
			continue;
		}
		const m = /^([a-zA-Z_:][\w:]*)(\{(.*)\})?\s+(\S+)(\s+\S+)?$/.exec(line);
		if (!m) {
			if (errors.length < 5) errors.push(line.slice(0, 120));
			continue;
		}
		const s: Sample = { name: m[1], labels: m[3] ? parseLabels(m[3]) : {}, value: num(m[4]) };
		samples.push(s);
		// 가족 이름: TYPE 에 있는 이름 중 접미사를 뗀 것
		let base = s.name;
		if (!families.has(base)) for (const suf of SUFFIXES) if (base.endsWith(suf) && families.has(base.slice(0, -suf.length))) {
			base = base.slice(0, -suf.length);
			break;
		}
		fam(base).samples.push(s);
	}
	if (!samples.length && !errors.length) errors.push('메트릭 줄이 없습니다');
	return { format: open || /^#\s*EOF\s*$/m.test(t) ? 'openmetrics' : 'prometheus', samples, families, errors };
}

/** /actuator/metrics JSON → Prometheus 이름의 샘플 (Micrometer 의 이름 규칙을 따름) */
function parseJson(t: string): Parsed {
	const families = new Map<string, Family>();
	const samples: Sample[] = [];
	const errors: string[] = [];
	let names: string[] | undefined;
	const objs: unknown[] = [];
	// 이어 붙인 JSON 여러 개도 받는다
	let depth = 0, start = -1, inStr = false;
	for (let i = 0; i < t.length; i++) {
		const c = t[i];
		if (inStr) {
			if (c === '\\') i++;
			else if (c === '"') inStr = false;
			continue;
		}
		if (c === '"') inStr = true;
		else if (c === '{' || c === '[') {
			if (depth++ === 0) start = i;
		} else if ((c === '}' || c === ']') && --depth === 0) {
			try {
				const v = JSON.parse(t.slice(start, i + 1));
				if (Array.isArray(v)) objs.push(...v);
				else objs.push(v);
			} catch (e) {
				errors.push(`JSON 오류: ${(e as Error).message}`);
			}
		}
	}
	for (const o of objs as Record<string, unknown>[]) {
		if (!o || typeof o !== 'object') continue;
		if (Array.isArray(o.names)) {
			names = (o.names as string[]).slice().sort();
			continue;
		}
		if (typeof o.name !== 'string' || !Array.isArray(o.measurements)) continue;
		const snake = o.name.replace(/[.-]/g, '_');
		const unit = typeof o.baseUnit === 'string' ? o.baseUnit : '';
		const withUnit = unit && !snake.endsWith('_' + unit) ? `${snake}_${unit}` : snake;
		const ms = o.measurements as { statistic: string; value: number }[];
		const timer = ms.some((m) => m.statistic === 'TOTAL_TIME');
		const f: Family = { name: withUnit, type: timer ? 'summary' : ms.some((m) => m.statistic === 'COUNT') ? 'counter' : 'gauge', help: typeof o.description === 'string' ? o.description : '', samples: [] };
		for (const m of ms) {
			const name = m.statistic === 'VALUE' ? withUnit : m.statistic === 'TOTAL_TIME' ? `${withUnit}_sum` : m.statistic === 'MAX' ? `${withUnit}_max` : m.statistic === 'COUNT' ? (timer ? `${withUnit}_count` : `${snake}_total`) : m.statistic === 'ACTIVE_TASKS' ? `${withUnit}_active_count` : m.statistic === 'DURATION' ? `${withUnit}_duration_sum` : `${withUnit}_${m.statistic.toLowerCase()}`;
			const s = { name, labels: {}, value: m.value };
			samples.push(s);
			f.samples.push(s);
		}
		families.set(f.name, f);
	}
	if (!samples.length && !names) errors.push('/actuator/metrics 형식의 JSON 이 아닙니다');
	return { format: 'actuator-json', samples, families, names, errors };
}

// ── 조회 도우미 ──

const key = (s: Sample) => s.name + '{' + Object.entries(s.labels).sort().map(([k, v]) => `${k}=${v}`).join(',') + '}';

// 이름별 샘플 색인 (Parsed 마다 한 번): find 를 풀·실행기·메모리 영역마다 부르니 매번 전체를 훑으면 (시리즈 × 샘플) 로 느려진다
const byName = new WeakMap<Sample[], Map<string, Sample[]>>();
function find(p: Parsed, name: string, where: Labels = {}): Sample[] {
	let idx = byName.get(p.samples);
	if (!idx) {
		idx = new Map();
		for (const s of p.samples) pushTo(idx, s.name, s);
		byName.set(p.samples, idx);
	}
	const ws = Object.entries(where);
	const xs = idx.get(name) ?? [];
	return ws.length ? xs.filter((s) => ws.every(([k, v]) => s.labels[k] === v)) : xs.slice();
}
const one = (p: Parsed, name: string, where: Labels = {}) => find(p, name, where)[0]?.value;
const sum = (ss: Sample[]) => ss.reduce((a, s) => a + (Number.isFinite(s.value) ? s.value : 0), 0);

/** 누적값(카운터·히스토그램)은 이전 스냅숏을 빼서 그 사이 증가량으로 (재시작으로 줄었으면 지금 값) */
function deltaOf(cur: Parsed, prev?: Parsed): Parsed {
	if (!prev) return cur;
	const before = new Map(prev.samples.map((s) => [key(s), s.value]));
	const cumulative = (s: Sample) => /(_total|_count|_sum|_bucket)$/.test(s.name) && !/_g(count|sum)$/.test(s.name);
	const samples = cur.samples.map((s) => {
		if (!cumulative(s)) return s;
		const b = before.get(key(s));
		return b === undefined || b > s.value ? s : { ...s, value: s.value - b };
	});
	return { ...cur, samples };
}

/** Prometheus histogram_quantile 와 같은 선형 보간. 마지막 유한 경계를 넘으면 그 경계와 over=true */
export function quantile(q: number, buckets: [number, number][]): { value: number; over: boolean } | undefined {
	const bs = buckets.filter(([le]) => !Number.isNaN(le)).sort((a, b) => a[0] - b[0]);
	if (!bs.length) return;
	const total = bs[bs.length - 1][1];
	if (!(total > 0)) return;
	const rank = q * total;
	let prevLe = 0, prevC = 0;
	for (const [le, c] of bs) {
		if (c >= rank) {
			if (le === Infinity) return { value: prevLe, over: true };
			if (c === prevC) return { value: le, over: false };
			return { value: prevLe + ((le - prevLe) * (rank - prevC)) / (c - prevC), over: false };
		}
		prevLe = le;
		prevC = c;
	}
	return { value: prevLe, over: true };
}

// ── 분석 ──

export type Level = 'error' | 'warning' | 'info' | 'ok';
export type Finding = { level: Level; area: string; msg: string; hint?: string };

export type HttpRow = {
	method: string;
	uri: string;
	count: number;
	errors5xx: number;
	errors4xx: number;
	statuses: Record<string, number>;
	exceptions: Record<string, number>;
	sumSec: number;
	avg?: number;
	max?: number;
	p50?: number;
	p95?: number;
	p99?: number;
	p99Over?: boolean;
	quantileSource?: 'histogram' | 'percentile';
};

export type Pool = { name: string; active?: number; idle?: number; total?: number; max?: number; min?: number; pending?: number; timeouts?: number; acquireAvg?: number; acquireMax?: number; usageAvg?: number; usageMax?: number };
export type MemPool = { area: string; id: string; used: number; committed?: number; max?: number };

export type Report = {
	format: Parsed['format'];
	interval?: number;
	app: { uptime?: number; ready?: number; jvm?: string; cpu?: number; systemCpu?: number; cpus?: number; filesOpen?: number; filesMax?: number };
	http: HttpRow[];
	httpClient: HttpRow[];
	activeRequests?: number;
	pools: Pool[];
	tomcat?: { busy?: number; current?: number; max?: number; sessions?: number };
	executors: { name: string; active?: number; pool?: number; max?: number; queued?: number; remaining?: number; completed?: number }[];
	heap?: { used: number; committed: number; max: number };
	nonHeap?: { used: number; committed: number };
	memPools: MemPool[];
	gc: { name: string; action: string; cause: string; count: number; sum: number; max?: number }[];
	gcLive?: { live: number; max: number };
	threads?: { live?: number; daemon?: number; peak?: number; states: Record<string, number> };
	logs: Record<string, number>;
	caches: { name: string; hits: number; misses: number; size?: number; evictions?: number }[];
	findings: Finding[];
	counts: { samples: number; families: number };
};

function httpRows(p: Parsed, metric: string, uriKey: 'uri'): HttpRow[] {
	const groups = new Map<string, HttpRow & { buckets: Map<number, number>; qs: Map<number, number[]> }>();
	const g = (s: Sample) => {
		const method = s.labels.method ?? '';
		const uri = s.labels[uriKey] ?? s.labels.client_name ?? '';
		const k = method + ' ' + uri;
		let r = groups.get(k);
		if (!r) groups.set(k, (r = { method, uri, count: 0, errors5xx: 0, errors4xx: 0, statuses: {}, exceptions: {}, sumSec: 0, buckets: new Map(), qs: new Map() }));
		return r;
	};
	for (const s of p.samples) {
		if (!s.name.startsWith(metric)) continue;
		const suf = s.name.slice(metric.length);
		if (suf === '_count') {
			const r = g(s);
			r.count += s.value;
			const st = s.labels.status ?? '';
			r.statuses[st] = (r.statuses[st] ?? 0) + s.value;
			if (/^5/.test(st) || s.labels.outcome === 'SERVER_ERROR') r.errors5xx += s.value;
			else if (/^4/.test(st) || s.labels.outcome === 'CLIENT_ERROR') r.errors4xx += s.value;
			const ex = s.labels.exception ?? s.labels.error;
			if (ex && ex !== 'none' && ex !== 'None') r.exceptions[ex] = (r.exceptions[ex] ?? 0) + s.value;
		} else if (suf === '_sum') g(s).sumSec += s.value;
		else if (suf === '_max') g(s).max = Math.max(g(s).max ?? 0, s.value);
		else if (suf === '_bucket') {
			const le = num(s.labels.le ?? 'NaN');
			const r = g(s);
			r.buckets.set(le, (r.buckets.get(le) ?? 0) + s.value);
		} else if (suf === '' && s.labels.quantile) {
			const r = g(s);
			const q = Number(s.labels.quantile);
			pushTo(r.qs, q, s.value);
		}
	}
	const rows: HttpRow[] = [];
	for (const r of groups.values()) {
		if (!r.count) continue;
		const { buckets, qs, ...row } = r;
		if (row.count) row.avg = row.sumSec / row.count;
		if (buckets.size) {
			const bs = [...buckets.entries()];
			const q50 = quantile(0.5, bs), q95 = quantile(0.95, bs), q99 = quantile(0.99, bs);
			Object.assign(row, { p50: q50?.value, p95: q95?.value, p99: q99?.value, p99Over: q99?.over, quantileSource: 'histogram' as const });
		} else if (qs.size) {
			// percentiles 설정: 상태별로 따로라 가장 나쁜 값 (합칠 수 없음)
			const pick = (q: number) => (qs.has(q) ? Math.max(...qs.get(q)!) : undefined);
			Object.assign(row, { p50: pick(0.5), p95: pick(0.95), p99: pick(0.99), quantileSource: 'percentile' as const });
		}
		rows.push(row);
	}
	return rows.sort((a, b) => b.count - a.count);
}

const fmtS = (s: number) => (s >= 1 ? `${s.toFixed(s >= 10 ? 0 : 2)}초` : `${Math.round(s * 1000)}ms`);
const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`;
export const fmtBytes = (b: number) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(2)} GiB` : b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(b >= 100 << 20 ? 0 : 1)} MiB` : b >= 1024 ? `${Math.round(b / 1024)} KiB` : `${b} B`);
export const fmtSec = fmtS;

export function analyze(curText: string | Parsed, prevText?: string | Parsed): Report {
	const cur = typeof curText === 'string' ? parse(curText) : curText;
	const prev = prevText === undefined || prevText === '' ? undefined : typeof prevText === 'string' ? parse(prevText) : prevText;
	const d = deltaOf(cur, prev);
	const findings: Finding[] = [];
	const up = one(cur, 'process_uptime_seconds');
	const upPrev = prev ? one(prev, 'process_uptime_seconds') : undefined;
	const interval = up !== undefined && upPrev !== undefined && up > upPrev ? up - upPrev : undefined;
	if (prev && up !== undefined && upPrev !== undefined && up < upPrev) findings.push({ level: 'warning', area: '비교', msg: `지금 스냅숏의 가동 시간(${fmtS(up)})이 이전(${fmtS(upPrev)})보다 짧습니다. 그 사이 재시작해서 누적값을 그대로 씁니다.` });

	// 앱
	const jvmInfo = find(cur, 'jvm_info')[0]?.labels;
	const app: Report['app'] = {
		uptime: up,
		ready: one(cur, 'application_ready_time_seconds'),
		jvm: jvmInfo ? [jvmInfo.vendor, jvmInfo.runtime, jvmInfo.version].filter(Boolean).join(' ') : undefined,
		cpu: one(cur, 'process_cpu_usage'),
		systemCpu: one(cur, 'system_cpu_usage'),
		cpus: one(cur, 'system_cpu_count'),
		filesOpen: one(cur, 'process_files_open_files') ?? one(cur, 'process_files_open'),
		filesMax: one(cur, 'process_files_max_files') ?? one(cur, 'process_files_max')
	};
	if (app.cpu !== undefined && app.cpu >= 0.85) findings.push({ level: 'warning', area: 'CPU', msg: `프로세스 CPU 사용률 ${pct(app.cpu, 1)} (코어 ${app.cpus ?? '?'}개 기준). 순간 값이라 여러 번 찍어 보세요.` });
	if (app.filesOpen !== undefined && app.filesMax && app.filesOpen / app.filesMax >= 0.8) findings.push({ level: 'error', area: '파일', msg: `열린 파일 ${app.filesOpen} / 한도 ${app.filesMax}. 소켓·파일을 닫지 않거나 한도(ulimit -n, LimitNOFILE)가 작습니다.` });

	// HTTP 서버
	const http = httpRows(d, 'http_server_requests_seconds', 'uri');
	const httpClient = httpRows(d, 'http_client_requests_seconds', 'uri');
	const activeRequests = one(cur, 'http_server_requests_active_seconds_gcount') ?? one(cur, 'http_server_requests_active_seconds_active_count');
	const app5xx = http.filter((r) => !/^\/actuator/.test(r.uri));
	for (const r of app5xx) {
		if (r.errors5xx > 0) {
			const ex = Object.entries(r.exceptions).sort((a, b) => b[1] - a[1]).map(([e, n]) => `${e} ${n}건`).join(', ');
			findings.push({ level: r.errors5xx / r.count >= 0.05 ? 'error' : 'warning', area: 'HTTP', msg: `${r.method} ${r.uri}: 5xx ${r.errors5xx}건 / ${r.count}건 (${pct(r.errors5xx, r.count)})${ex ? ` — ${ex}` : ''}`, hint: hintFor(Object.keys(r.exceptions)) });
		}
		if (r.p99 !== undefined && r.p99 >= 1 && r.count >= 5) findings.push({ level: 'warning', area: 'HTTP', msg: `${r.method} ${r.uri}: p99 ${r.p99Over ? '> ' : ''}${fmtS(r.p99)} (평균 ${fmtS(r.avg ?? 0)}, ${r.count}건)` });
		else if (r.max !== undefined && r.max >= 2 && r.quantileSource === undefined) findings.push({ level: 'info', area: 'HTTP', msg: `${r.method} ${r.uri}: 최근 최대 ${fmtS(r.max)} (평균 ${fmtS(r.avg ?? 0)}). 분포를 보려면 percentiles-histogram 을 켜세요.` });
	}
	if (http.some((r) => r.uri === 'UNKNOWN' && r.count > 0)) findings.push({ level: 'info', area: 'HTTP', msg: `uri="UNKNOWN" 요청 ${sum(http.filter((r) => r.uri === 'UNKNOWN').map((r) => ({ value: r.count }) as Sample))}건: 매핑이 없는 경로(404)·필터에서 끝난 요청입니다. 스캐너 요청이 많으면 여기에 쌓입니다.` });
	const rawUris = http.filter((r) => /\/\d{2,}(\/|$)|\/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(r.uri));
	if (rawUris.length >= 3) findings.push({ level: 'warning', area: 'HTTP', msg: `uri 태그에 실제 ID 가 들어간 행이 ${rawUris.length}개 (예: ${rawUris[0].uri}). 경로 템플릿 없이 기록되어 메트릭 수가 끝없이 늘어납니다 (카디널리티 폭발).`, hint: 'RestTemplate·WebClient 는 uri 변수({id})로 부르거나 ObservationFilter 로 uri 를 묶으세요.' });
	if (http.length && cur.format !== 'actuator-json' && !http.some((r) => r.quantileSource)) findings.push({ level: 'info', area: 'HTTP', msg: 'p95·p99 를 보려면 management.metrics.distribution.percentiles-histogram.http.server.requests=true 를 켜세요 (평균·최대만 있음).' });

	// Hikari
	const poolNames = [...new Set(find(cur, 'hikaricp_connections_max').map((s) => s.labels.pool))];
	const pools: Pool[] = poolNames.map((name) => {
		const w = { pool: name };
		const acqC = one(d, 'hikaricp_connections_acquire_seconds_count', w), acqS = one(d, 'hikaricp_connections_acquire_seconds_sum', w);
		const useC = one(d, 'hikaricp_connections_usage_seconds_count', w), useS = one(d, 'hikaricp_connections_usage_seconds_sum', w);
		return {
			name,
			active: one(cur, 'hikaricp_connections_active', w),
			idle: one(cur, 'hikaricp_connections_idle', w),
			total: one(cur, 'hikaricp_connections', w),
			max: one(cur, 'hikaricp_connections_max', w),
			min: one(cur, 'hikaricp_connections_min', w),
			pending: one(cur, 'hikaricp_connections_pending', w),
			timeouts: one(d, 'hikaricp_connections_timeout_total', w),
			acquireAvg: acqC ? (acqS ?? 0) / acqC : undefined,
			acquireMax: one(cur, 'hikaricp_connections_acquire_seconds_max', w),
			usageAvg: useC ? (useS ?? 0) / useC : undefined,
			usageMax: one(cur, 'hikaricp_connections_usage_seconds_max', w)
		};
	});
	for (const p of pools) {
		if (p.max && p.active !== undefined && p.active >= p.max && (p.pending ?? 0) > 0) findings.push({ level: 'error', area: 'DB 풀', msg: `${p.name}: 커넥션 ${p.active}/${p.max} 모두 사용 중이고 ${p.pending}개 스레드가 기다립니다 (풀 고갈).`, hint: '커넥션을 오래 잡는 곳(트랜잭션 안의 외부 API 호출·sleep·느린 쿼리, open-in-view)을 먼저 찾고, 그다음 maximum-pool-size 를 봅니다. 풀만 키우면 DB 가 먼저 지칩니다.' });
		else if (p.max && p.active !== undefined && p.active >= p.max) findings.push({ level: 'warning', area: 'DB 풀', msg: `${p.name}: 커넥션 ${p.active}/${p.max} 모두 사용 중 (아직 대기 없음).` });
		if ((p.timeouts ?? 0) > 0) findings.push({ level: 'error', area: 'DB 풀', msg: `${p.name}: 커넥션을 못 얻고 시간 초과 ${p.timeouts}건${interval ? ` (${fmtS(interval)} 동안)` : ''}. 앱 로그에는 SQLTransientConnectionException "Connection is not available, request timed out after …ms" 로, Spring 에서는 CannotCreateTransactionException·CannotGetJdbcConnectionException 으로 보입니다.`, hint: 'connection-timeout(기본 30초)을 늘리는 것은 대기만 길게 할 뿐입니다. 커넥션 사용 시간(usage)을 줄이세요.' });
		if (p.usageMax !== undefined && p.usageMax >= 1) findings.push({ level: 'warning', area: 'DB 풀', msg: `${p.name}: 커넥션 한 번 빌려 쓴 최대 시간 ${fmtS(p.usageMax)}${p.usageAvg !== undefined ? ` (평균 ${fmtS(p.usageAvg)})` : ''}. 트랜잭션이 길게 잡혀 있습니다.` });
		if (p.acquireMax !== undefined && p.acquireMax >= 0.1 && !(p.timeouts! > 0)) findings.push({ level: 'warning', area: 'DB 풀', msg: `${p.name}: 커넥션을 얻는 데 최대 ${fmtS(p.acquireMax)} 기다렸습니다.` });
	}

	// Tomcat
	const tBusy = sum(find(cur, 'tomcat_threads_busy_threads')), tMax = sum(find(cur, 'tomcat_threads_config_max_threads')), tCur = sum(find(cur, 'tomcat_threads_current_threads'));
	const tomcat = find(cur, 'tomcat_threads_config_max_threads').length || find(cur, 'tomcat_sessions_active_current_sessions').length ? { busy: find(cur, 'tomcat_threads_busy_threads').length ? tBusy : undefined, current: tCur || undefined, max: tMax || undefined, sessions: one(cur, 'tomcat_sessions_active_current_sessions') } : undefined;
	if (tomcat?.max && tomcat.busy !== undefined && tomcat.busy >= tomcat.max) findings.push({ level: 'error', area: 'Tomcat', msg: `요청 처리 스레드 ${tomcat.busy}/${tomcat.max} 모두 사용 중. 새 요청은 accept-count 대기열에서 기다리고, 그것도 차면 연결을 거부합니다.`, hint: pools.some((p) => (p.pending ?? 0) > 0) ? 'DB 풀 대기와 함께 보이면 스레드들이 커넥션을 기다리고 있는 것입니다. 원인은 DB 쪽입니다.' : '느린 외부 호출·락 대기로 스레드가 묶였는지 스레드 덤프(jstack)로 확인하세요.' });
	else if (tomcat?.max && tomcat.busy !== undefined && tomcat.busy / tomcat.max >= 0.8) findings.push({ level: 'warning', area: 'Tomcat', msg: `요청 처리 스레드 ${tomcat.busy}/${tomcat.max} 사용 중 (${pct(tomcat.busy, tomcat.max)}).` });
	if (find(cur, 'tomcat_threads_config_max_threads').length === 0 && find(cur, 'tomcat_sessions_active_max_sessions').length) findings.push({ level: 'info', area: 'Tomcat', msg: 'Tomcat 스레드 메트릭이 없습니다. server.tomcat.mbeanregistry.enabled=true 로 켜면 busy·max 가 보입니다.' });

	// 실행기 (@Async·스케줄러)
	const exNames = [...new Set(find(cur, 'executor_active_threads').map((s) => s.labels.name))];
	const executors = exNames.map((name) => ({
		name,
		active: one(cur, 'executor_active_threads', { name }),
		pool: one(cur, 'executor_pool_size_threads', { name }),
		max: one(cur, 'executor_pool_max_threads', { name }),
		queued: one(cur, 'executor_queued_tasks', { name }),
		remaining: one(cur, 'executor_queue_remaining_tasks', { name }),
		completed: one(d, 'executor_completed_tasks_total', { name })
	}));
	for (const e of executors) {
		if (e.remaining === 0 && (e.queued ?? 0) > 0) findings.push({ level: 'error', area: '실행기', msg: `${e.name}: 대기열이 가득 찼습니다 (queued ${e.queued}). 더 들어오는 작업은 거절(TaskRejectedException)됩니다.` });
		else if ((e.queued ?? 0) >= 100) findings.push({ level: 'warning', area: '실행기', msg: `${e.name}: 대기 작업 ${e.queued}개 (활성 ${e.active}/${e.max ?? '?'}).` });
	}

	// JVM 메모리
	const memPools: MemPool[] = find(cur, 'jvm_memory_used_bytes').map((s) => ({ area: s.labels.area, id: s.labels.id, used: s.value, committed: one(cur, 'jvm_memory_committed_bytes', s.labels), max: one(cur, 'jvm_memory_max_bytes', s.labels) }));
	const heapPools = memPools.filter((m) => m.area === 'heap');
	const heap = heapPools.length ? { used: sum(heapPools.map((m) => ({ value: m.used }) as Sample)), committed: sum(heapPools.map((m) => ({ value: m.committed ?? 0 }) as Sample)), max: sum(heapPools.map((m) => ({ value: m.max && m.max > 0 ? m.max : 0 }) as Sample)) } : undefined;
	const nh = memPools.filter((m) => m.area === 'nonheap');
	const nonHeap = nh.length ? { used: sum(nh.map((m) => ({ value: m.used }) as Sample)), committed: sum(nh.map((m) => ({ value: m.committed ?? 0 }) as Sample)) } : undefined;
	const old = heapPools.find((m) => /Old|Tenured/i.test(m.id));
	const gcLive = one(cur, 'jvm_gc_live_data_size_bytes') !== undefined ? { live: one(cur, 'jvm_gc_live_data_size_bytes')!, max: one(cur, 'jvm_gc_max_data_size_bytes') ?? 0 } : undefined;
	if (gcLive && gcLive.max > 0 && gcLive.live / gcLive.max >= 0.8) findings.push({ level: 'error', area: 'JVM 메모리', msg: `GC 뒤에도 Old 영역에 ${fmtBytes(gcLive.live)} / ${fmtBytes(gcLive.max)} (${pct(gcLive.live, gcLive.max)})가 남습니다. 살아 있는 데이터가 힙을 거의 채워 OutOfMemoryError 가 가깝습니다.`, hint: '힙 히스토그램(jcmd <pid> GC.class_histogram)으로 무엇이 차지하는지 보세요.' });
	else if (old?.max && old.max > 0 && old.used / old.max >= 0.9) findings.push({ level: 'warning', area: 'JVM 메모리', msg: `${old.id} 사용 ${pct(old.used, old.max)}. GC 직전일 수 있어 한 번만으로는 판단할 수 없습니다 (jvm_gc_live_data_size 를 보세요).` });
	const meta = memPools.find((m) => m.id === 'Metaspace');
	if (meta?.max && meta.max > 0 && meta.used / meta.max >= 0.9) findings.push({ level: 'error', area: 'JVM 메모리', msg: `Metaspace ${fmtBytes(meta.used)} / ${fmtBytes(meta.max)}: 클래스가 계속 만들어지고 있을 수 있습니다 (프록시·스크립트 엔진·핫 리로드).` });

	// GC
	const gc = find(d, 'jvm_gc_pause_seconds_count').map((s) => ({ name: s.labels.gc ?? '', action: s.labels.action ?? '', cause: s.labels.cause ?? '', count: s.value, sum: one(d, 'jvm_gc_pause_seconds_sum', s.labels) ?? 0, max: one(cur, 'jvm_gc_pause_seconds_max', s.labels) }));
	const fullGc = gc.filter((g) => /major|full/i.test(g.action) || /Allocation Failure|Ergonomics/.test(g.cause) && /Old|MarkSweep|Full/i.test(g.name));
	if (fullGc.some((g) => g.count > 0)) findings.push({ level: 'warning', area: 'GC', msg: `Full GC(${fullGc.filter((g) => g.count > 0).map((g) => `${g.name} · ${g.cause} ${g.count}회`).join(', ')}). 멈춤이 깁니다. GC 로그 분석으로 원인을 보세요.` });
	const gcTime = sum(gc.map((g) => ({ value: g.sum }) as Sample));
	const span = interval ?? up;
	if (span && gcTime / span >= 0.05) findings.push({ level: 'warning', area: 'GC', msg: `${interval ? '그 사이' : '가동 이후'} GC 로 멈춘 시간 ${fmtS(gcTime)} (전체 시간의 ${pct(gcTime, span)}).` });
	const gcMax = Math.max(0, ...gc.map((g) => g.max ?? 0));
	if (gcMax >= 0.5) findings.push({ level: 'warning', area: 'GC', msg: `최근 가장 긴 GC 멈춤 ${fmtS(gcMax)}.` });

	// 스레드
	const states: Record<string, number> = {};
	for (const s of find(cur, 'jvm_threads_states_threads')) states[s.labels.state] = s.value;
	const threads = find(cur, 'jvm_threads_live_threads').length ? { live: one(cur, 'jvm_threads_live_threads'), daemon: one(cur, 'jvm_threads_daemon_threads'), peak: one(cur, 'jvm_threads_peak_threads'), states } : undefined;
	if ((states.blocked ?? 0) >= 5) findings.push({ level: 'warning', area: '스레드', msg: `BLOCKED 스레드 ${states.blocked}개: synchronized 락을 기다리고 있습니다. 스레드 덤프에서 누가 락을 잡았는지 보세요.` });
	if (threads?.live && threads.live >= 1000) findings.push({ level: 'warning', area: '스레드', msg: `살아 있는 스레드 ${threads.live}개. 스레드 풀을 만들고 닫지 않는 곳이 있는지 보세요.` });

	// 로그
	const logs: Record<string, number> = {};
	for (const s of find(d, 'logback_events_total').concat(find(d, 'log4j2_events_total'))) logs[s.labels.level] = (logs[s.labels.level] ?? 0) + s.value;
	if ((logs.error ?? 0) > 0) findings.push({ level: 'info', area: '로그', msg: `${interval ? '그 사이' : '가동 이후'} ERROR 로그 ${logs.error}줄, WARN ${logs.warn ?? 0}줄. 애플리케이션 로그 분석에서 묶어 보세요.` });

	// 캐시
	const cacheNames = [...new Set(find(cur, 'cache_gets_total').map((s) => s.labels.cache ?? s.labels.name))];
	const caches = cacheNames.map((name) => {
		const gets = find(d, 'cache_gets_total').filter((s) => (s.labels.cache ?? s.labels.name) === name);
		return { name, hits: sum(gets.filter((s) => s.labels.result === 'hit')), misses: sum(gets.filter((s) => s.labels.result === 'miss')), size: find(cur, 'cache_size').find((s) => (s.labels.cache ?? s.labels.name) === name)?.value, evictions: find(d, 'cache_evictions_total').find((s) => (s.labels.cache ?? s.labels.name) === name)?.value };
	});
	for (const c of caches) if (c.hits + c.misses >= 50 && c.hits / (c.hits + c.misses) < 0.5) findings.push({ level: 'info', area: '캐시', msg: `캐시 ${c.name}: 적중률 ${pct(c.hits, c.hits + c.misses)} (${c.hits}/${c.hits + c.misses}). 키가 매번 달라지거나 만료가 짧습니다.` });

	if (cur.format === 'actuator-json' && cur.names) findings.push({ level: 'info', area: '안내', msg: `/actuator/metrics 목록 (${cur.names.length}개)입니다. 이름별로 /actuator/metrics/{이름} 을 열거나, /actuator/prometheus 를 켜면 한 번에 볼 수 있습니다.` });
	if (!findings.some((f) => f.level === 'error' || f.level === 'warning')) findings.push({ level: 'ok', area: '요약', msg: '바닥난 자원이나 눈에 띄는 오류가 없습니다.' });

	const order: Record<Level, number> = { error: 0, warning: 1, info: 2, ok: 3 };
	// 같은 수준이면 바닥난 자원(원인)을 먼저, 그 결과인 HTTP 오류는 뒤에
	const AREA = ['DB 풀', 'Tomcat', 'JVM 메모리', '실행기', '파일', 'GC', 'CPU', '스레드', 'HTTP'];
	const ai = (f: Finding) => (AREA.includes(f.area) ? AREA.indexOf(f.area) : AREA.length);
	findings.sort((a, b) => order[a.level] - order[b.level] || ai(a) - ai(b));
	return { format: cur.format, interval, app, http, httpClient, activeRequests, pools, tomcat, executors, heap, nonHeap, memPools, gc, gcLive, threads, logs, caches, findings, counts: { samples: cur.samples.length, families: cur.families.size } };
}

function hintFor(exceptions: string[]): string | undefined {
	const e = exceptions.join(' ');
	if (/CannotCreateTransaction|CannotGetJdbcConnection|SQLTransientConnection/.test(e)) return 'DB 커넥션을 얻지 못했습니다. 아래 DB 풀 항목을 보세요.';
	if (/NullPointerException/.test(e)) return '코드의 null 처리 문제입니다. 애플리케이션 로그에서 스택트레이스를 보세요.';
	if (/Timeout|SocketTimeout|ReadTimeout|ResourceAccess/.test(e)) return '외부 호출 시간 초과입니다. 아래 HTTP 클라이언트 표에서 어느 호스트인지 보세요.';
	if (/DataIntegrityViolation|DuplicateKey/.test(e)) return 'DB 제약 위반(중복 키 등)입니다.';
	if (/OptimisticLock|CannotAcquireLock|Deadlock/.test(e)) return '동시 수정·락 충돌입니다.';
}

/** 메트릭 목록 표: 이름 · 종류 · 설명 · 샘플 수 */
export function catalog(p: Parsed): { name: string; type: string; help: string; samples: number; first?: number }[] {
	return [...p.families.values()].filter((f) => f.samples.length).map((f) => ({ name: f.name, type: f.type, help: f.help, samples: f.samples.length, first: f.samples.length === 1 ? f.samples[0].value : undefined })).sort((a, b) => a.name.localeCompare(b.name));
}

export function looksLikeMetrics(text: string): boolean {
	const s = text.slice(0, 20000);
	return /^# (TYPE|HELP) \w+/m.test(s) && /^\w+(\{[^}]*\})? -?[\d.eE+-]+$/m.test(s);
}
