// 운영 중인 애플리케이션 로그 분석: 레벨·시간 분포, 같은 예외 묶기, traceId 로 요청 하나 따라가기.
// 형식: Spring Boot 기본(2.x·3.x·Sleuth), logback·log4j2 의 흔한 패턴, 구조화 JSON(ECS·Logstash·log4j2 JSON).
// 시작 로그(빈·설정 실패)는 springlog.ts, 스택 트레이스 한 개를 자세히 볼 때는 jvmtrace.ts 를 쓴다.
import { parseTime, stripPrefix } from './springlog.js';
import { parseTraces, signature, rootCause, traceHints, type Exc, type Hint } from './jvmtrace.js';

export type Level = 'FATAL' | 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE';
export const LEVELS: Level[] = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'];

export type Entry = {
	/** 순번 (0부터) */
	i: number;
	/** 원문 첫 줄 (1부터) */
	line: number;
	t?: number;
	level?: Level;
	thread?: string;
	logger?: string;
	msg: string;
	/** 다음 줄들 (스택 트레이스, 여러 줄 메시지). JSON 이면 stack_trace 필드 */
	body?: string;
	traceId?: string;
	spanId?: string;
};

export type Parsed = {
	entries: Entry[];
	format?: string;
	/** 시각에 날짜가 있음 (없으면 t 는 그날 0시부터 ms) */
	hasDate: boolean;
	/** 첫 로그 줄 앞에 있어 읽지 못한 줄 수 */
	unparsed: number;
	total: number;
};

// ── 줄 읽기 ──

const TS = '\\d{4}-\\d\\d-\\d\\d[T ]\\d\\d:\\d\\d:\\d\\d(?:[.,]\\d{1,9})?(?:Z|[+-]\\d\\d:?\\d\\d)?|\\d\\d:\\d\\d:\\d\\d[.,]\\d{3}';
const LV = 'TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL|SEVERE';
// Spring Boot: 시각 레벨 [Sleuth 괄호] PID --- [앱] [스레드] [상관 ID] 로거 : 메시지
const BOOT_RE = new RegExp(`^(${TS})\\s+(${LV})\\s+(?:\\[([^\\]]*)\\]\\s+)?(\\d+)\\s+---\\s+((?:\\[[^\\]]*\\]\\s*)+?)\\s*(\\S+)\\s+:\\s?(.*)$`);
// 그 밖의 패턴: [시각] 머리(레벨·[스레드]·로거·MDC) 구분자(- / -- / : / |) 메시지
const GENERIC_RE = new RegExp(`^\\[?(${TS})\\]?\\s+(.+?)(?:\\s+(?:-{1,2}|\\|)|\\s*:)\\s(.*)$`);
const LV_RE = new RegExp(`^(?:${LV})$`);
const TOKEN_RE = /\[[^\]]*\]|\S+/g;
const HEX_TRACE = /^[0-9a-f]{16,32}$/;

function normLevel(s: string | undefined): Level | undefined {
	if (!s) return;
	const u = s.trim().toUpperCase();
	if (u === 'WARNING') return 'WARN';
	if (u === 'SEVERE' || u === 'ERR') return 'ERROR';
	if (u === 'CRITICAL') return 'FATAL';
	if (u === 'FINE' || u === 'FINER') return 'DEBUG';
	if (u === 'FINEST') return 'TRACE';
	return (LEVELS as string[]).includes(u) ? (u as Level) : undefined;
}

