/**
 * Java 스택트레이스·스레드 덤프 읽기.
 *
 * - 스택트레이스: printStackTrace 형식(Caused by / Suppressed / ... n more), 로그에 섞인 여러 개, 여러 줄 메시지
 * - 스레드 덤프: jstack(-l)·jcmd Thread.print·kill -3, jcmd Thread.dump_to_file(가상 스레드, 텍스트·JSON),
 *   Spring Boot actuator /threaddump 의 텍스트와 JSON
 *
 * 형식은 JDK 8·11·17·21·25 의 실제 출력(tests/fixtures/jvm)과 actuator 3.2 출력으로 맞췄다.
 */

// ── 프레임 ──

import { maxOf } from './utils';
export type FrameKind = 'app' | 'lib' | 'jdk' | 'proxy';
export type LockLine = { kind: 'locked' | 'waitingToLock' | 'waitingOn' | 'parking' | 'eliminated'; addr: string; cls: string; owner?: string };
export type Frame = {
	raw: string;
	cls: string;
	method: string;
	/** 파일:줄, Native Method, Unknown Source */
	src: string;
	line?: number;
	module?: string;
	/** 이 프레임 아래에 찍힌 락 줄 (스레드 덤프) */
	locks: LockLine[];
};

const FRAME_RE = /^\s*at\s+(?:([\w.$-]+)\/\/)?(?:([\w.]+(?:@[^/\s]*)?)\/(?!0x))?([^\s(]+)\.([^.\s(]+)\(([^)]*)\)(.*)$/;

export function parseFrame(line: string): Frame | null {
	const m = FRAME_RE.exec(line);
	if (!m) return null;
	let src = m[5];
	let module = m[2];
	// jstack 은 모듈을 괄호 안에 쓴다: (java.base@21.0.10/Thread.java:509)
	const inner = /^([\w.]+(?:@[^/]*)?)\/(.*)$/.exec(src);
	if (inner && !/\.(java|kt|scala|groovy)/.test(inner[1])) {
		module ??= inner[1];
		src = inner[2];
	}
	const ln = /:(\d+)$/.exec(src);
	return { raw: line.trim(), cls: m[3], method: m[4], src, line: ln ? Number(ln[1]) : undefined, module, locks: [] };
}

export const frameText = (f: Frame) => `${f.cls}.${f.method}(${f.src})`;
export const shortClass = (cls: string) => cls.slice(cls.lastIndexOf('.') + 1);

/** 이름으로 알려진 라이브러리. 접힌 줄을 "Spring 12 · Tomcat 8" 처럼 요약할 때 쓴다 */
const VENDORS: [RegExp, string][] = [
	[/^org\.springframework\./, 'Spring'],
	[/^org\.apache\.(catalina|coyote|tomcat)\./, 'Tomcat'],
	[/^org\.hibernate\./, 'Hibernate'],
	[/^com\.zaxxer\.hikari\./, 'HikariCP'],
	[/^(com\.fasterxml\.jackson|tools\.jackson)\./, 'Jackson'],
	[/^io\.netty\./, 'Netty'],
	[/^reactor\./, 'Reactor'],
	[/^(jakarta|javax)\.servlet\./, 'Servlet'],
	[/^(org\.apache\.ibatis|org\.mybatis)\./, 'MyBatis'],
	[/^ch\.qos\.logback\./, 'Logback'],
	[/^org\.apache\.logging\.log4j\./, 'Log4j'],
	[/^org\.slf4j\./, 'SLF4J'],
	[/^org\.junit\./, 'JUnit'],
	[/^org\.mockito\./, 'Mockito'],
	[/^(worker\.)?org\.gradle\./, 'Gradle'],
	[/^org\.apache\.maven\./, 'Maven'],
	[/^kotlinx?\./, 'Kotlin'],
	[/^scala\./, 'Scala'],
	[/^org\.eclipse\.jetty\./, 'Jetty'],
	[/^io\.undertow\./, 'Undertow'],
	[/^com\.mysql\./, 'MySQL'],
	[/^org\.mariadb\./, 'MariaDB'],
	[/^org\.postgresql\./, 'PostgreSQL'],
	[/^oracle\.jdbc\./, 'Oracle JDBC'],
	[/^com\.microsoft\.sqlserver\./, 'SQL Server'],
	[/^(io\.lettuce|redis\.clients)\./, 'Redis'],
	[/^feign\./, 'Feign'],
	[/^okhttp3\./, 'OkHttp'],
	[/^org\.apache\.(hc|http)\./, 'HttpClient'],
	[/^org\.aspectj\./, 'AspectJ'],
	[/^net\.bytebuddy\./, 'ByteBuddy'],
	[/^io\.micrometer\./, 'Micrometer'],
	[/^org\.thymeleaf\./, 'Thymeleaf'],
	[/^com\.querydsl\./, 'Querydsl'],
	[/^io\.grpc\./, 'gRPC'],
	[/^(software\.amazon|com\.amazonaws)\./, 'AWS SDK'],
	[/^org\.apache\.kafka\./, 'Kafka'],
	[/^(org\.elasticsearch|co\.elastic)\./, 'Elasticsearch'],
	[/^io\.github\.resilience4j\./, 'Resilience4j'],
	[/^org\.jboss\./, 'JBoss'],
	[/^org\.flywaydb\./, 'Flyway'],
	[/^liquibase\./, 'Liquibase'],
	[/^com\.google\./, 'Google'],
	[/^org\.apache\./, 'Apache'],
	[/^io\.opentelemetry\./, 'OpenTelemetry'],
	[/^brave\./, 'Brave'],
	[/^org\.junit\./, 'JUnit']
];
const JDK_RE = /^(java|javax|jdk|sun|com\.sun|jakarta\.(annotation|inject))\./;
const PROXY_RE = /\$\$(SpringCGLIB|EnhancerBySpringCGLIB|FastClassBySpringCGLIB|Lambda)|^jdk\.proxy\d*\.|^com\.sun\.proxy\.|\$Proxy\d+|GeneratedMethodAccessor|GeneratedConstructorAccessor|DirectMethodHandleAccessor|\$\$Hibernate|\$HibernateProxy\$|\$ByteBuddy\$/;

export function vendorOf(f: Frame): string {
	if (PROXY_RE.test(f.cls) || f.src === '<generated>') return '프록시';
	if (JDK_RE.test(f.cls)) return 'JDK';
	for (const [re, name] of VENDORS) if (re.test(f.cls)) return name;
	return '';
}

export function frameKind(f: Frame, appPrefixes: string[]): FrameKind {
	if (PROXY_RE.test(f.cls) || f.src === '<generated>') return 'proxy';
	if (appPrefixes.length) {
		if (appPrefixes.some((p) => f.cls.startsWith(p.endsWith('.') ? p : p + '.') || f.cls === p)) return 'app';
		return JDK_RE.test(f.cls) ? 'jdk' : 'lib';
	}
	if (JDK_RE.test(f.cls)) return 'jdk';
	return vendorOf(f) ? 'lib' : 'app';
}

/** 알려진 라이브러리·JDK 가 아닌 프레임에서 가장 흔한 패키지 앞 두 마디 */
export function guessAppPackages(frames: Frame[]): string[] {
	const count = new Map<string, number>();
	for (const f of frames) {
		if (frameKind(f, []) !== 'app') continue;
		const parts = f.cls.split('.');
		if (parts.length < 3) continue;
		const p = parts.slice(0, 2).join('.');
		count.set(p, (count.get(p) ?? 0) + 1);
	}
	const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
	return best ? [best[0]] : [];
}

/** 화면에 보일 줄 묶음: 프레임 하나, 접힌 묶음, 반복(재귀) */
export type Row = { t: 'frame'; f: Frame; kind: FrameKind; i: number } | { t: 'fold'; frames: Frame[]; summary: string; start: number } | { t: 'repeat'; frames: Frame[]; times: number; start: number };

/**
 * 프레임 목록을 보여 줄 줄로 묶는다.
 * - 같은 1~4줄이 3번 넘게 되풀이되면 한 묶음(재귀)으로
 * - fold 이면 내 코드가 아닌 연속 프레임을 접되, 맨 위 프레임(던진 곳)과 락 줄이 있는 프레임은 남긴다
 */
export function rows(frames: Frame[], appPrefixes: string[], fold: boolean): Row[] {
	const out: Row[] = [];
	let pending: { f: Frame; i: number }[] = [];
	const flush = () => {
		if (!pending.length) return;
		if (pending.length <= 2) for (const p of pending) out.push({ t: 'frame', f: p.f, kind: frameKind(p.f, appPrefixes), i: p.i });
		else out.push({ t: 'fold', frames: pending.map((p) => p.f), summary: summarizeVendors(pending.map((p) => p.f)), start: pending[0].i });
		pending = [];
	};
	let i = 0;
	while (i < frames.length) {
		const rep = repeatAt(frames, i);
		if (rep) {
			flush();
			out.push({ t: 'repeat', frames: frames.slice(i, i + rep.len), times: rep.times, start: i });
			i += rep.len * rep.times;
			continue;
		}
		const f = frames[i];
		const kind = frameKind(f, appPrefixes);
		if (fold && kind !== 'app' && i > 0 && !f.locks.length) pending.push({ f, i });
		else {
			flush();
			out.push({ t: 'frame', f, kind, i });
		}
		i++;
	}
	flush();
	return out;
}

function repeatAt(frames: Frame[], i: number): { len: number; times: number } | null {
	for (let len = 1; len <= 4; len++) {
		let times = 1;
		while (i + (times + 1) * len <= frames.length && sameSeq(frames, i, i + times * len, len)) times++;
		if (times >= 4) return { len, times };
	}
	return null;
}
const sameSeq = (f: Frame[], a: number, b: number, len: number) => {
	for (let k = 0; k < len; k++) if (frameText(f[a + k]) !== frameText(f[b + k])) return false;
	return true;
};

export function summarizeVendors(frames: Frame[]): string {
	const c = new Map<string, number>();
	for (const f of frames) {
		const v = vendorOf(f) || '기타';
		c.set(v, (c.get(v) ?? 0) + 1);
	}
	return [...c.entries()]
		.sort((a, b) => b[1] - a[1])
		.map(([v, n]) => `${v} ${n}`)
		.join(' · ');
}

// ── 스택트레이스 ──

export type Exc = {
	type: string;
	message: string;
	frames: Frame[];
	/** "... n more": 감싼 예외와 겹쳐 생략된 프레임 수 */
	more: number;
	cause?: Exc;
	suppressed: Exc[];
	/** Exception in thread "x" */
	thread?: string;
	/** 원문 첫 줄 번호 (0부터) */
	lineNo: number;
	parent?: Exc;
	relation?: 'cause' | 'suppressed';
	/** 바로 앞의 로그 줄 (시각·스레드·로거, Spring 의 "threw exception [...] with root cause") */
	logLine?: string;
};

const CAPTION_RE = /^(\s*)(?:(Caused by|Suppressed|Wrapped by): )?(?:Exception in thread "(.*?)" )?((?:[a-zA-Z_$][\w$]*\.)+[A-Z][\w$]*|[A-Z][\w$]*(?:Exception|Error|Throwable))(?:: ?(.*))?$/;
const MORE_RE = /^\s*\.\.\. (\d+) (?:more|common frames omitted)\s*$/;

/** 탭 1개 또는 공백 4개(로그 뷰어가 바꾼 경우)를 한 단계로 본다 */
function depthOf(ws: string): number {
	let d = 0;
	let spaces = 0;
	for (const ch of ws) {
		if (ch === '\t') d++;
		else spaces++;
	}
	return d + Math.floor(spaces / 4);
}

const looksThrowable = (type: string) => /(Exception|Error|Throwable|Fault|Failure)$/.test(type) || /\.(\w+\$)?\w*(Exception|Error)\w*$/.test(type);

/** 텍스트(로그 포함)에서 예외들을 찾는다. 최상위 예외 목록을 돌려준다 */
export function parseTraces(text: string): Exc[] {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const roots: Exc[] = [];
	const chain: Exc[] = []; // chain[d] = 깊이 d 에서 마지막 예외
	let cur: Exc | null = null;
	let msgOpen = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const fr = parseFrame(line);
		if (fr) {
			if (cur) cur.frames.push(fr);
			msgOpen = false;
			continue;
		}
		const more = MORE_RE.exec(line);
		if (more) {
			if (cur) cur.more = Number(more[1]);
			msgOpen = false;
			continue;
		}
		const m = CAPTION_RE.exec(line);
		if (!m) {
			// 첫 프레임 전의 줄은 여러 줄 메시지의 이어지는 줄 (뒤에 프레임이 오는 예외만)
			if (cur && msgOpen) cur.message += '\n' + line;
			continue;
		}
		const [, ws, rel, thread, type, msg] = m;
		const framesFollow = followedByFrames(lines, i);
		// 프레임이나 이어지는 caption 이 뒤따르지 않고, 이름도 예외답지 않으면 예외가 아니다
		if (!rel && !framesFollow && !(looksThrowable(type) && !ws)) {
			if (cur && msgOpen) cur.message += '\n' + line;
			continue;
		}
		const d = depthOf(ws);
		const e: Exc = { type, message: msg ?? '', frames: [], more: 0, suppressed: [], thread, lineNo: i };
		if (rel === 'Caused by' || rel === 'Wrapped by') {
			const parent = chain[d] ?? chain[chain.length - 1];
			if (parent) {
				// 끝까지 내려가 아직 원인이 없는 예외에 붙인다
				let p = parent;
				while (p.cause) p = p.cause;
				p.cause = e;
				e.parent = p;
				e.relation = 'cause';
				chain[d] = e;
				chain.length = d + 1;
			} else roots.push(e);
		} else if (rel === 'Suppressed') {
			const parent = chain[d - 1] ?? chain[chain.length - 1];
			if (parent) {
				parent.suppressed.push(e);
				e.parent = parent;
				e.relation = 'suppressed';
				chain[d] = e;
				chain.length = d + 1;
			} else roots.push(e);
		} else {
			for (let k = i - 1; k >= Math.max(0, i - 2); k--) {
				const prev = lines[k].trim();
				if (!prev) continue;
				if (!parseFrame(prev) && !MORE_RE.test(prev) && /\b(ERROR|WARN|SEVERE|FATAL|Exception|Error)\b/.test(prev)) e.logLine = prev;
				break;
			}
			roots.push(e);
			chain.length = 0;
			chain[d] = e;
		}
		cur = e;
		msgOpen = framesFollow;
	}
	return roots;
}