/** 머리 글자(괄호·MDC)에서 traceId·spanId */
function traceIn(s: string): { traceId?: string; spanId?: string } {
	const t = /(?:trace[_-]?id|X-B3-TraceId)\s*[=:]\s*"?([0-9a-zA-Z-]{8,})/i.exec(s)?.[1];
	if (t) return { traceId: t, spanId: /(?:span[_-]?id|X-B3-SpanId)\s*[=:]\s*"?([0-9a-zA-Z-]{8,})/i.exec(s)?.[1] };
	return {};
}

/** [app,trace,span(,export)] (Sleuth) · [trace-span] · [trace,span] · [trace] (Boot 3 상관 ID) */
function traceBracket(b: string): { traceId?: string; spanId?: string } | undefined {
	const s = b.trim();
	const kv = traceIn(s);
	if (kv.traceId) return kv;
	let m = /^([0-9a-f]{16,32})(?:[-,]([0-9a-f]{16}))?$/.exec(s);
	if (m) return { traceId: m[1], spanId: m[2] };
	m = /^[^,]*,([0-9a-f]{16,32}),([0-9a-f]{16})?(?:,(?:true|false))?$/.exec(s);
	if (m) return { traceId: m[1], spanId: m[2] || undefined };
	if (!s || /^,*$/.test(s)) return {}; // 비어 있는 상관 ID 자리
}

type Head = Omit<Entry, 'i' | 'line' | 'body'> & { kind: string };

function readBoot(m: RegExpExecArray): Head {
	const h: Head = { kind: /T/.test(m[1]) ? 'boot3' : 'boot2', t: parseTime(m[1]), level: normLevel(m[2]), logger: m[6], msg: m[7] };
	if (m[3] !== undefined) {
		Object.assign(h, traceBracket(m[3]) ?? {});
		h.kind = 'sleuth';
	}
	const brackets = [...m[5].matchAll(/\[([^\]]*)\]/g)].map((x) => x[1]);
	// 끝 괄호가 상관 ID(16진수 또는 빈칸)면 그 앞이 스레드, 그 앞에 하나 더 있으면 앱 이름
	let ti = brackets.length - 1;
	if (brackets.length >= 2) {
		const tr = traceBracket(brackets[ti]);
		if (tr && (tr.traceId || /^\s*$/.test(brackets[ti]))) {
			Object.assign(h, tr);
			ti--;
		}
	}
	h.thread = brackets[ti]?.trim();
	return h;
}

function readGeneric(m: RegExpExecArray): Head | undefined {
	const tokens = m[2].match(TOKEN_RE) ?? [];
	const li = tokens.findIndex((t) => LV_RE.test(t));
	if (li < 0) return;
	const h: Head = { kind: 'pattern', t: parseTime(m[1]), level: normLevel(tokens[li]), msg: m[3] };
	for (const [k, tok] of tokens.entries()) {
		if (k === li) continue;
		if (tok.startsWith('[')) {
			const inner = tok.slice(1, -1);
			const tr = traceBracket(inner);
			if (tr?.traceId) Object.assign(h, tr);
			else if (tr === undefined && h.thread === undefined && !/[=]/.test(inner)) h.thread = inner.trim();
		} else if (/^\d+$/.test(tok) || tok === '---') continue;
		else {
			const tr = traceIn(tok);
			if (tr.traceId) Object.assign(h, tr);
			else h.logger = tok;
		}
	}
	return h;
}

// ── JSON ──

type J = Record<string, unknown>;
const get = (j: J, ...keys: string[]): unknown => {
	for (const k of keys) {
		let v: unknown = j[k];
		if (v === undefined && k.includes('.')) {
			v = j;
			for (const p of k.split('.')) v = v && typeof v === 'object' ? (v as J)[p] : undefined;
		}
		if (v !== undefined && v !== null && v !== '') return v;
	}
};
const str = (v: unknown) => (v === undefined ? undefined : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v));

function jsonTime(v: unknown, j: J): number | undefined {
	if (typeof v === 'number') return v > 1e14 ? v / 1000 : v > 1e11 ? v : v * 1000; // µs·ms·s
	if (typeof v === 'string') return /^\d+(\.\d+)?$/.test(v) ? jsonTime(Number(v), j) : parseTime(v);
	if (v && typeof v === 'object') {
		const o = v as J; // log4j2 "instant": {epochSecond, nanoOfSecond}
		if (typeof o.epochSecond === 'number') return o.epochSecond * 1000 + Math.floor(Number(o.nanoOfSecond ?? 0) / 1e6);
	}
	const ms = j.timeMillis;
	return typeof ms === 'number' ? ms : undefined;
}

/** log4j2 JsonLayout 의 thrown: {name, message, extendedStackTrace:[{class,method,file,line}], cause} */
function thrownText(t: J, prefix = ''): string {
	const frames = (t.extendedStackTrace ?? t.stackTrace) as J[] | string | undefined;
	let s = `${prefix}${t.name ?? t.class ?? 'Exception'}${t.message ? ': ' + t.message : ''}`;
	if (typeof frames === 'string') s += '\n' + frames;
	else if (Array.isArray(frames)) for (const f of frames) s += `\n\tat ${f.class}.${f.method}(${f.file ?? 'Unknown Source'}${f.line && Number(f.line) > 0 ? ':' + f.line : ''})`;
	if (t.cause && typeof t.cause === 'object') s += '\n' + thrownText(t.cause as J, 'Caused by: ');
	return s;
}