function followedByFrames(lines: string[], i: number): boolean {
	for (let k = i + 1; k < Math.min(lines.length, i + 40); k++) {
		const l = lines[k];
		if (parseFrame(l) || MORE_RE.test(l)) return true;
		const c = CAPTION_RE.exec(l);
		if (c && c[2]) return true;
	}
	return false;
}

/** 감싼 예외와 겹쳐 생략된 프레임(... n more)까지 채운 전체 프레임 */
export function fullFrames(e: Exc): Frame[] {
	if (!e.more || !e.parent) return e.frames;
	const pf = fullFrames(e.parent);
	return [...e.frames, ...pf.slice(Math.max(0, pf.length - e.more))];
}

/** 원인 사슬: [최상위, 원인, 원인의 원인 …] */
export function causeChain(e: Exc): Exc[] {
	const out: Exc[] = [];
	for (let c: Exc | undefined = e; c && out.length < 100; c = c.cause) out.push(c);
	return out;
}
export const rootCause = (e: Exc) => causeChain(e).at(-1)!;

/** 같은 예외(종류·사슬·프레임)를 한 묶음으로 */
export function signature(e: Exc): string {
	return causeChain(e)
		.map((c) => c.type + '|' + c.frames.slice(0, 8).map(frameText).join(','))
		.join('>');
}

export type TraceGroup = { exc: Exc; count: number; signature: string };
export function groupTraces(list: Exc[]): TraceGroup[] {
	const map = new Map<string, TraceGroup>();
	for (const e of list) {
		const s = signature(e);
		const g = map.get(s);
		if (g) g.count++;
		else map.set(s, { exc: e, count: 1, signature: s });
	}
	return [...map.values()];
}

/** 근본 원인부터 거꾸로, 내 코드가 아닌 줄을 접은 정리본 */
export function cleanTrace(e: Exc, appPrefixes: string[], rootFirst: boolean): string {
	const chain = causeChain(e);
	const order = rootFirst ? [...chain].reverse() : chain;
	const out: string[] = [];
	order.forEach((c, idx) => {
		const label = idx === 0 ? (rootFirst && chain.length > 1 ? '[근본 원인] ' : '') : rootFirst ? '[감싼 예외] ' : 'Caused by: ';
		out.push(`${label}${c.type}${c.message ? ': ' + c.message : ''}`);
		// 근본 원인만 생략된 프레임(... n more)까지 채운다. 감싼 예외의 나머지 줄은 근본 원인과 같다
		const frames = rootFirst && idx === 0 ? fullFrames(c) : c.frames;
		for (const r of rows(frames, appPrefixes, true)) {
			if (r.t === 'frame') out.push(`\tat ${frameText(r.f)}`);
			else if (r.t === 'fold') out.push(`\t… ${r.frames.length}줄 (${r.summary})`);
			else out.push(`\t… ${r.frames.map(frameText).join(' → ')} ×${r.times}`);
		}
		if (!rootFirst && c.more) out.push(`\t... ${c.more} more`);
		for (const s of c.suppressed) out.push(`\tSuppressed: ${s.type}${s.message ? ': ' + s.message : ''}`);
	});
	return out.join('\n');
}

// ── 스레드 덤프 ──

export type ThreadState = 'RUNNABLE' | 'BLOCKED' | 'WAITING' | 'TIMED_WAITING' | 'NEW' | 'TERMINATED';
export type Activity = 'running' | 'io' | 'lock' | 'wait' | 'idle' | 'sleep' | 'vm';

export type JThread = {
	name: string;
	id?: number;
	daemon: boolean;
	/** jstack 의 os 스레드 번호 (nid). top -H 와 맞춰 볼 때 */
	nid?: string;
	cpuMs?: number;
	elapsedS?: number;
	state: ThreadState | null;
	stateDetail?: string;
	frames: Frame[];
	ownable: { addr: string; cls: string }[];
	header: string;
	activity: Activity;
	/** 가상 스레드 (jcmd Thread.dump_to_file) */
	virtual?: boolean;
};

export type JvmDeadlock = { text: string; threads: string[] };
export type Dump = {
	time?: string;
	jvm?: string;
	threads: JThread[];
	jvmDeadlocks: JvmDeadlock[];
	/** jstack -l 처럼 Locked ownable synchronizers 가 있는지 (ReentrantLock 소유자를 알 수 있는지) */
	hasOwnable: boolean;
	format: 'jstack' | 'actuator-text' | 'actuator-json' | 'jcmd-text' | 'jcmd-json';
};

const THREAD_HEAD_RE = /^"(.*)"(.*)$/;
const STATE_RE = /^\s*java\.lang\.Thread\.State: (\w+)(?: \((.*)\))?/;
const LOCK_RE = /^\s*- (locked|waiting to lock|waiting on|parking to wait for|eliminated|waiting to re-lock in wait\(\))\s+<(?:0x)?([0-9a-fA-F]+)>(?: \(a ([^)]+)\))?(?: owned by "(.*)" t@\d+)?/;
const OWNABLE_RE = /^\s*- <(?:0x)?([0-9a-fA-F]+)> \(a ([^)]+)\)/;

export function looksLikeThreadDump(text: string): boolean {
	return /java\.lang\.Thread\.State:|^"[^"]+" #\d+|^"[^"]+" - Thread t@\d+|"threadName"\s*:|"threadContainers"\s*:/m.test(text) || JCMD_TEXT_RE.test(text);
}

/** jcmd Thread.dump_to_file -format=text: pid, 시각, 버전 다음에 #id "이름" [virtual] [상태 시각] */
const JCMD_TEXT_RE = /^\s*\d+\n\d{4}-\d\d-\d\dT[\d:.]+Z\n[^\n]+\n\n#\d+ "/;

/** 여러 덤프가 이어 붙어 있으면 (kill -3 여러 번) 각각 나눠 읽는다 */
export function parseDumps(text: string): Dump[] {
	const t = text.trim();
	if (t.startsWith('{') || t.startsWith('[')) return [/"threadContainers"\s*:/.test(t) ? parseJcmdJson(t) : parseActuatorJson(t)];
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	if (JCMD_TEXT_RE.test(lines.join('\n').trimStart())) return [parseJcmdText(lines.join('\n').trimStart())];
	// "Full thread dump" 마다 나눈다. 바로 앞의 시각 줄(kill -3·jstack)은 그 덤프에 붙인다
	const starts: number[] = [];
	lines.forEach((l, i) => {
		if (l.startsWith('Full thread dump ')) starts.push(i > 0 && /^\d{4}-\d\d-\d\d[ T][\d:]+\S*$/.test(lines[i - 1]) ? i - 1 : i);
	});
	const parts = starts.length ? starts.map((s, k) => lines.slice(k ? s : 0, starts[k + 1]).join('\n')) : [text];
	const dumps = parts.map(parseDumpText).filter((d) => d.threads.length);
	return dumps.length ? dumps : [parseDumpText(text)];
}

function lockKind(s: string): LockLine['kind'] {
	if (s === 'locked') return 'locked';
	if (s === 'waiting to lock' || s.startsWith('waiting to re-lock')) return 'waitingToLock';
	if (s === 'waiting on') return 'waitingOn';
	if (s === 'parking to wait for') return 'parking';
	return 'eliminated';
}

export function parseDumpText(text: string): Dump {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const dump: Dump = { threads: [], jvmDeadlocks: [], hasOwnable: false, format: 'jstack' };
	/** JVM 데드락 보고의 "which is held by": -l 없이 받은 덤프에서도 ReentrantLock 소유자를 안다 */
	const heldBy = new Map<string, string>();
	let th: JThread | null = null;
	let inOwnable = false;
	let pendingLocks: LockLine[] = []; // 프레임보다 먼저 나온 락 줄 (actuator 텍스트에는 없음)
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const fd = /^Full thread dump (.*?):?\s*$/.exec(line);
		if (fd) {
			dump.jvm = fd[1];
			if (i > 0 && /^\d{4}-\d\d-\d\d/.test(lines[i - 1])) dump.time = lines[i - 1].trim();
			continue;
		}
		// JVM 이 찾은 데드락 보고: 여기서부터는 스레드 목록이 아니다
		if (/^Found one Java-level deadlock:|^Found \d+ Java-level deadlocks?:/.test(line)) {
			const start = i;
			const names: string[] = [];
			let j = i + 1;
			let addr: string | undefined;
			for (; j < lines.length; j++) {
				if (/^Java stack information for the threads listed above:/.test(lines[j])) break;
				const n = /^"(.*)":\s*$/.exec(lines[j]);
				if (n) names.push(n[1]);
				// waiting to lock monitor 0x… (object 0x…, a X) / waiting for ownable synchronizer 0x…, (a X)
				const w = /waiting to lock monitor \S+ \(object (0x[0-9a-f]+)|waiting for ownable synchronizer (0x[0-9a-f]+)/.exec(lines[j]);
				if (w) addr = norm(w[1] ?? w[2]);
				const h = /which is held by "(.*)"/.exec(lines[j]);
				if (h && addr) heldBy.set(addr, h[1]);
			}
			// 스택 부분은 건너뛰고 다음 "Found ..." 까지
			for (; j < lines.length; j++) if (/^Found (one|\d+) Java-level deadlock|^Found \d+ deadlocks?\./.test(lines[j]) && j > i) break;
			dump.jvmDeadlocks.push({ text: lines.slice(start, j).filter((l) => !/^\s*(at |- )/.test(l)).join('\n').trim(), threads: [...new Set(names)] });
			i = j - 1;
			th = null;
			continue;
		}
		if (/^JNI global refs|^Heap\s*$|^Threads class SMR info/.test(line)) {
			th = null;
			continue;
		}
		const head = THREAD_HEAD_RE.exec(line);
		if (head && !/^"[^"]*":\s*$/.test(line) && (/#\d+|prio=|tid=|nid=| - Thread t@\d+/.test(head[2]) || head[2].trim() === '')) {
			const rest = head[2];
			const actuator = / - Thread t@(\d+)/.exec(rest);
			if (actuator) dump.format = 'actuator-text';
			const num = (re: RegExp) => {
				const m = re.exec(rest);
				return m ? Number(m[1]) : undefined;
			};
			th = {
				name: head[1],
				id: actuator ? Number(actuator[1]) : num(/#(\d+)/),
				daemon: /\bdaemon\b/.test(rest),
				nid: /nid=(0x[0-9a-f]+|\d+)/.exec(rest)?.[1],
				cpuMs: num(/cpu=([\d.]+)ms/),
				elapsedS: num(/elapsed=([\d.]+)s/),
				state: null,
				frames: [],
				ownable: [],
				header: line,
				activity: 'vm'
			};
			dump.threads.push(th);
			inOwnable = false;
			pendingLocks = [];
			continue;
		}
		if (!th) continue;
		const st = STATE_RE.exec(line);
		if (st) {
			th.state = st[1] as ThreadState;
			th.stateDetail = st[2];
			continue;
		}
		if (/^\s*Locked ownable synchronizers:/.test(line)) {
			inOwnable = true;
			dump.hasOwnable = true;
			continue;
		}
		if (inOwnable) {
			const o = OWNABLE_RE.exec(line);
			if (o) th.ownable.push({ addr: norm(o[1]), cls: o[2] });
			continue;
		}
		const fr = parseFrame(line);
		if (fr) {
			fr.locks = pendingLocks;
			pendingLocks = [];
			th.frames.push(fr);
			continue;
		}
		const lk = LOCK_RE.exec(line);
		// JDK 11 은 wait() 중인 스레드에도 "waiting to re-lock in wait()" 를 찍는다. 깨어나 모니터를 다시 기다릴 때(BLOCKED)만 경합이다
		if (lk && lk[1].startsWith('waiting to re-lock') && th.state !== 'BLOCKED') continue;
		if (lk) {
			const l: LockLine = { kind: lockKind(lk[1]), addr: norm(lk[2]), cls: lk[3] ?? '', owner: lk[4] };
			const last = th.frames.at(-1);
			if (last) last.locks.push(l);
			else pendingLocks.push(l);
		}
	}
	for (const t of dump.threads) {
		for (const f of t.frames) for (const l of f.locks) if ((l.kind === 'waitingToLock' || l.kind === 'parking') && !l.owner && heldBy.has(l.addr)) l.owner = heldBy.get(l.addr);
		t.activity = activityOf(t);
	}
	return dump;
}