function readJson(line: string): (Head & { body?: string }) | undefined {
	if (!line.startsWith('{') || !line.endsWith('}')) return;
	let j: J;
	try {
		j = JSON.parse(line);
	} catch {
		return;
	}
	if (!j || typeof j !== 'object' || Array.isArray(j)) return;
	const msg = str(get(j, 'message', 'msg', '@message', 'log'));
	if (msg === undefined) return;
	const kind = j.ecs !== undefined || get(j, 'ecs.version') !== undefined || j['log.level'] !== undefined ? 'ecs' : j['@version'] !== undefined || j.level_value !== undefined ? 'logstash' : j.loggerName !== undefined || j.thrown !== undefined || j.instant !== undefined ? 'log4j2' : 'json';
	let body = str(get(j, 'error.stack_trace', 'stack_trace', 'stackTrace', 'exception.stacktrace', 'exception.stack_trace'));
	const thrown = get(j, 'thrown', 'exception');
	if (!body && thrown && typeof thrown === 'object') body = thrownText(thrown as J);
	else if (!body && typeof thrown === 'string') body = thrown;
	if (!body) {
		const et = str(get(j, 'error.type', 'exception.type', 'exception.class'));
		if (et) body = `${et}${get(j, 'error.message', 'exception.message') ? ': ' + str(get(j, 'error.message', 'exception.message')) : ''}`;
	}
	return {
		kind,
		t: jsonTime(get(j, '@timestamp', 'timestamp', 'time', 'ts', 'date', 'instant', 'timeMillis'), j),
		level: normLevel(str(get(j, 'level', 'log.level', 'severity', 'levelname', 'loglevel'))),
		logger: str(get(j, 'logger_name', 'log.logger', 'logger', 'loggerName', 'logger.name')),
		thread: str(get(j, 'thread_name', 'process.thread.name', 'thread', 'threadName', 'thread.name')),
		traceId: str(get(j, 'traceId', 'trace_id', 'trace.id', 'traceid', 'mdc.traceId', 'contextMap.traceId', 'dd.trace_id', 'X-B3-TraceId', 'logging.googleapis.com/trace')),
		spanId: str(get(j, 'spanId', 'span_id', 'span.id', 'spanid', 'mdc.spanId', 'contextMap.spanId', 'dd.span_id', 'X-B3-SpanId')),
		msg,
		body
	};
}

const FORMAT_LABEL: Record<string, string> = {
	boot3: 'Spring Boot 3.x+ 기본 형식',
	boot2: 'Spring Boot 2.x 기본 형식',
	sleuth: 'Spring Boot 2.x + Sleuth',
	pattern: 'logback · log4j2 패턴',
	ecs: '구조화 로그 JSON (ECS)',
	logstash: '구조화 로그 JSON (Logstash)',
	log4j2: '구조화 로그 JSON (log4j2)',
	json: '구조화 로그 JSON'
};