const JCMD_LOCK_RE = /^\s*- (locked|waiting to lock|waiting on|parking to wait for|waiting to re-lock in wait\(\)) <([^>@]+)@([0-9a-fA-F]+)>(?:, owner #(\d+))?/;

/** jcmd <pid> Thread.dump_to_file -format=text (JDK 21+, 가상 스레드 포함). JDK 21 은 상태·락이 없고 프레임에 at 이 없다 */
export function parseJcmdText(text: string): Dump {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const dump: Dump = { threads: [], jvmDeadlocks: [], hasOwnable: true, format: 'jcmd-text', time: lines[1]?.trim(), jvm: lines[2]?.trim() };
	const owners: [LockLine, string][] = [];
	let th: JThread | null = null;
	for (const line of lines.slice(3)) {
		const h = /^#(\d+) "(.*)"( virtual)?(?: (\w+))?/.exec(line);
		if (h) {
			const virtual = !!h[3];
			th = { name: h[2] || `가상 스레드 #${h[1]}`, id: Number(h[1]), daemon: false, state: (h[4] as ThreadState) ?? null, frames: [], ownable: [], header: line, activity: 'vm', virtual };
			dump.threads.push(th);
			continue;
		}
		if (!th) continue;
		const fr = parseFrame(/^\s+at /.test(line) ? line : line.replace(/^(\s+)(?=\S)/, '$1at '));
		if (fr) {
			th.frames.push(fr);
			continue;
		}
		const lk = JCMD_LOCK_RE.exec(line);
		if (lk && th.frames.length) {
			const l: LockLine = { kind: lockKind(lk[1]), addr: lk[3].toLowerCase(), cls: lk[2] };
			th.frames.at(-1)!.locks.push(l);
			if (lk[4]) owners.push([l, lk[4]]);
		}
	}
	finishJcmd(dump, owners);
	return dump;
}

type JcmdThread = { tid: string; name: string; virtual?: boolean; state?: ThreadState; stack?: string[]; parkBlocker?: { object: string; owner?: string }; blockedOn?: string; waitingOn?: string; monitorsOwned?: { depth: number; locks: string[] }[] };

/** jcmd <pid> Thread.dump_to_file -format=json (JDK 21+). JDK 21 은 상태·락이 없다 */
export function parseJcmdJson(text: string): Dump {
	let data: { threadDump?: { time?: string; runtimeVersion?: string; threadContainers?: { container: string; threads?: JcmdThread[] }[] } };
	try {
		data = JSON.parse(text);
	} catch {
		throw new Error('JSON 으로 읽을 수 없습니다');
	}
	const td = data?.threadDump;
	if (!td || !Array.isArray(td.threadContainers)) throw new Error('jcmd Thread.dump_to_file 형식이 아닙니다 (threadContainers 가 없음)');
	const dump: Dump = { threads: [], jvmDeadlocks: [], hasOwnable: true, format: 'jcmd-json', time: td.time, jvm: td.runtimeVersion };
	const owners: [LockLine, string][] = [];
	const split = (o: string) => {
		const at = o.lastIndexOf('@');
		return { cls: at > 0 ? o.slice(0, at) : o, addr: at > 0 ? o.slice(at + 1).toLowerCase() : o };
	};
	for (const c of td.threadContainers)
		for (const t of c.threads ?? []) {
			const frames = (t.stack ?? []).map((s) => parseFrame('at ' + s)).filter((f): f is Frame => !!f);
			const top = frames[0];
			if (top && t.parkBlocker) {
				const l: LockLine = { kind: 'parking', ...split(t.parkBlocker.object) };
				top.locks.push(l);
				if (t.parkBlocker.owner) owners.push([l, t.parkBlocker.owner]);
			}
			if (top && t.blockedOn) top.locks.push({ kind: 'waitingToLock', ...split(t.blockedOn) });
			if (top && t.waitingOn) top.locks.push({ kind: 'waitingOn', ...split(t.waitingOn) });
			for (const m of t.monitorsOwned ?? []) for (const o of m.locks) frames[m.depth]?.locks.push({ kind: 'locked', ...split(o) });
			dump.threads.push({ name: t.name || `가상 스레드 #${t.tid}`, id: Number(t.tid), daemon: false, state: t.state ?? null, frames, ownable: [], header: `#${t.tid} "${t.name}"${t.virtual ? ' virtual' : ''}`, activity: 'vm', virtual: !!t.virtual || undefined });
		}
	finishJcmd(dump, owners);
	return dump;
}

/** 락 소유자 번호(#id)를 이름으로 바꾸고, 소유자가 쥔 락으로도 적는다 */
function finishJcmd(dump: Dump, owners: [LockLine, string][]) {
	const byId = new Map(dump.threads.map((t) => [String(t.id), t]));
	for (const [l, id] of owners) {
		const o = byId.get(id);
		if (!o) continue;
		l.owner = o.name;
		if (!o.ownable.some((x) => x.addr === l.addr)) o.ownable.push({ addr: l.addr, cls: l.cls });
	}
	for (const t of dump.threads) {
		// JDK 21 JSON 에는 virtual 표시가 없다: 맨 아래 프레임이 VirtualThread.run 이면 가상 스레드
		if (!t.virtual && t.frames.at(-1)?.cls === 'java.lang.VirtualThread' && t.frames.at(-1)?.method === 'run') t.virtual = true;
		t.activity = activityOf(t);
	}
}

/** 주소 표기 맞추기: 0x 와 앞의 0 을 뗀다 */
const norm = (addr: string) => addr.toLowerCase().replace(/^0x/, '').replace(/^0+(?=.)/, '');

type ActFrame = { className: string; methodName: string; fileName?: string; lineNumber?: number; nativeMethod?: boolean; moduleName?: string; moduleVersion?: string };
type ActLock = { className: string; identityHashCode: number };
type ActThread = {
	threadName: string;
	threadId: number;
	daemon?: boolean;
	threadState: ThreadState;
	stackTrace: ActFrame[];
	lockInfo?: ActLock | null;
	lockOwnerName?: string | null;
	lockedMonitors?: (ActLock & { lockedStackDepth: number })[];
	lockedSynchronizers?: ActLock[];
};

/** Spring Boot actuator /threaddump (application/json) */
export function parseActuatorJson(text: string): Dump {
	let data: { threads?: ActThread[] } | ActThread[];
	try {
		data = JSON.parse(text);
	} catch {
		throw new Error('JSON 으로 읽을 수 없습니다');
	}
	const list = Array.isArray(data) ? data : data?.threads;
	if (!Array.isArray(list)) throw new Error('actuator threaddump 형식이 아닙니다 (threads 배열이 없음)');
	const hex = (n: number) => (n >>> 0).toString(16);
	const dump: Dump = { threads: [], jvmDeadlocks: [], hasOwnable: true, format: 'actuator-json' };
	for (const t of list) {
		const frames: Frame[] = (t.stackTrace ?? []).map((f) => {
			const src = f.nativeMethod ? 'Native Method' : f.fileName ? (f.lineNumber && f.lineNumber > 0 ? `${f.fileName}:${f.lineNumber}` : f.fileName) : 'Unknown Source';
			const module = f.moduleName ? `${f.moduleName}${f.moduleVersion ? '@' + f.moduleVersion : ''}` : undefined;
			return { raw: `at ${f.className}.${f.methodName}(${src})`, cls: f.className, method: f.methodName, src, line: f.lineNumber && f.lineNumber > 0 ? f.lineNumber : undefined, module, locks: [] };
		});
		if (t.lockInfo && frames[0]) {
			const cls = t.lockInfo.className;
			const kind: LockLine['kind'] = t.threadState === 'BLOCKED' ? 'waitingToLock' : /^(java\.util\.concurrent|jdk\.internal\.misc)\./.test(frames[0].cls) || frames[0].method === 'park' ? 'parking' : 'waitingOn';
			frames[0].locks.push({ kind, addr: hex(t.lockInfo.identityHashCode), cls, owner: t.lockOwnerName ?? undefined });
		}
		for (const m of t.lockedMonitors ?? []) frames[m.lockedStackDepth]?.locks.push({ kind: 'locked', addr: hex(m.identityHashCode), cls: m.className });
		const th: JThread = {
			name: t.threadName,
			id: t.threadId,
			daemon: !!t.daemon,
			state: t.threadState,
			frames,
			ownable: (t.lockedSynchronizers ?? []).map((s) => ({ addr: hex(s.identityHashCode), cls: s.className })),
			header: `"${t.threadName}" #${t.threadId}${t.daemon ? ' daemon' : ''}`,
			activity: 'vm'
		};
		th.activity = activityOf(th);
		dump.threads.push(th);
	}
	return dump;
}

const IDLE_RE = /ThreadPoolExecutor\.getTask|ScheduledThreadPoolExecutor\$DelayedWorkQueue\.take|LinkedBlockingQueue\.(take|poll)|SynchronousQueue\.(take|poll)|ArrayBlockingQueue\.(take|poll)|LinkedTransferQueue\.(take|poll|awaitMatch)|ForkJoinPool\.awaitWork|ForkJoinPool\.runWorker|TaskQueue\.(take|poll)|DelayQueue\.take|HashedWheelTimer|EventLoop\.run|NioEventLoop\.(select|run)|EpollEventLoop|KQueueEventLoop|Reference\.waitForReferencePendingList|Reference\$ReferenceHandler|Finalizer\$FinalizerThread|CleanerImpl\.run|Common-Cleaner|TimerThread\.mainLoop|Poller\.(run|poll)|SelectorImpl\.(select|lockAndDoSelect)|KQueue\.poll|EPoll\.wait|WindowsSelectorImpl|NioEndpoint\$Poller|Acceptor\.run|ServerSocketChannelImpl\.accept|NioSocketImpl\.accept|ServerSocket\.accept|HikariPool\$HouseKeeper|ConcurrentBag|RefreshScope|Signal Dispatcher/;
const IO_RE = /SocketDispatcher\.read|SocketInputStream\.(socketRead|read)|NioSocketImpl\.(read|implRead|timedRead|connect|timedFinishConnect)|Net\.(connect|poll)|SocketChannelImpl\.(read|connect|finishConnect)|FileDispatcherImpl\.(read|write|force)|FileInputStream\.read|SocketOutputStream\.socketWrite|NioSocketImpl\.write|SSLSocketImpl.*\.read|PlainSocketImpl\.socketConnect|Inet6?AddressImpl\.lookupAllHostAddr|InetAddress\.getAllByName/;

function activityOf(t: JThread): Activity {
	if (!t.state && !t.frames.length) return 'vm';
	const top = t.frames.slice(0, 14).map((f) => `${f.cls}.${f.method}`).join(' ');
	if (t.state === 'BLOCKED') return 'lock';
	if (t.frames[0]?.locks.some((l) => l.kind === 'waitingToLock')) return 'lock';
	if (t.state === 'RUNNABLE') {
		if (IO_RE.test(top)) return 'io';
		if (IDLE_RE.test(top)) return 'idle';
		return t.frames.length ? 'running' : 'vm';
	}
	if (IDLE_RE.test(top) || /^(Reference Handler|Finalizer|Signal Dispatcher|Common-Cleaner)$/.test(t.name)) return 'idle';
	if (/\bThread\.sleep/.test(top) || t.stateDetail === 'sleeping') return 'sleep';
	if (/ReentrantLock|ReentrantReadWriteLock|Semaphore\.acquire|AbstractQueuedSynchronizer\.acquire/.test(top) && !/ConditionObject\.await/.test(top)) return 'lock';
	return 'wait';
}

/** 락을 쥐고 있는지 (synchronized 의 locked, ReentrantLock 같은 ownable) */
export const holdsLock = (t: JThread) => t.ownable.length > 0 || t.frames.some((f) => f.locks.some((l) => l.kind === 'locked' && !t.frames.some((g) => g.locks.some((w) => w.kind === 'waitingOn' && w.addr === l.addr))));

/** 일하는 중: 일 없음·JVM 내부가 아니고, sleep 만 하는 주기 작업도 아님 (락을 쥔 채 sleep 하면 일하는 중으로 본다) */
export const isBusy = (t: JThread) => t.activity !== 'idle' && t.activity !== 'vm' && (t.activity !== 'sleep' || holdsLock(t));

export const ACTIVITY_LABEL: Record<Activity, string> = {
	running: '실행 중',
	io: '입출력 대기',
	lock: '락 대기',
	wait: '대기',
	idle: '일 없음',
	sleep: 'sleep',
	vm: 'JVM 내부'
};

/** 이름의 번호 마디를 * 로 바꿔 같은 풀로 묶는다 (http-nio-8080-exec-3 → http-nio-*-exec-*) */
export const poolName = (name: string) => name.replace(/(^|[-_ #.@:/[])\d+(?=$|[-_ .:/\]])/g, '$1*').replace(/\d+$/, '*');

export type PoolGroup = { name: string; threads: JThread[]; states: Partial<Record<string, number>>; busy: number };
export function pools(d: Dump): PoolGroup[] {
	const map = new Map<string, PoolGroup>();
	for (const t of d.threads) {
		const key = poolName(t.name);
		const g = map.get(key) ?? { name: key, threads: [], states: {}, busy: 0 };
		g.threads.push(t);
		const s = t.state ?? 'JVM';
		g.states[s] = (g.states[s] ?? 0) + 1;
		if (isBusy(t)) g.busy++;
		map.set(key, g);
	}
	return [...map.values()].sort((a, b) => b.threads.length - a.threads.length || a.name.localeCompare(b.name));
}

export type StackGroup = { key: string; state: string; frames: Frame[]; threads: JThread[]; activity: Activity };
/** 상태와 스택이 똑같은 스레드끼리 묶는다. 많이 겹칠수록 위로 */
export function sameStacks(d: Dump, min = 2): StackGroup[] {
	const map = new Map<string, StackGroup>();
	for (const t of d.threads) {
		if (!t.frames.length) continue;
		const key = (t.state ?? '') + '|' + t.frames.map(frameText).join('\n');
		const g = map.get(key) ?? { key, state: t.state ?? '', frames: t.frames, threads: [], activity: t.activity };
		g.threads.push(t);
		map.set(key, g);
	}
	return [...map.values()].filter((g) => g.threads.length >= min).sort((a, b) => b.threads.length - a.threads.length);
}

export type LockInfo = { addr: string; cls: string; owner?: JThread; ownerName?: string; waiters: JThread[] };

/** 락 소유자와 기다리는 스레드 */
export function locks(d: Dump): LockInfo[] {
	const byName = new Map(d.threads.map((t) => [t.name, t]));
	const map = new Map<string, LockInfo>();
	const get = (addr: string, cls: string) => {
		let l = map.get(addr);
		if (!l) map.set(addr, (l = { addr, cls, waiters: [] }));
		if (!l.cls && cls) l.cls = cls;
		return l;
	};
	for (const t of d.threads) {
		// wait() 를 부른 스레드는 그 모니터를 내놓았는데도 locked 로 찍힌다
		const released = new Set(t.frames.flatMap((f) => f.locks.filter((l) => l.kind === 'waitingOn').map((l) => l.addr)));
		for (const f of t.frames)
			for (const l of f.locks) {
				if (l.kind === 'locked' && !released.has(l.addr)) {
					const info = get(l.addr, l.cls);
					info.owner ??= t;
				}
			}
		for (const o of t.ownable) get(o.addr, o.cls).owner ??= t;
	}
	for (const t of d.threads) {
		const first = t.frames.find((f) => f.locks.some((l) => l.kind === 'waitingToLock' || l.kind === 'parking'));
		const l = first?.locks.find((l) => l.kind === 'waitingToLock' || l.kind === 'parking');
		if (!l) continue;
		// parking 은 락(ReentrantLock 등)을 기다릴 때만 경합이다. Condition.await·Object.wait(actuator 는 parking 으로 씀)·Future 는 아니다
		if (l.kind === 'parking' && !l.owner && !map.get(l.addr)?.owner && !/\$(Nonfair|Fair)Sync$|ReentrantReadWriteLock\$|Semaphore\$/.test(l.cls)) continue;
		const info = get(l.addr, l.cls);
		if (!info.owner && l.owner) {
			info.ownerName = l.owner;
			info.owner = byName.get(l.owner);
		}
		info.waiters.push(t);
	}
	return [...map.values()].filter((l) => l.waiters.length).sort((a, b) => b.waiters.length - a.waiters.length);
}

/** 이 스레드가 기다리는 락의 주소 */
export function waitingFor(t: JThread): string | undefined {
	for (const f of t.frames) for (const l of f.locks) if (l.kind === 'waitingToLock' || l.kind === 'parking') return l.addr;
}

/** 기다림 그래프(스레드 → 락 소유자)에서 고리를 찾는다 */
export function deadlocks(d: Dump): JThread[][] {
	const owners = new Map<string, JThread>();
	for (const l of locks(d)) if (l.owner) owners.set(l.addr, l.owner);
	const next = (t: JThread) => {
		const a = waitingFor(t);
		const o = a ? owners.get(a) : undefined;
		return o && o !== t ? o : undefined;
	};
	const seen = new Set<JThread>();
	const cycles: JThread[][] = [];
	for (const start of d.threads) {
		if (seen.has(start)) continue;
		const path: JThread[] = [];
		const onPath = new Map<JThread, number>();
		let t: JThread | undefined = start;
		while (t && !seen.has(t) && !onPath.has(t)) {
			onPath.set(t, path.length);
			path.push(t);
			t = next(t);
		}
		if (t && onPath.has(t)) cycles.push(path.slice(onPath.get(t)));
		for (const p of path) seen.add(p);
	}
	return cycles;
}

export const STATES: (ThreadState | 'JVM')[] = ['RUNNABLE', 'BLOCKED', 'WAITING', 'TIMED_WAITING', 'NEW', 'TERMINATED', 'JVM'];
export function stateCounts(d: Dump): Record<string, number> {
	const c: Record<string, number> = {};
	for (const t of d.threads) {
		const s = t.state ?? 'JVM';
		c[s] = (c[s] ?? 0) + 1;
	}
	return c;
}

/** 덤프 여러 개: 같은 스레드가 매번 같은 스택(멈춤)인지, CPU 를 얼마나 썼는지 */
export type Compare = { name: string; stuck: boolean; cpuDeltaMs?: number; states: (string | null)[] };
export function compareDumps(dumps: Dump[]): Compare[] {
	if (dumps.length < 2) return [];
	const keyOf = (t: JThread) => t.id != null ? `${t.name}#${t.id}` : t.name;
	const maps = dumps.map((d) => new Map(d.threads.map((t) => [keyOf(t), t])));
	const out: Compare[] = [];
	for (const [k, first] of maps[0]) {
		const seq = maps.map((m) => m.get(k));
		if (seq.some((t) => !t)) continue;
		const ts = seq as JThread[];
		const sig = (t: JThread) => t.frames.map(frameText).join('\n');
		// sleep 만 하는 스레드(주기 작업)는 멈춘 것이 아니다. 단, 락을 쥔 채 sleep 하면 다른 스레드를 막는다
		const stuck = first.frames.length > 0 && isBusy(first) && ts.every((t) => sig(t) === sig(first) && t.state === first.state);
		const last = ts.at(-1)!;
		out.push({ name: first.name, stuck, cpuDeltaMs: first.cpuMs != null && last.cpuMs != null ? last.cpuMs - first.cpuMs : undefined, states: ts.map((t) => t.state) });
	}
	return out;
}

// ── 힌트 ──

export type Hint = { level: 'error' | 'warning' | 'info'; title: string; body: string; link?: { slug: string; label: string } };

type Rule = { test: RegExp; msg?: RegExp; title: string; body: string | ((e: Exc) => string); level?: Hint['level']; link?: Hint['link'] };

const CLASS_VERSIONS: Record<number, string> = { 52: '8', 53: '9', 54: '10', 55: '11', 56: '12', 57: '13', 58: '14', 59: '15', 60: '16', 61: '17', 62: '18', 63: '19', 64: '20', 65: '21', 66: '22', 67: '23', 68: '24', 69: '25', 70: '26', 71: '27' };

/** 흔한 예외의 원인과 고치는 방향. 예외 종류(정규식, 끝부분 일치)와 메시지로 고른다 */
const RULES: Rule[] = [
	{ test: /NullPointerException$/, msg: /because "<local\d+>"/, title: 'NPE: 지역 변수 이름이 <localN> 으로 보임', body: '디버그 정보 없이 컴파일돼 변수 이름 대신 번호가 찍혔습니다. 메시지의 "Cannot invoke X because Y is null" 에서 Y 가 null 이었던 값입니다. 이름까지 보려면 javac -g (Gradle·Maven 기본값) 로 컴파일하세요.' },
	{ test: /NullPointerException$/, msg: /^Cannot |because/, title: 'NPE: 어떤 값이 null 이었는지', body: (e) => `JDK 14+ 의 자세한 NPE 메시지입니다. "because" 뒤의 값이 null 이었습니다: ${(/because (.*)$/.exec(e.message)?.[1] ?? '').slice(0, 120)}` },
	{ test: /^java\.lang\.NullPointerException$/, msg: /^$/, title: 'NPE 에 메시지가 없음', body: '프레임이 없다면 JIT 이 같은 곳에서 자주 난 예외의 스택을 생략한 것입니다 (OmitStackTraceInFastThrow). -XX:-OmitStackTraceInFastThrow 로 띄우거나 처음 난 로그를 찾으세요. JDK 8~13 이면 자세한 메시지가 원래 없습니다.' },
	{ test: /LazyInitializationException$/, title: '지연 로딩을 트랜잭션 밖에서 함', body: '영속성 컨텍스트(세션)가 닫힌 뒤 LAZY 연관을 건드렸습니다. 필요한 연관을 fetch join·@EntityGraph 로 미리 읽거나, 트랜잭션 안(@Transactional 서비스)에서 DTO 로 바꿔 돌려주세요. 컨트롤러나 Jackson 직렬화에서 엔티티를 그대로 다루면 자주 납니다.' },
	{ test: /(DataIntegrityViolationException|SQLIntegrityConstraintViolationException|exception\.ConstraintViolationException)$/, title: 'DB 제약 조건 위반', body: '유니크 키 중복, NOT NULL 컬럼에 null, 없는 FK 참조 중 하나입니다. 근본 원인 메시지의 제약 이름(uk_…, fk_…)과 "Duplicate entry"·"duplicate key value"·"cannot be null" 문구로 어느 것인지 알 수 있습니다.' },
	{ test: /(PSQLException|SQLException|BatchUpdateException)$/, msg: /duplicate key value violates unique constraint|Duplicate entry/, title: '유니크 키 중복', body: '같은 값이 이미 있습니다. 저장 전에 조회하거나, 동시에 들어오는 요청이라면 유니크 제약 위반을 잡아 처리하세요.' },
	{ test: /^jakarta\.validation\.ConstraintViolationException$|MethodArgumentNotValidException$|HandlerMethodValidationException$/, title: '입력 검증(Bean Validation) 실패', body: '@Valid·@Validated 의 제약(@NotNull, @Size …)을 어긴 요청입니다. 보통 400 으로 돌려줍니다. @ControllerAdvice 에서 필드별 메시지를 만들어 응답하세요.' },
	{ test: /(NoSuchBeanDefinitionException)$/, title: '주입할 빈이 없음', body: '그 타입의 빈이 등록되지 않았습니다. @Component·@Service 누락, 컴포넌트 스캔 범위(메인 클래스 패키지 아래인지), @ConditionalOn… 조건, 자동 설정 의존성 누락을 확인하세요.' },
	{ test: /(NoUniqueBeanDefinitionException)$/, title: '같은 타입의 빈이 여럿', body: '주입할 후보가 둘 이상입니다. @Primary 를 붙이거나 @Qualifier 로 고르세요.' },
	{ test: /(BeanCurrentlyInCreationException)$/, title: '빈 순환 참조', body: 'A → B → A 처럼 서로를 생성자로 주입합니다. Boot 2.6+ 는 기본으로 막습니다. 책임을 나누거나 한쪽을 이벤트·ObjectProvider·@Lazy 로 바꾸세요.' },
	{ test: /(UnsatisfiedDependencyException|BeanCreationException)$/, title: '빈을 만들다 실패 (앱 시작 실패)', body: '이 예외는 겉포장입니다. 맨 아래 근본 원인이 실제 이유입니다 (근본 원인부터 보기를 켜 두세요). 메시지의 "Error creating bean with name ..." 에서 어떤 빈인지 알 수 있습니다.' },
	{ test: /IllegalArgumentException$/, msg: /parameter name information not available via reflection|-parameters/, title: '파라미터 이름을 알 수 없음 (-parameters)', body: 'Spring 6.1(Boot 3.2)부터 @PathVariable·@RequestParam 의 이름을 바이트코드에서 추측하지 않습니다. @PathVariable("id") 처럼 이름을 적거나 javac -parameters 로 컴파일하세요 (Spring Boot Gradle·Maven 플러그인은 기본으로 켬. IDE 빌드에서 자주 남).' },
	{ test: /HttpMessageNotReadableException$/, title: '요청 본문을 읽지 못함', body: 'JSON 문법 오류, 타입 불일치(문자열에 숫자 필드), 빈 본문입니다. 원인 사슬의 Jackson 예외에 줄·필드 위치가 있습니다.' },
	{ test: /HttpMediaTypeNotSupportedException$/, title: 'Content-Type 이 맞지 않음', body: '컨트롤러가 받지 않는 Content-Type 입니다. JSON 이면 Content-Type: application/json 을 보내는지, @RequestBody 와 폼 전송을 섞지 않았는지 확인하세요.', link: { slug: 'curl', label: 'curl 변환' } },
	{ test: /HttpRequestMethodNotSupportedException$/, title: 'HTTP 메서드가 맞지 않음 (405)', body: '그 경로에 이 메서드(GET/POST …)의 핸들러가 없습니다. 브라우저 CORS 사전 요청(OPTIONS)이라면 CORS 설정을 확인하세요.', link: { slug: 'http', label: 'HTTP · CORS' } },
	{ test: /NoResourceFoundException$/, title: '없는 경로 (404)', body: 'Spring 6.1+ 는 매핑 없는 요청을 정적 리소스로 찾다가 이 예외를 냅니다. 경로 오타, context-path, 컨트롤러 스캔 여부를 확인하세요. favicon.ico 요청이면 무시해도 됩니다.' },
	{ test: /MissingServletRequestParameterException$|MethodArgumentTypeMismatchException$/, title: '요청 파라미터 누락·타입 불일치', body: '필수 @RequestParam 이 없거나 숫자·날짜로 바꿀 수 없는 값입니다. 400 으로 처리하세요.' },
	{ test: /UnrecognizedPropertyException$/, title: '모르는 JSON 필드', body: 'DTO 에 없는 필드가 왔습니다. Spring Boot 기본 ObjectMapper 는 이를 무시하므로, 직접 만든 ObjectMapper 를 쓰고 있을 가능성이 큽니다. @JsonIgnoreProperties(ignoreUnknown = true) 나 FAIL_ON_UNKNOWN_PROPERTIES=false.' },
	{ test: /InvalidDefinitionException$/, msg: /ByteBuddyInterceptor|HibernateProxy|hibernateLazyInitializer/, title: 'Hibernate 프록시를 JSON 으로 직렬화함', body: 'LAZY 로 읽은 엔티티(프록시)를 그대로 응답했습니다. 엔티티 대신 DTO 를 돌려주세요.' },
	{ test: /InvalidDefinitionException$/, msg: /Java 8 date\/time type .* not supported/, title: 'LocalDateTime 직렬화 모듈 없음', body: 'jackson-datatype-jsr310 이 등록되지 않은 ObjectMapper 입니다. new ObjectMapper() 대신 Spring 이 만든 ObjectMapper 를 주입받거나 JavaTimeModule 을 등록하세요.' },
	{ test: /InvalidDefinitionException$/, msg: /no Creators|Cannot construct instance/, title: '역직렬화할 생성자가 없음', body: '기본 생성자나 @JsonCreator 가 없습니다. record 나 Lombok @NoArgsConstructor, 또는 -parameters 컴파일(생성자 파라미터 이름)을 확인하세요.' },
	{ test: /MismatchedInputException$/, title: 'JSON 모양이 타입과 다름', body: '배열을 객체로(또는 반대로) 받거나 빈 본문입니다. 메시지의 "Cannot deserialize value of type X from Y" 와 path 를 보세요.' },
	{ test: /(UnsupportedClassVersionError)$/, title: '더 새 JDK 로 컴파일된 클래스', body: (e) => { const v = /class file version (\d+)\.\d+\), this version of the Java Runtime only recognizes class file versions up to (\d+)/.exec(e.message); return v ? `Java ${CLASS_VERSIONS[+v[1]] ?? v[1]} 로 컴파일된 클래스를 Java ${CLASS_VERSIONS[+v[2]] ?? v[2]} 에서 실행했습니다. 실행 JDK 를 올리거나 빌드의 toolchain·release 를 낮추세요.` : '실행하는 JDK 보다 새 버전으로 컴파일됐습니다. 실행 JDK 를 올리거나 빌드 대상 버전을 낮추세요.'; } },
	{ test: /(NoSuchMethodError|NoSuchFieldError|AbstractMethodError|IncompatibleClassChangeError|NoClassDefFoundError)$/, title: '라이브러리 버전 충돌', body: '컴파일할 때와 실행할 때의 라이브러리 버전이 다릅니다. ./gradlew dependencies 나 mvn dependency:tree 로 같은 라이브러리가 두 버전 들어왔는지 보고, Spring Boot BOM 이 관리하는 버전을 따로 지정하지 않았는지 확인하세요.' },
	{ test: /ClassNotFoundException$/, title: '클래스를 찾을 수 없음', body: '의존성 누락(런타임 scope), 패키지 이름 변경(javax → jakarta, Boot 3), 클래스 로더 차이입니다.' },
	{ test: /ClassCastException$/, msg: /RestartClassLoader/, title: 'devtools 클래스 로더 차이', body: '같은 클래스가 두 클래스 로더(devtools 재시작 로더와 기본 로더)에 올라왔습니다. 캐시·직렬화 라이브러리에서 자주 납니다. spring-devtools.properties 의 restart.include 에 해당 jar 를 넣거나 devtools 를 빼 보세요.' },
	{ test: /OutOfMemoryError$/, msg: /Java heap space/, title: '힙 부족', body: '힙(-Xmx)이 모자랍니다. 한 번에 너무 많이 읽는 코드(전체 조회, 큰 파일)인지, 계속 쌓이는 누수인지 -XX:+HeapDumpOnOutOfMemoryError 로 힙 덤프를 받아 보세요. 컨테이너라면 메모리 제한에서 힙이 얼마로 잡히는지부터 확인하세요.', link: { slug: 'docker', label: 'JVM 메모리 계산' } },
	{ test: /OutOfMemoryError$/, msg: /GC overhead limit exceeded/, title: 'GC 가 시간을 다 씀', body: '시간 대부분을 GC 에 쓰고도 메모리를 거의 못 되찾았습니다. 사실상 힙 부족과 같습니다.', link: { slug: 'docker', label: 'JVM 메모리 계산' } },
	{ test: /OutOfMemoryError$/, msg: /Metaspace|Compressed class space/, title: 'Metaspace 부족', body: '클래스가 너무 많이 로드됐습니다. 동적으로 클래스를 계속 만드는 코드(프록시·스크립트 엔진), 핫 리로드를 반복한 경우입니다. MaxMetaspaceSize 를 너무 작게 잡지 않았는지도 확인하세요.', link: { slug: 'docker', label: 'JVM 메모리 계산' } },
	{ test: /OutOfMemoryError$/, msg: /Direct buffer memory/, title: 'Direct 메모리 부족', body: 'Netty·NIO 가 쓰는 힙 밖 버퍼가 MaxDirectMemorySize 를 넘었습니다. 버퍼 해제 누락이거나 한도가 작습니다.', link: { slug: 'docker', label: 'JVM 메모리 계산' } },
	{ test: /OutOfMemoryError$/, msg: /unable to create (new )?native thread/, title: '스레드를 더 만들 수 없음', body: '메모리가 아니라 스레드 수 한계(ulimit -u, 컨테이너 pids 제한)나 스택 메모리 부족입니다. 요청마다 스레드·Executor 를 새로 만드는 코드가 없는지 스레드 덤프로 확인하세요.' },
	{ test: /StackOverflowError$/, title: '끝없는 재귀', body: '반복되는 프레임을 보세요. 양방향 연관 엔티티의 toString·hashCode(Lombok @Data)나 Jackson 직렬화가 서로를 계속 부르는 경우가 흔합니다. @ToString.Exclude·@JsonIgnore 나 DTO 로 끊으세요.' },
	{ test: /ConcurrentModificationException$/, title: '순회 중에 컬렉션을 바꿈', body: 'for-each 로 돌면서 add·remove 했습니다. iterator.remove(), removeIf, 또는 새 리스트로 모으세요. 여러 스레드가 함께 쓴다면 동시성 컬렉션이 필요합니다.' },
	{ test: /UnsupportedOperationException$/, title: '바꿀 수 없는 컬렉션을 바꿈', body: 'List.of·Map.of·Collections.unmodifiable…·Arrays.asList(크기 고정)·stream().toList() 결과에 add·remove 했습니다. new ArrayList<>(…) 로 복사해 쓰세요.' },
	{ test: /ConnectException$/, msg: /Connection refused/, title: '연결 거부', body: '그 호스트·포트에서 듣는 프로세스가 없습니다. 주소·포트 오타, 상대 서비스가 떴는지 확인하세요. 컨테이너 안에서 localhost 는 자기 자신입니다. 다른 컨테이너는 compose 서비스 이름으로 부르세요.', link: { slug: 'docker', label: 'Docker 도구' } },
	{ test: /SocketTimeoutException$|HttpTimeoutException$|ReadTimeoutException$/, title: '응답 시간 초과', body: 'connect timed out 이면 연결 자체가 안 되고(방화벽·잘못된 IP), Read timed out 이면 상대가 늦게 응답한 것입니다. 클라이언트 타임아웃 값과 상대 서버의 처리 시간을 확인하세요.' },
	{ test: /UnknownHostException$/, title: '호스트 이름을 찾을 수 없음 (DNS)', body: '이름 해석에 실패했습니다. 오타, 사내 DNS, 컨테이너 네트워크(서비스 이름은 같은 네트워크에서만 보임)를 확인하세요.', link: { slug: 'dns', label: 'DNS 조회' } },
	{ test: /(SocketException|IOException|SSLException)$/, msg: /Connection reset|Broken pipe/, title: '상대가 연결을 끊음', body: 'Connection reset 은 상대(또는 중간의 LB·프록시)가 연결을 닫은 것입니다. 커넥션 풀의 유휴 시간이 LB 의 idle timeout 보다 길면 자주 납니다. Broken pipe·ClientAbortException 은 클라이언트가 응답 전에 떠난 것이라 대개 무시해도 됩니다.' },
	{ test: /ClientAbortException$|AsyncRequestNotUsableException$/, title: '클라이언트가 먼저 끊음', body: '응답을 쓰는 중에 클라이언트가 연결을 닫았습니다(새로고침·타임아웃). 서버 오류가 아니라 보통 무시합니다.' },
	{ test: /(SSLHandshakeException|CertPathBuilderException|ValidatorException|SunCertPathBuilderException)$/, msg: /PKIX|unable to find valid certification path/, title: '신뢰하지 않는 인증서', body: '상대 서버 인증서의 발급 CA 가 JVM truststore(cacerts)에 없습니다. 사내 CA·자체 서명 인증서면 truststore 에 추가하세요. 서버가 중간 인증서를 빠뜨려 보내는 경우도 많습니다.', link: { slug: 'x509', label: '인증서 디코더' } },
	{ test: /SSLHandshakeException$|SSLPeerUnverifiedException$|CertificateException$/, msg: /No subject alternative|doesn't match any of the subject alternative names/, title: '인증서의 호스트 이름 불일치', body: '접속한 이름이 인증서 SAN 목록에 없습니다. IP 로 접속했거나 다른 도메인의 인증서입니다.', link: { slug: 'x509', label: '인증서 디코더' } },
	{ test: /SQLTransientConnectionException$/, msg: /Connection is not available, request timed out/, title: '커넥션 풀 고갈 (HikariCP)', body: '정해진 시간 안에 빈 커넥션을 못 얻었습니다. 커넥션을 오래 쥐는 긴 트랜잭션·느린 쿼리·외부 호출을 트랜잭션 안에서 하는 코드, 반납 누락(leak)을 의심하세요. leakDetectionThreshold 를 켜고 스레드 덤프에서 getConnection 에서 기다리는 스레드 수를 보세요.' },
	{ test: /(CannotCreateTransactionException|CannotGetJdbcConnectionException|JDBCConnectionException)$/, title: 'DB 커넥션을 얻지 못함', body: 'DB 에 연결할 수 없거나 풀이 고갈됐습니다. 근본 원인(연결 거부·타임아웃·인증 실패·풀 타임아웃)을 보세요.' },
	{ test: /CommunicationsException$/, msg: /Communications link failure/, title: 'MySQL 연결이 끊김', body: '네트워크 문제이거나, 풀에 있던 커넥션을 DB 가 먼저 닫았습니다(wait_timeout). HikariCP maxLifetime 을 DB·LB 의 타임아웃보다 짧게 두세요.' },
	{ test: /UnexpectedRollbackException$/, title: '안쪽 트랜잭션이 롤백 표시를 남김', body: '안쪽 @Transactional 메서드가 예외를 던져 롤백 전용으로 표시했는데, 바깥에서 그 예외를 잡고 커밋하려 했습니다. 안쪽을 REQUIRES_NEW 로 분리하거나 예외를 삼키지 마세요.' },
	{ test: /TransactionRequiredException$|InvalidDataAccessApiUsageException$/, msg: /No EntityManager with actual transaction|Executing an update\/delete query|no transaction is in progress/, title: '트랜잭션 없이 변경 쿼리', body: '@Modifying 쿼리나 persist·flush 를 트랜잭션 밖에서 불렀습니다. 서비스 메서드에 @Transactional 을 붙이세요. 같은 클래스 안에서 부른 메서드의 @Transactional 은 적용되지 않습니다(프록시).' },
	{ test: /(OptimisticLockingFailureException|ObjectOptimisticLockingFailureException|StaleObjectStateException|OptimisticLockException)$/, title: '낙관적 락 충돌 (@Version)', body: '읽은 뒤 다른 트랜잭션이 먼저 바꿨습니다. 재시도하거나 사용자에게 다시 시도하라고 알리세요.' },
	{ test: /(CannotAcquireLockException|DeadlockLoserDataAccessException|PessimisticLockingFailureException|LockTimeoutException)$/, title: 'DB 락 대기 실패·데드락', body: '다른 트랜잭션이 행을 잠그고 있었습니다. 트랜잭션을 짧게, 같은 순서로 행을 잠그게 하고, DB 의 데드락 로그(SHOW ENGINE INNODB STATUS 등)를 보세요.' },
	{ test: /(PersistentObjectException|EntityExistsException)$/, msg: /detached entity passed to persist/, title: 'detached 엔티티를 persist 함', body: 'id 가 이미 채워진(@GeneratedValue 인데 직접 넣었거나 다른 트랜잭션에서 읽은) 엔티티를 persist 했습니다. merge 하거나 다시 조회해 바꾸세요. cascade=PERSIST 연관에 기존 엔티티를 넣어도 납니다.' },
	{ test: /(TransientPropertyValueException|TransientObjectException)$/, title: '저장되지 않은 엔티티를 참조함', body: '연관된 엔티티가 아직 저장되지 않았습니다. 먼저 저장하거나 연관에 cascade = PERSIST 를 주세요.' },
	{ test: /(IncorrectResultSizeDataAccessException|NonUniqueResultException)$/, title: '하나를 기대했는데 여러 행', body: 'Optional·단건 조회 메서드가 2행 이상을 받았습니다. 조건이 유니크한지, 조인으로 행이 불어나지 않았는지 확인하세요.' },
	{ test: /PropertyReferenceException$/, title: '쿼리 메서드 이름의 속성이 없음', body: 'Spring Data 쿼리 메서드 이름(findByXxx)의 속성이 엔티티 필드와 다릅니다. 필드 이름(컬럼 이름이 아님)으로 맞추세요.' },
	{ test: /(BadSqlGrammarException|SQLGrammarException|SQLSyntaxErrorException)$/, title: 'SQL 문법·테이블·컬럼 오류', body: '테이블·컬럼이 없거나 이름 규칙이 다릅니다(camelCase → snake_case 변환). ddl-auto, 마이그레이션(Flyway·Liquibase) 적용 여부, 예약어 컬럼명을 확인하세요.', link: { slug: 'sql', label: 'SQL 포맷' } },
	{ test: /(HttpClientErrorException|HttpServerErrorException|WebClientResponseException|RestClientResponseException|FeignException)(\$\w+)?$/, title: '호출한 API 가 오류 응답', body: (e) => { const s = /\b([45]\d\d)\b/.exec(e.message)?.[1]; return `상대 서버가 ${s ? s + ' 상태로 ' : ''}응답했습니다. 메시지에 응답 본문이 있습니다. 4xx 는 요청(인증·파라미터), 5xx 는 상대 서버 문제입니다.`; }, link: { slug: 'http', label: 'HTTP 상태 코드' } },
	{ test: /ResourceAccessException$/, title: 'API 호출 중 I/O 오류', body: '응답을 받기 전에 실패했습니다(연결 거부·타임아웃·DNS). 근본 원인을 보세요.' },
	{ test: /(PortInUseException|BindException)$/, title: '포트가 이미 사용 중', body: '같은 포트를 쓰는 프로세스가 있습니다. lsof -i :8080 (macOS·Linux), netstat -ano | findstr 8080 (Windows)로 찾아 끄거나 server.port 를 바꾸세요.' },
	{ test: /IllegalArgumentException$|BeanCreationException$|PlaceholderResolutionException$/, msg: /Could not resolve placeholder '([^']+)'/, title: '설정 값이 없음', body: (e) => `\${${/Could not resolve placeholder '([^']+)'/.exec(e.message)?.[1]}} 를 채울 설정이 없습니다. 프로필(spring.profiles.active), application.yml 의 키 이름, 환경변수 이름(점 → 밑줄, 대문자)을 확인하세요.`, link: { slug: 'yaml', label: 'YAML · 환경변수 변환' } },
	{ test: /Exception$/, msg: /Failed to determine a suitable driver class|'url' attribute is not specified/, title: 'DataSource 설정이 없음', body: 'spring-boot-starter-data-jpa·jdbc 가 있는데 spring.datasource.url 이 없습니다. 설정하거나, DB 가 필요 없으면 의존성을 빼세요. 활성 프로필에 설정이 있는지도 보세요.' },
	{ test: /IllegalArgumentException$/, msg: /There is no PasswordEncoder mapped for the id "null"/, title: '비밀번호 해시에 {id} 접두사가 없음', body: 'DelegatingPasswordEncoder 는 {bcrypt}$2a$… 처럼 앞에 알고리즘 표시가 필요합니다. 저장된 값에 접두사를 붙이거나 BCryptPasswordEncoder 를 직접 쓰세요.', link: { slug: 'password-hash', label: '비밀번호 해시' } },
	{ test: /AccessDeniedException$|AuthorizationDeniedException$/, title: '권한 없음 (403)', body: '인증은 됐지만 권한(@PreAuthorize·hasRole)이 없습니다. hasRole("ADMIN") 은 ROLE_ADMIN 권한을 찾습니다. POST 가 403 이면 CSRF 토큰 누락일 수도 있습니다.' },
	{ test: /(InvalidCsrfTokenException|MissingCsrfTokenException)$/, title: 'CSRF 토큰 없음', body: 'Spring Security 는 기본으로 상태를 바꾸는 요청(POST 등)에 CSRF 토큰을 요구합니다. 쿠키·세션을 쓰지 않는 API 라면 해당 경로의 CSRF 를 끄세요.' },
	{ test: /NumberFormatException$/, title: '숫자로 바꿀 수 없는 문자열', body: (e) => `${e.message || '빈 값'} 을 숫자로 바꾸려 했습니다. 공백·빈 문자열·소수점·범위 초과(int 최대 2147483647)를 확인하세요.` },
	{ test: /DateTimeParseException$/, title: '날짜 형식이 패턴과 다름', body: '"could not be parsed at index N" 의 N 번째 글자부터 패턴과 다릅니다. yyyy·MM(월)·mm(분)·HH(24시)·hh(12시) 를 확인하세요. 시간대가 붙은 값이면 OffsetDateTime·Instant 로 읽으세요.', link: { slug: 'timestamp', label: '타임스탬프 변환' } },
	{ test: /ArithmeticException$/, msg: /Non-terminating decimal expansion/, title: 'BigDecimal 나눗셈이 끝나지 않음', body: '1/3 처럼 나누어떨어지지 않습니다. divide(값, scale, RoundingMode.HALF_UP) 처럼 자릿수와 반올림을 주세요.' },
	{ test: /InaccessibleObjectException$/, title: '모듈이 리플렉션을 막음 (Java 16+)', body: '오래된 라이브러리가 JDK 내부를 리플렉션으로 열려고 했습니다. 라이브러리를 올리거나 --add-opens 모듈/패키지=ALL-UNNAMED 를 주세요.' },
	{ test: /UninitializedPropertyAccessException$/, title: 'lateinit 속성을 초기화 전에 씀', body: 'Kotlin lateinit var 를 값을 넣기 전에 읽었습니다. 주입·초기화 순서를 확인하세요.' },
	{ test: /(MaxUploadSizeExceededException|SizeLimitExceededException|FileSizeLimitExceededException)$/, title: '업로드 크기 초과', body: 'spring.servlet.multipart.max-file-size·max-request-size 를 늘리세요. 앞에 nginx 가 있으면 client_max_body_size(기본 1m)도 함께.' },
	{ test: /RejectedExecutionException$/, title: '스레드 풀이 작업을 거부함', body: '큐가 가득 찼거나 풀이 종료됐습니다. 풀·큐 크기와 작업이 오래 걸리는 이유를 보고, 거부 정책(CallerRunsPolicy 등)을 정하세요.' },
	{ test: /FileNotFoundException$/, msg: /cannot be resolved to absolute file path because it does not reside in the file system/, title: 'jar 안의 리소스를 File 로 열려 함', body: 'jar 로 실행하면 classpath 리소스는 파일이 아닙니다. resource.getFile() 대신 getInputStream() 으로 읽으세요.' },
	{ test: /(RedisConnectionFailureException|RedisConnectionException)$/, title: 'Redis 에 연결하지 못함', body: '호스트·포트·비밀번호, 컨테이너 네트워크를 확인하세요.' },
	{ test: /(QueryTimeoutException|RedisCommandTimeoutException)$/, msg: /Redis command timed out|Command timed out/, title: 'Redis 명령 시간 초과', body: '느린 명령(KEYS *, 큰 값), 네트워크 지연, Redis 서버 부하입니다. 명령 타임아웃과 SLOWLOG 를 확인하세요.' },
	{ test: /IllegalMonitorStateException$/, title: 'synchronized 밖에서 wait·notify', body: 'wait()·notify() 는 그 객체의 synchronized 블록 안에서만 부를 수 있습니다. 새 코드라면 java.util.concurrent 도구를 쓰세요.' }
];

/** 예외 사슬 전체에서 맞는 힌트. 같은 제목은 한 번만 */
export function traceHints(e: Exc): Hint[] {
	const out: Hint[] = [];
	const seen = new Set<string>();
	const all = [...causeChain(e)].reverse(); // 근본 원인부터
	const add = (h: Hint) => {
		if (seen.has(h.title)) return;
		seen.add(h.title);
		out.push(h);
	};
	for (const c of all)
		for (const r of RULES) {
			if (!r.test.test(c.type)) continue;
			if (r.msg && !r.msg.test(c.message)) continue;
			add({ level: r.level ?? 'info', title: r.title, body: typeof r.body === 'function' ? r.body(c) : r.body, link: r.link });
		}
	// NPE 메시지 규칙 중 하나만
	if (seen.has('NPE: 지역 변수 이름이 <localN> 으로 보임')) return out.filter((h) => h.title !== 'NPE: 어떤 값이 null 이었는지');
	if (e.frames.length === 0 && !e.cause && !seen.has('NPE 에 메시지가 없음'))
		add({ level: 'info', title: '프레임이 없음', body: '스택이 생략됐습니다. JIT 의 OmitStackTraceInFastThrow 이거나 로그 설정이 스택을 자른 것입니다. 같은 오류의 처음 로그를 찾거나 -XX:-OmitStackTraceInFastThrow 로 띄우세요.' });
	return out;
}

/** 스레드 덤프에서 눈여겨볼 것 */
export function dumpHints(d: Dump): Hint[] {
	const out: Hint[] = [];
	const cycles = deadlocks(d);
	if (cycles.length || d.jvmDeadlocks.length) {
		const n = Math.max(cycles.length, d.jvmDeadlocks.length);
		out.push({ level: 'error', title: `데드락 ${n}개`, body: `서로가 쥔 락을 기다려 영원히 멈춘 스레드가 있습니다: ${(cycles.length ? cycles.map((c) => c.map((t) => t.name).join(' ⇄ ')) : d.jvmDeadlocks.map((x) => x.threads.join(' ⇄ '))).join(', ')}. 락을 잡는 순서를 모든 곳에서 같게 하거나, tryLock(타임아웃)으로 바꾸세요.` });
	}
	const ls = locks(d).filter((l) => l.waiters.length >= 3);
	for (const l of ls.slice(0, 3)) {
		const owner = l.owner;
		const top = owner?.frames.find((f) => frameKind(f, []) === 'app') ?? owner?.frames[0];
		out.push({ level: 'warning', title: `락 하나에 ${l.waiters.length}개 스레드가 줄 섬`, body: `${shortClass(l.cls) || '락'} <${l.addr}> 를 ${owner ? `"${owner.name}" 이(가) 쥐고 ${top ? frameText(top) + ' 에서 ' : ''}${owner.state ?? ''} 상태` : '누가 쥐었는지 덤프에 없음'}입니다. 락 안에서 I/O·sleep 을 하지 않는지 보세요.` });
	}
	const hikari = d.threads.filter((t) => t.frames.slice(0, 20).some((f) => /com\.zaxxer\.hikari\.pool\.HikariPool\.getConnection|com\.zaxxer\.hikari\.util\.ConcurrentBag\.borrow/.test(`${f.cls}.${f.method}`)) && t.activity !== 'idle');
	const hikariWaiting = hikari.filter((t) => t.state !== 'RUNNABLE');
	if (hikariWaiting.length) out.push({ level: 'warning', title: `커넥션을 기다리는 스레드 ${hikariWaiting.length}개 (HikariCP)`, body: '풀의 커넥션이 모두 쓰이는 중입니다. 커넥션을 쥔 스레드가 무엇을 하는지(느린 쿼리, 트랜잭션 안의 외부 호출) 보고, 반납 누락은 leakDetectionThreshold 로 찾으세요.' });
	const tomcat = d.threads.filter((t) => /^http-(nio|nio2|apr)-.*-exec-\d+$/.test(t.name));
	if (tomcat.length) {
		const busy = tomcat.filter(isBusy);
		if (busy.length >= 10 && busy.length / tomcat.length > 0.8) out.push({ level: 'warning', title: `요청 스레드 ${busy.length}/${tomcat.length}개가 일하는 중 (Tomcat)`, body: '거의 모든 요청 스레드가 바쁩니다. 아래 "같은 스택" 에서 가장 많이 겹치는 곳이 병목입니다. server.tomcat.threads.max(기본 200)만 늘리면 병목이 DB·외부 API 로 옮겨갈 뿐입니다.' });
	}
	const io = d.threads.filter((t) => t.activity === 'io' && !/Acceptor|Poller|Selector|accept/i.test(t.name));
	const jdbc = io.filter((t) => t.frames.some((f) => /^(com\.mysql|org\.postgresql|oracle\.jdbc|org\.mariadb|com\.microsoft\.sqlserver)\./.test(f.cls)));
	const http = io.filter((t) => t.frames.some((f) => /^(okhttp3|org\.apache\.(hc|http)|java\.net\.http|sun\.net\.www\.protocol\.http|org\.springframework\.web\.client|feign|reactor\.netty)\./.test(f.cls) || /HttpURLConnection/.test(f.cls)));
	if (jdbc.length >= 3) out.push({ level: 'warning', title: `DB 응답을 기다리는 스레드 ${jdbc.length}개`, body: 'JDBC 소켓을 읽는 중입니다. 느린 쿼리·DB 락 대기일 수 있습니다. DB 쪽 실행 중 쿼리 목록(SHOW PROCESSLIST, pg_stat_activity)과 맞춰 보세요.' });
	if (http.length >= 3) out.push({ level: 'warning', title: `외부 HTTP 응답을 기다리는 스레드 ${http.length}개`, body: '외부 API 가 느리면 요청 스레드가 묶입니다. 클라이언트에 connect·read 타임아웃이 있는지 확인하세요 (RestTemplate·HttpURLConnection 기본값은 무한).' });
	const logback = d.threads.filter((t) => t.activity === 'lock' && t.frames.slice(0, 12).some((f) => /^ch\.qos\.logback\.core\.(OutputStreamAppender|AppenderBase|UnsynchronizedAppenderBase|rolling)/.test(f.cls)));
	if (logback.length >= 3) out.push({ level: 'warning', title: `로그 쓰기에서 기다리는 스레드 ${logback.length}개`, body: '로그 출력(파일·콘솔)이 병목입니다. 로그 양을 줄이거나 AsyncAppender 를 쓰세요. 콘솔 출력이 느린 환경(파이프가 막힌 docker logs 등)에서도 납니다.' });
	const maxPool = Math.max(0, maxOf(d.threads.map((t) => Number(/^pool-(\d+)-thread-\d+$/.exec(t.name)?.[1] ?? 0))));
	if (maxPool >= 20) out.push({ level: 'warning', title: `pool-${maxPool}-thread-… : Executor 를 계속 새로 만듦`, body: 'Executors.newFixedThreadPool 등을 요청마다 만들고 shutdown 하지 않으면 풀 번호가 계속 올라가고 스레드가 쌓입니다. 풀을 빈으로 하나 만들어 재사용하세요.' });
	if (d.threads.length >= 1000) out.push({ level: 'warning', title: `스레드 ${d.threads.length}개`, body: '스레드가 매우 많습니다. 아래 풀 목록에서 가장 큰 무리가 어디서 만들어지는지 보세요. 스레드마다 스택 메모리(-Xss, 기본 1MB 예약)를 씁니다.' });
	if (!d.hasOwnable && d.format === 'jstack' && d.threads.some((t) => t.frames.some((f) => f.locks.some((l) => l.kind === 'parking' && /Sync$/.test(l.cls) && !l.owner))))
		out.push({ level: 'info', title: 'ReentrantLock 소유자를 알 수 없음', body: 'jstack -l (또는 jcmd <pid> Thread.print -l) 로 받으면 "Locked ownable synchronizers" 가 찍혀 ReentrantLock 을 누가 쥐었는지, 그 데드락까지 찾을 수 있습니다.' });
	return out;
}