export function parse(text: string): Parsed {
	let raw = stripPrefix(text.replace(/\r\n?/g, '\n').replace(/\x1b\[[0-9;]*m/g, '').split('\n'));
	// kubectl logs --timestamps 뒤에 앱 자체 시각(날짜 없는 것 포함)이나 JSON 이 오면 앞의 것을 뗀다
	const kube = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z (?=\[?\d{4}-|\[?\d\d:\d\d:\d\d|\{)/;
	const nonEmpty = raw.filter((l) => l.trim());
	if (nonEmpty.length && nonEmpty.filter((l) => kube.test(l)).length / nonEmpty.length > 0.5) raw = raw.map((l) => l.replace(kube, ''));
	while (raw.length && !raw.at(-1)!.trim()) raw.pop();
	const entries: Entry[] = [];
	const kinds = new Map<string, number>();
	const extra: string[][] = []; // entries[k] 뒤에 붙는 줄
	let unparsed = 0;
	let hasDate = false;
	for (let n = 0; n < raw.length; n++) {
		const l = raw[n];
		let h: (Head & { body?: string }) | undefined;
		let m: RegExpExecArray | null;
		if ((m = BOOT_RE.exec(l))) h = readBoot(m);
		else if (l.startsWith('{')) h = readJson(l.trim());
		if (!h && (m = GENERIC_RE.exec(l))) h = readGeneric(m);
		if (h) {
			const { kind, body, ...rest } = h;
			kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
			if (!hasDate && /^\[?\d{4}-|^\{/.test(l) && rest.t !== undefined && rest.t > 86400000) hasDate = true;
			entries.push({ i: entries.length, line: n + 1, ...rest });
			extra.push(body ? [body] : []);
		} else if (entries.length) extra[entries.length - 1].push(l);
		else if (l.trim()) unparsed++;
	}
	for (const e of entries) {
		const b = extra[e.i].join('\n').replace(/^\s*\n/, '').trimEnd();
		if (b) e.body = b;
	}
	const top = [...kinds.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
	return { entries, format: top ? FORMAT_LABEL[top] : undefined, hasDate, unparsed, total: raw.length };
}

// ── 묶기 ──

/** 숫자·ID·UUID·따옴표 값을 지워 같은 종류의 메시지를 한데 묶는 열쇠 */
export function template(s: string): string {
	return s
		.split('\n', 1)[0]
		.slice(0, 400)
		.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
		.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')
		.replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<ip>')
		.replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{12,}\b/gi, '<hex>')
		.replace(/'[^'\n]{1,120}'|"[^"\n]{1,120}"/g, (q) => `${q[0]}…${q[0]}`)
		.replace(/\d+(?:[.,]\d+)*/g, '#')
		.trim();
}

export type ExcGroup = {
	key: string;
	exc: Exc;
	root: Exc;
	count: number;
	first?: number;
	last?: number;
	entries: number[];
	level?: Level;
	loggers: string[];
	/** 함께 찍힌 로그 메시지 (묶음 열쇠로, 처음 3개) */
	messages: string[];
	traces: number;
	hints: Hint[];
};

export type MsgGroup = { key: string; level?: Level; logger?: string; template: string; sample: string; count: number; first?: number; last?: number; entries: number[] };

export type TraceSum = { id: string; count: number; errors: number; warns: number; first?: number; last?: number; entries: number[]; title: string; threads: string[] };

export type Bucket = { t: number; total: number; error: number; warn: number };

export type Analysis = {
	counts: Record<Level | 'NONE', number>;
	from?: number;
	to?: number;
	bucketSec: number;
	/** t: from 부터 초 */
	buckets: Bucket[];
	exceptions: ExcGroup[];
	messages: MsgGroup[];
	traces: TraceSum[];
	loggers: { name: string; count: number; error: number; warn: number }[];
	/** 예외가 붙은 줄 수 */
	withStack: number;
};

const BUCKETS = [1, 5, 10, 30, 60, 300, 600, 1800, 3600, 3 * 3600, 6 * 3600, 86400];
const isErr = (l?: Level) => l === 'ERROR' || l === 'FATAL';

/** 엔트리에서 예외(최상위) 하나. 본문에 없으면 메시지에서 */
export function excOf(e: Entry): Exc | undefined {
	if (e.body) {
		const t = parseTraces(e.body)[0];
		if (t) return t;
	}
	// 한 줄짜리 "... java.net.SocketTimeoutException: Read timed out" 은 예외로 치지 않는다 (프레임이 없으면 묶을 수 없음)
}

export function analyze(p: Parsed): Analysis {
	const counts = { FATAL: 0, ERROR: 0, WARN: 0, INFO: 0, DEBUG: 0, TRACE: 0, NONE: 0 } as Record<Level | 'NONE', number>;
	let from: number | undefined;
	let to: number | undefined;
	const exMap = new Map<string, ExcGroup & { traceSet: Set<string> }>();
	const msgMap = new Map<string, MsgGroup>();
	const trMap = new Map<string, TraceSum>();
	const lgMap = new Map<string, { name: string; count: number; error: number; warn: number }>();
	let withStack = 0;
	for (const e of p.entries) {
		counts[e.level ?? 'NONE']++;
		if (e.t !== undefined) {
			if (from === undefined || e.t < from) from = e.t;
			if (to === undefined || e.t > to) to = e.t;
		}
		const tpl = template(e.msg);
		const mk = `${e.level}|${e.logger}|${tpl}`;
		const mg = msgMap.get(mk);
		if (mg) {
			mg.count++;
			mg.entries.push(e.i);
			if (e.t !== undefined) mg.last = e.t;
		} else msgMap.set(mk, { key: mk, level: e.level, logger: e.logger, template: tpl, sample: e.msg.split('\n', 1)[0], count: 1, first: e.t, last: e.t, entries: [e.i] });

		if (e.logger) {
			const lg = lgMap.get(e.logger) ?? lgMap.set(e.logger, { name: e.logger, count: 0, error: 0, warn: 0 }).get(e.logger)!;
			lg.count++;
			if (isErr(e.level)) lg.error++;
			else if (e.level === 'WARN') lg.warn++;
		}

		const ex = excOf(e);
		if (ex) {
			withStack++;
			const key = signature(ex);
			let g = exMap.get(key);
			if (!g) {
				g = { key, exc: ex, root: rootCause(ex), count: 0, first: e.t, last: e.t, entries: [], level: e.level, loggers: [], messages: [], traces: 0, hints: traceHints(ex), traceSet: new Set() };
				exMap.set(key, g);
			}
			g.count++;
			g.entries.push(e.i);
			if (e.t !== undefined) {
				if (g.first === undefined || e.t < g.first) g.first = e.t;
				if (g.last === undefined || e.t > g.last) g.last = e.t;
			}
			if (e.logger && !g.loggers.includes(e.logger)) g.loggers.push(e.logger);
			if (g.messages.length < 3 && !g.messages.includes(tpl)) g.messages.push(tpl);
			if (e.traceId) g.traceSet.add(e.traceId);
			if (isErr(e.level) && !isErr(g.level)) g.level = e.level;
		}

		if (e.traceId && !/^0+$/.test(e.traceId)) {
			let tr = trMap.get(e.traceId);
			if (!tr) trMap.set(e.traceId, (tr = { id: e.traceId, count: 0, errors: 0, warns: 0, first: e.t, last: e.t, entries: [], title: e.msg.split('\n', 1)[0].slice(0, 160), threads: [] }));
			tr.count++;
			tr.entries.push(e.i);
			if (isErr(e.level)) tr.errors++;
			else if (e.level === 'WARN') tr.warns++;
			if (e.t !== undefined) {
				if (tr.first === undefined || e.t < tr.first) tr.first = e.t;
				if (tr.last === undefined || e.t > tr.last) tr.last = e.t;
			}
			if (e.thread && !tr.threads.includes(e.thread)) tr.threads.push(e.thread);
		}
	}

	// 시간 분포: 칸이 120개를 넘지 않게
	const span = from !== undefined && to !== undefined ? (to - from) / 1000 : 0;
	const bucketSec = BUCKETS.find((b) => span / b <= 120) ?? 86400;
	const buckets: Bucket[] = [];
	if (from !== undefined && span > 0) {
		const nb = Math.floor(span / bucketSec) + 1;
		for (let k = 0; k < nb; k++) buckets.push({ t: k * bucketSec, total: 0, error: 0, warn: 0 });
		for (const e of p.entries) {
			if (e.t === undefined) continue;
			const b = buckets[Math.floor((e.t - from) / 1000 / bucketSec)];
			b.total++;
			if (isErr(e.level)) b.error++;
			else if (e.level === 'WARN') b.warn++;
		}
	}

	const exceptions = [...exMap.values()].map(({ traceSet, ...g }) => ({ ...g, traces: traceSet.size })).sort((a, b) => Number(isErr(b.level)) - Number(isErr(a.level)) || b.count - a.count);
	const messages = [...msgMap.values()].sort((a, b) => b.count - a.count);
	const traces = [...trMap.values()].sort((a, b) => b.errors - a.errors || b.warns - a.warns || (a.first ?? 0) - (b.first ?? 0));
	const loggers = [...lgMap.values()].sort((a, b) => b.error - a.error || b.warn - a.warn || b.count - a.count);
	return { counts, from, to, bucketSec, buckets, exceptions, messages, traces, loggers, withStack };
}

// ── 거르기 ──

export type Filter = { levels?: Level[]; q?: string; traceId?: string; thread?: string; logger?: string; ids?: number[] };

export function filterEntries(entries: Entry[], f: Filter): Entry[] {
	const q = f.q?.trim().toLowerCase();
	const lv = f.levels && f.levels.length < LEVELS.length ? new Set(f.levels) : undefined;
	const ids = f.ids ? new Set(f.ids) : undefined;
	return entries.filter(
		(e) =>
			(!ids || ids.has(e.i)) &&
			(!lv || (e.level ? lv.has(e.level) : true)) &&
			(!f.traceId || e.traceId === f.traceId) &&
			(!f.thread || e.thread === f.thread) &&
			(!f.logger || e.logger === f.logger) &&
			(!q || e.msg.toLowerCase().includes(q) || !!e.body?.toLowerCase().includes(q) || !!e.logger?.toLowerCase().includes(q) || !!e.traceId?.includes(q))
	);
}

/** 붙여 넣은 글이 운영 로그처럼 보이는지 (홈 화면 인식용): 로그 줄이 5줄 이상이고 대부분 */
export function looksLikeAppLog(text: string): boolean {
	const lines = text.split('\n', 200).filter((l) => l.trim());
	if (lines.length < 3) return false;
	const p = parse(lines.join('\n'));
	const heads = p.entries.length;
	return heads >= 3 && heads + p.entries.reduce((n, e) => n + (e.body ? e.body.split('\n').length : 0), 0) >= lines.length * 0.8;
}
