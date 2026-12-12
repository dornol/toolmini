// Spring Boot 시작 로그 → 시작 단계(실행 → 설정 → 빈 정의 → 웹 서버 준비 → 데이터베이스 → 빈 만들기 → 웹 서버 시작 → 완료)별 판정과 진단.
// 로그에서 확인한 사실(facts)과 그로부터 추정한 원인(causes)을 나눠 돌려준다.
// "APPLICATION FAILED TO START" 블록(FailureAnalyzer)과 예외 원인 사슬을 함께 읽는다. Spring Boot 2.x·3.x·4.x 기본 콘솔 형식,
// 로깅 시스템이 뜨기 전 logback 기본 형식, 구조화 로그(JSON: logstash·ecs), docker compose·kubectl --timestamps 접두어를 읽는다.

import { parseTraces, causeChain, type Exc } from './jvmtrace';
import { javaOfMajor } from './javaver';

export type StageId = 'jvm' | 'config' | 'define' | 'webinit' | 'data' | 'beans' | 'webstart' | 'ready';
/** ok: 통과, fail: 실패, none: 로그에 흔적 없음(이 앱에 없거나 로그 수준 때문에 안 보임), unreached: 도달하지 못함, stopped: 여기서 로그가 끝남 */
export type Status = 'ok' | 'fail' | 'none' | 'unreached' | 'stopped';

export const STAGES: { id: StageId; label: string; desc: string }[] = [
	{ id: 'jvm', label: '실행', desc: 'JVM 시작, 메인 클래스 읽기, Spring Boot 버전' },
	{ id: 'config', label: '설정·프로필', desc: 'application.yml·환경 변수 읽기, 활성 프로필, 설정 값 바인딩' },
	{ id: 'define', label: '빈 정의', desc: '컴포넌트 스캔, 자동 설정, 리포지토리 찾기' },
	{ id: 'webinit', label: '웹 서버 준비', desc: '내장 웹 서버(Tomcat·Jetty·Undertow·Netty) 만들기, 포트·SSL 설정' },
	{ id: 'data', label: '데이터베이스', desc: '커넥션 풀, JPA·Hibernate, Flyway·Liquibase' },
	{ id: 'beans', label: '빈 만들기', desc: '빈 생성과 의존성 주입' },
	{ id: 'webstart', label: '웹 서버 시작', desc: '포트 열기' },
	{ id: 'ready', label: '시작 완료', desc: '"Started … in n seconds"' }
];
const ORDER = Object.fromEntries(STAGES.map((s, i) => [s.id, i])) as Record<StageId, number>;

export type Level = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE' | 'FATAL';

export type Line = {
	/** 1부터 */
	n: number;
	text: string;
	/** 로그 줄 머리를 읽은 경우 */
	level?: Level;
	/** 시각 (ms, 날짜가 없으면 그날 0시부터) */
	t?: number;
	thread?: string;
	logger?: string;
	/** 머리를 뺀 메시지 */
	msg?: string;
	stage?: StageId;
	/** 판정에 쓴 줄 */
	key?: boolean;
	/** 예외 스택·FailureAnalyzer 블록 등 앞 줄에 이어지는 줄 */
	cont?: boolean;
};

export type StageState = { id: StageId; status: Status; summary?: string; lines: number[]; t?: number };

export type Finding = {
	level: 'error' | 'warning' | 'info' | 'success';
	stage?: StageId;
	title: string;
	facts: string[];
	causes: string[];
	checks: { label: string; cmd: string }[];
	lines: number[];
	/** 함께 보면 좋은 다른 도구 */
	link?: { slug: string; label: string };
};

export type FailureReport = { description: string; action: string; line: number };

export type Gap = { from: number; to: number; ms: number };

export type Analysis = {
	lines: Line[];
	stages: StageState[];
	findings: Finding[];
	outcome: 'success' | 'fail' | 'stopped';
	where?: StageId;
	info: {
		app?: string;
		mainClass?: string;
		mainPackage?: string;
		boot?: string;
		java?: string;
		pid?: string;
		profiles?: string[];
		defaultProfile?: boolean;
		webServer?: string;
		ports?: string[];
		hibernate?: string;
		db?: string;
		startedIn?: number;
		processFor?: number;
		format?: string;
	};
	report?: FailureReport;
	/** 최상위 예외 (원인 사슬은 causeChain) */
	exception?: Exc;
	/** main 스레드에서 다음 줄까지 오래 걸린 곳 (큰 순) */
	gaps: Gap[];
};

// ── 줄 읽기 ──

const LV = '(ERROR|WARN|INFO|DEBUG|TRACE|FATAL)';
// Boot 3.x+: 2026-12-12T09:16:28.218Z  INFO 7 --- [demo] [           main] logger : msg   (앱 이름·상관 ID 괄호는 있을 수도 없을 수도)
// Boot 2.x:  2026-12-12 09:16:28.218  INFO 7 --- [           main] logger : msg
const BOOT_RE = new RegExp(`^(\\d{4}-\\d\\d-\\d\\d[T ]\\d\\d:\\d\\d:\\d\\d[.,]\\d{3,9}(?:Z|[+-]\\d\\d:?\\d\\d)?)\\s+${LV}\\s+(\\d+)\\s+---\\s+((?:\\[[^\\]]*\\]\\s*)+?)\\s*(\\S+)\\s+:\\s?(.*)$`);
// logback 기본 (로깅 시스템이 뜨기 전): 09:17:16.722 [main] ERROR org.x.Y -- msg  (logback 1.4 이전은 " - ")
const LOGBACK_RE = new RegExp(`^(\\d{4}-\\d\\d-\\d\\d[T ])?(\\d\\d:\\d\\d:\\d\\d[.,]\\d{3})\\s+\\[([^\\]]+)\\]\\s+${LV}\\s+(\\S+)\\s+--?\\s(.*)$`);
// 흔한 사용자 패턴: 2026-12-12 09:16:28.218 INFO [main] logger - msg  /  ... [main] INFO logger - msg
const CUSTOM_RE = new RegExp(`^(\\d{4}-\\d\\d-\\d\\d[T ]\\d\\d:\\d\\d:\\d\\d[.,]\\d{3}(?:Z|[+-]\\d\\d:?\\d\\d)?)\\s+(?:${LV}\\s+\\[([^\\]]+)\\]|\\[([^\\]]+)\\]\\s+${LV})\\s+(\\S+)\\s+[-:]\\s(.*)$`);

function parseTime(s: string): number | undefined {
	const iso = s.replace(' ', 'T').replace(',', '.');
	const withDate = /^\d{4}-/.test(iso);
	if (!withDate) {
		const m = /^(\d\d):(\d\d):(\d\d)\.(\d+)/.exec(iso);
		return m ? ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +m[4].slice(0, 3).padEnd(3, '0') : undefined;
	}
	// 소수점 아래 9자리(나노초)는 Date.parse 가 못 읽으므로 3자리로
	const norm = iso.replace(/(\.\d{3})\d+/, '$1');
	const t = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(norm) ? norm : norm + 'Z');
	return Number.isNaN(t) ? undefined : t;
}

/** 줄 앞에 붙는 docker compose(app-1  | ) · kubectl logs --timestamps 접두어 */
function stripPrefix(lines: string[]): string[] {
	const compose = /^[\w.-]+\s+\| ?/;
	const kubeTs = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z (?=\S|\s)/;
	const nonEmpty = lines.filter((l) => l.trim());
	const share = (re: RegExp) => nonEmpty.length > 0 && nonEmpty.filter((l) => re.test(l)).length / nonEmpty.length > 0.8;
	let out = lines;
	if (share(compose)) out = out.map((l) => l.replace(compose, ''));
	// kubectl 의 시각 뒤에 Spring 의 시각이 또 오면 앞의 것을 뗀다
	if (share(kubeTs) && out.filter((l) => /^\S+Z \d{4}-\d\d-\d\d[T ]/.test(l)).length > 0) out = out.map((l) => l.replace(kubeTs, ''));
	return out;
}

function parseJsonLine(l: string): Partial<Line> | undefined {
	if (!l.startsWith('{') || !l.endsWith('}')) return;
	let j: Record<string, unknown>;
	try {
		j = JSON.parse(l);
	} catch {
		return;
	}
	const g = (...ks: string[]) => {
		for (const k of ks) {
			const path = k.split('.');
			let v: unknown = j[k];
			if (v === undefined) {
				v = j;
				for (const p of path) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[p] : undefined;
			}
			if (v !== undefined && v !== null) return String(v);
		}
	};
	const msg = g('message', 'msg');
	if (msg === undefined) return;
	const ts = g('@timestamp', 'timestamp', 'time');
	const level = g('level', 'log.level', 'severity')?.toUpperCase();
	const err = g('error.stack_trace', 'stack_trace', 'exception');
	return {
		t: ts ? parseTime(ts) : undefined,
		level: level && /^(ERROR|WARN|INFO|DEBUG|TRACE|FATAL)$/.test(level) ? (level as Level) : level === 'WARNING' ? 'WARN' : undefined,
		thread: g('thread_name', 'process.thread.name', 'thread'),
		logger: g('logger_name', 'log.logger', 'logger'),
		msg: err ? `${msg}\n${err}` : msg
	};
}

type Parsed = { lines: Line[]; format?: string };

export function parseLines(text: string): Parsed {
	const raw = stripPrefix(text.replace(/\r\n?/g, '\n').replace(/\x1b\[[0-9;]*m/g, '').split('\n'));
	let format: string | undefined;
	const lines: Line[] = [];
	let json = false;
	for (let i = 0; i < raw.length; i++) {
		const text = raw[i];
		const l: Line = { n: i + 1, text };
		let m = BOOT_RE.exec(text);
		if (m) {
			const brackets = [...m[4].matchAll(/\[([^\]]*)\]/g)].map((x) => x[1]);
			// 상관 ID(트레이스) 괄호는 스레드 뒤에 온다: 긴 공백·16진수면 그 앞이 스레드
			let ti = brackets.length - 1;
			if (brackets.length >= 2 && (/^\s{20,}$/.test(brackets[ti]) || /^[0-9a-f]{16,}(-[0-9a-f]+)?$/.test(brackets[ti].trim()))) ti--;
			Object.assign(l, { t: parseTime(m[1]), level: m[2] as Level, thread: brackets[ti]?.trim(), logger: m[5], msg: m[6] });
			format ??= /T/.test(m[1]) ? 'Spring Boot 3.x+ 기본 형식' : 'Spring Boot 2.x 기본 형식';
		} else if ((m = LOGBACK_RE.exec(text))) {
			Object.assign(l, { t: parseTime((m[1] ?? '') + m[2]), level: m[4] as Level, thread: m[3], logger: m[5], msg: m[6] });
			format ??= 'logback 기본 형식';
		} else if ((m = CUSTOM_RE.exec(text))) {
			Object.assign(l, { t: parseTime(m[1]), level: (m[2] ?? m[5]) as Level, thread: m[3] ?? m[4], logger: m[6], msg: m[7] });
			format ??= '사용자 지정 형식';
		} else {
			const j = parseJsonLine(text.trim());
			if (j) {
				Object.assign(l, j);
				json = true;
				format ??= '구조화 로그 (JSON)';
			} else if (lines.some((p) => p.level)) l.cont = true;
		}
		lines.push(l);
	}
	// 구조화 로그는 스택이 메시지 안에 있으므로 줄로 풀어 둔다 (예외 읽기용 텍스트에서만)
	void json;
	return { lines, format };
}

/** 한 번에 여러 번 실행한 로그를 실행마다 나눈다 (배너나 "Starting … using Java" 가 다시 나오는 곳) */
export function splitRuns(text: string): string[] {
	const ls = text.replace(/\r\n?/g, '\n').split('\n');
	const starts: number[] = [];
	let lastBanner = -100;
	for (let i = 0; i < ls.length; i++) {
		if (/:: Spring Boot ::/.test(ls[i])) {
			// 배너 그림(글자·숫자 없는 줄 6개 정도)과 그 앞뒤 빈 줄부터
			let s = i;
			if (s > 0 && !ls[s - 1].trim()) s--;
			while (s > 0 && i - s < 9 && ls[s - 1].trim() && /^[^A-Za-z0-9]*$/.test(ls[s - 1])) s--;
			if (s < i - 1 && s > 0 && !ls[s - 1].trim()) s--;
			starts.push(s);
			lastBanner = i;
		} else if (/Starting \S+ (?:v\S+ )?using Java /.test(ls[i]) && i - lastBanner > 12) starts.push(i);
	}
	if (starts.length <= 1) return [text];
	const out: string[] = [];
	if (ls.slice(0, starts[0]).some((l) => l.trim())) starts[0] = 0;
	for (let k = 0; k < starts.length; k++) out.push(ls.slice(starts[k], starts[k + 1] ?? ls.length).join('\n'));
	return out;
}

// ── 분석 ──

const STAGE_MARKS: [StageId, RegExp][] = [
	['jvm', /:: Spring Boot ::|Starting \S+ .*using Java|Starting \S+ v?\S* ?on |Running with Spring Boot/],
	['config', /The following \d+ profiles? (?:is|are) active|No active profile set|Activated profiles|Loaded config file/],
	['define', /Bootstrapping Spring Data|Finished Spring Data repository scanning|Multiple Spring Data modules found/],
	['webinit', /(Tomcat|Jetty|Undertow) initialized with port|Starting service \[Tomcat\]|Starting Servlet engine|Root WebApplicationContext: initialization completed|Initializing Spring embedded WebApplicationContext/],
	['data', /HikariPool-\d+ - (Starting|Start completed|Added connection)|HHH0+\d+|Initialized JPA EntityManagerFactory|Flyway|Liquibase|Successfully (applied|validated) \d+ migration|Database: jdbc:|Database info:|Hibernate ORM core version/],
	['beans', /Exposing \d+ endpoints?|LiveReload server|Will secure any request|Using generated security password|Adding welcome page|Initialized .*Scheduler|ThreadPoolTaskScheduler/],
	['webstart', /(Tomcat|Jetty|Undertow|Netty) started on port|Started (ServerConnector|o\.s\.b\.w\.e)/],
	['ready', /Started \S+ in [\d.]+ seconds/]
];

const has = (s: string, re: RegExp) => re.test(s);

export function analyze(text: string): Analysis {
	const { lines, format } = parseLines(text);
	const info: Analysis['info'] = { format };
	const stages: StageState[] = STAGES.map((s) => ({ id: s.id, status: 'none', lines: [] }));
	const st = (id: StageId) => stages[ORDER[id]];
	const findings: Finding[] = [];
	const mark = (n: number, id?: StageId) => {
		const l = lines[n - 1];
		l.key = true;
		if (id && !l.stage) l.stage = id;
	};

	// 단계 흔적
	for (const l of lines) {
		if (l.cont) continue;
		const s = l.msg ?? l.text;
		for (const [id, re] of STAGE_MARKS) {
			if (re.test(s)) {
				l.stage = id;
				l.key = true;
				const ss = st(id);
				ss.lines.push(l.n);
				if (ss.t === undefined && l.t !== undefined) ss.t = l.t;
				break;
			}
		}
		let m: RegExpExecArray | null;
		if ((m = /:: Spring Boot ::\s*\(v?([^)]+)\)/.exec(s))) info.boot = m[1];
		if ((m = /Starting (\S+?)(?: v(\S+))? (?:using Java ([\d.]+)(?:[^ ]*)? )?(?:on \S+ )?with PID (\d+)/.exec(s))) {
			info.mainClass = m[1];
			info.java ??= m[3];
			info.pid = m[4];
			// 로거 이름이 줄지 않았으면 메인 클래스의 패키지
			if (l.logger && /\.[A-Z]\w*$/.test(l.logger) && !/(^|\.)\w\./.test(l.logger)) info.mainPackage = l.logger.slice(0, l.logger.lastIndexOf('.'));
		}
		if ((m = /Running with Spring Boot v([\w.-]+), Spring v/.exec(s))) info.boot ??= m[1];
		if ((m = /The following \d+ profiles? (?:is|are) active: (.+)$/.exec(s))) info.profiles = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
		if (/No active profile set/.test(s)) {
			info.profiles = [];
			info.defaultProfile = true;
		}
		if ((m = /(Tomcat|Jetty|Undertow|Netty) (?:initialized|started) (?:with|on) port[s(]*:? ?(\d+)/.exec(s))) {
			info.webServer ??= m[1];
			info.ports = [...new Set([...(info.ports ?? []), m[2]])];
		}
		if ((m = /Starting Servlet engine: \[(Apache Tomcat\/[\d.]+)\]/.exec(s))) info.webServer = m[1];
		if ((m = /Hibernate ORM core version ([\w.]+)/.exec(s))) info.hibernate = m[1];
		if ((m = /Added connection \S+: url=(jdbc:[^ ]+)/.exec(s))) info.db = m[1];
		if ((m = /Started (\S+) in ([\d.]+) seconds(?: \((?:process|JVM) running for ([\d.]+)\))?/.exec(s))) {
			info.app ??= m[1];
			info.startedIn = +m[2];
			if (m[3]) info.processFor = +m[3];
		}
		if (!info.app && l.logger && (m = /--- \[([^\]]+)\] \[/.exec(l.text)) && !/^\s*$/.test(m[1])) info.app = m[1].trim();
	}

	// FailureAnalyzer 블록
	let report: FailureReport | undefined;
	const fIdx = lines.findIndex((l) => /^\*{10,}$/.test(l.text.trim()) && /APPLICATION FAILED TO START/.test(lines[l.n]?.text ?? ''));
	if (fIdx >= 0) {
		let i = fIdx + 3;
		let section: 'none' | 'desc' | 'action' = 'none';
		const desc: string[] = [];
		const action: string[] = [];
		for (; i < lines.length; i++) {
			const l = lines[i];
			if (!l.cont && l.level) break;
			l.cont = true;
			l.key = true;
			const t = l.text;
			if (/^Description:\s*$/.test(t)) section = 'desc';
			else if (/^Action:\s*$/.test(t)) section = 'action';
			else if (section === 'desc') desc.push(t);
			else if (section === 'action') action.push(t);
		}
		for (let k = fIdx; k < fIdx + 3 && k < lines.length; k++) lines[k].key = true;
		const trim = (a: string[]) => a.join('\n').replace(/^\n+|\s+$/g, '');
		report = { description: trim(desc), action: trim(action), line: fIdx + 1 };
	}

	// 예외 (머리줄이 없는 줄들만 모아 읽되 줄 번호를 지키기 위해 원문 전체를 넘긴다). 구조화 로그는 메시지 속 스택을 펼친다
	const traceText = lines.map((l) => (l.msg !== undefined && l.msg.includes('\n') ? l.msg : l.cont || !l.level ? l.text : (l.msg ?? l.text))).join('\n');
	const excs = parseTraces(traceText);
	// 시작 실패 예외: "Application run failed" 다음, 없으면 가장 마지막 최상위 예외
	const runFailed = lines.find((l) => /Application run failed|Error starting ApplicationContext|Exception in thread "main"/.test(l.msg ?? l.text));
	let exception: Exc | undefined;
	if (excs.length) {
		exception = (runFailed ? excs.find((e) => e.lineNo + 1 >= runFailed.n) : undefined) ?? excs.at(-1);
		// 구조화 로그면 lineNo 가 펼친 줄 기준이라 어긋날 수 있다: 범위만 확인
	}
	const cancelLine = lines.find((l) => /Exception encountered during context initialization - cancelling refresh attempt: /.test(l.msg ?? ''));
	const chainText = [
		// 시작 실패 예외만이 아니라 앞서 WARN·ERROR 로 찍힌 예외(Hibernate 의 접속 실패 등)의 원인도 함께 본다
		...[...(exception ? [exception] : []), ...excs.filter((e) => e !== exception)].flatMap((e) => causeChain(e).map((c) => `${c.type}: ${c.message}`)),
		cancelLine?.msg ?? '',
		report?.description ?? ''
	].join('\n');
	const all = chainText;

	if (runFailed) mark(runFailed.n);
	if (cancelLine) mark(cancelLine.n);

	const started = st('ready').lines.length > 0;
	const lineOf = (re: RegExp) => lines.find((l) => re.test(l.text))?.n;

	// ── 실패 분류 ──
	type Rule = { stage: StageId; test: () => Finding | undefined };
	const F = (stage: StageId, title: string, facts: string[], causes: string[], checks: Finding['checks'] = [], ls: (number | undefined)[] = [], link?: Finding['link']): Finding => ({
		level: 'error',
		stage,
		title,
		facts,
		causes,
		checks,
		lines: ls.filter((x): x is number => !!x),
		link
	});
	const repLine = report?.line;
	const desc = report?.description ?? '';
	const profilesFact = () =>
		info.profiles === undefined ? [] : info.profiles.length ? [`활성 프로필: ${info.profiles.join(', ')}`] : ['활성 프로필이 없습니다 (default 프로필로 실행)'];

	const rules: Rule[] = [
		{
			stage: 'jvm',
			test: () => {
				const m = /UnsupportedClassVersionError: (\S+) has been compiled by a more recent version of the Java Runtime \(class file version ([\d.]+)\), this version of the Java Runtime only recognizes class file versions up to ([\d.]+)/.exec(text);
				if (!m) return;
				const need = javaOfMajor(parseInt(m[2])), have = javaOfMajor(parseInt(m[3]));
				return F(
					'jvm',
					`실행한 Java(${have})가 너무 낮습니다: ${need} 이상이 필요합니다`,
					[`${m[1].replace(/\//g, '.')} 는 class 파일 버전 ${m[2]} (${need}) 로 컴파일됨`, `실행한 JVM 은 ${m[3]} (${have}) 까지만 읽음`],
					[
						`빌드한 JDK 보다 낮은 Java 로 실행했습니다. ${/springframework\/boot\/loader/.test(m[1]) ? 'Spring Boot 3.x 이상은 Java 17 이 필요합니다. ' : ''}서버·컨테이너의 java 가 PATH·JAVA_HOME 에서 다른 버전을 가리키는지 확인하세요`,
						'Dockerfile 의 베이스 이미지(eclipse-temurin:8 등)가 빌드 JDK 보다 낮은 경우',
						'낮은 Java 에서 돌려야 한다면 빌드의 targetCompatibility·options.release(Gradle) / maven.compiler.release(Maven) 를 낮춰야 합니다 (라이브러리도 그 버전을 지원해야 함)'
					],
					[
						{ label: '실행하는 java 버전', cmd: 'java -version' },
						{ label: 'jar 안 클래스의 버전 (major 61 = Java 17)', cmd: `javap -v -cp app.jar ${m[1].replace(/\//g, '.')} | grep major` }
					],
					[lineOf(/UnsupportedClassVersionError/)],
					{ slug: 'jar', label: 'JAR 검사로 필요한 Java 보기' }
				);
			}
		},
		{
			stage: 'jvm',
			test: () => {
				const m = /java\.lang\.OutOfMemoryError: ([^\n]+)/.exec(text);
				if (!m) return;
				return F('jvm', `시작 중 메모리 부족: ${m[1]}`, [`OutOfMemoryError: ${m[1]}`], [
					/Metaspace/.test(m[1]) ? '-XX:MaxMetaspaceSize 가 너무 작습니다 (클래스가 많은 앱은 256m 이상 필요할 수 있음)' : '힙(-Xmx 또는 컨테이너 메모리 × MaxRAMPercentage)이 너무 작습니다',
					'컨테이너 메모리 제한이 작으면 JVM 기본 힙이 제한의 1/4 뿐입니다'
				], [{ label: 'JVM 이 정한 힙 크기', cmd: 'java -XX:+PrintFlagsFinal -version | grep -E "MaxHeapSize|MaxRAMPercentage"' }], [lineOf(/OutOfMemoryError/)], { slug: 'docker', label: '컨테이너 JVM 메모리 계산' });
			}
		},
		{
			stage: 'config',
			test: () => {
				const m = /Config data resource '([^']+)' via location '([^']+)' does not exist/.exec(all) ?? /ConfigDataLocationNotFoundException: Config data location '([^']+)'() cannot be found/.exec(all);
				if (!m) return;
				return F('config', '가져오려는 설정 파일이 없습니다', [`spring.config.import·spring.config.location 의 '${m[2] || m[1]}' 가 없음`], [
					'경로가 틀렸거나, 실행하는 곳(작업 디렉터리)이 달라 상대 경로가 어긋났습니다',
					'컨테이너·서버에 그 파일을 마운트·복사하지 않았습니다',
					`없어도 되는 파일이면 'optional:${m[2] || m[1]}' 처럼 optional: 을 붙이면 넘어갑니다`
				], [{ label: '파일이 있는지', cmd: `ls -l ${(m[2] || m[1]).replace(/^(optional:)?(file:|classpath:)?/, '')}` }], [repLine]);
			}
		},
		{
			stage: 'config',
			test: () => {
				const m = /(while (?:parsing|scanning) [^\n]+|mapping values are not allowed here|found character '\\t' that cannot start any token|found undefined tag handle|expected <block end>, but found [^\n]+|could not find expected ':')/.exec(text);
				const loc = /in '(?:reader|[^']+)', line (\d+), column (\d+)/g;
				if (!m && !/MalformedInputException: Input length/.test(text)) return;
				if (!m) {
					return F('config', '설정 파일을 읽지 못했습니다: 글자 인코딩', ['MalformedInputException: 설정 파일이 UTF-8 이 아닙니다'], ['application.yml·properties 를 CP949(MS949)·EUC-KR 로 저장했습니다 (윈도 메모장·IDE 설정)', 'Spring Boot 는 .yml·.properties 를 UTF-8 로 읽습니다 (2.x 의 .properties 는 ISO-8859-1)'], [{ label: '파일 인코딩 확인', cmd: 'file -I src/main/resources/application*.yml' }], [lineOf(/MalformedInputException/)], { slug: 'mojibake', label: '깨진 한글 복구' });
				}
				const locs = [...text.matchAll(loc)].map((x) => `${x[1]}번 줄 ${x[2]}번째 칸`);
				const src = /Failed to load property source from location '([^']+)'/.exec(text)?.[1] ?? /(?:location|resource) \[?'?([^'\]\s]+\.ya?ml)/.exec(text)?.[1];
				return F('config', 'YAML 설정 파일 문법 오류', [`YAML 오류: ${m[1]}`, ...(src ? [`파일: ${src}`] : []), ...(locs.length ? [`위치: ${locs.join(', ')}`] : [])], [
					'들여쓰기가 맞지 않습니다 (같은 단계의 키는 같은 칸에서 시작해야 하고, 탭은 쓸 수 없음)',
					'값에 : 나 # 가 들어 있으면 따옴표로 감싸야 합니다',
					'키 이름 뒤 : 다음에 공백이 빠졌습니다'
				], [], [lineOf(/while (parsing|scanning)|mapping values|found character/)], { slug: 'yaml', label: 'YAML 변환기로 문법 확인' });
			}
		},
		{
			stage: 'config',
			test: () => {
				const m = /Could not resolve placeholder '([^']+)' in value "([^"]*)"/.exec(all) ?? /Could not resolve placeholder '([^']+)' in (?:string )?value "([^"]*)"/.exec(text);
				if (!m) return;
				const key = m[1];
				const env = key.replace(/[.-]/g, '_').replace(/\[(\d+)\]/g, '_$1_').toUpperCase();
				return F('config', `설정 값 '${key}' 가 없습니다`, [`\${${key}} 를 채울 값이 어느 설정에도 없음 (값: "${m[2]}")`, ...profilesFact()], [
					'그 값을 넣은 프로필(application-prod.yml 등)이 활성화되지 않았습니다',
					`환경 변수로 넣었다면 이름이 ${env} 인지 확인하세요 (점·하이픈 → 밑줄, 대문자)`,
					'키 이름 오타나 YAML 들여쓰기 때문에 다른 키로 읽혔습니다',
					`없어도 되는 값이면 \${${key}:기본값} 처럼 기본값을 주세요`
				], [{ label: '실행할 때 값 넣기', cmd: `java -jar app.jar --${key}=...` }, { label: '환경 변수로', cmd: `export ${env}=...` }], [lineOf(/Could not resolve placeholder/)]);
			}
		},
		{
			stage: 'config',
			test: () => {
				const m = /Failed to bind properties under '([^']*)' to ([^\s:]+):?/.exec(desc) ?? /Binding to target ([^\s]+) failed:/.exec(desc);
				if (!m) return;
				const prop = /Property: (\S+)/.exec(desc)?.[1];
				const value = /Value: (.*)/.exec(desc)?.[1];
				const origin = /Origin: (.*)/.exec(desc)?.[1];
				const reason = /Reason: (.*)/.exec(desc)?.[1] ?? '';
				const validation = /^Binding to target/.test(m[0]) || /must not|must be|size must|should not/.test(reason);
				const causes: string[] = [];
				if (validation) causes.push('@Validated 설정 클래스의 검증 규칙(@NotBlank·@Min 등)에 걸렸습니다. 값을 넣지 않았거나 비어 있습니다');
				if (/failed to convert java\.lang\.String to (\S+)/.test(reason)) {
					const to = /to (\S+?)(?: \(|$)/.exec(reason.slice(reason.indexOf('failed to convert')))?.[1] ?? '';
					causes.push(`문자열을 ${to.replace(/^java\.(lang|time|util)\./, '')} 로 바꾸지 못했습니다. 값의 형식을 확인하세요 (Duration 은 10s·500ms, DataSize 는 10MB 처럼)`);
				}
				if (/No enum constant|failed to convert .* to .*Enum/i.test(reason)) causes.push('enum 값이 아닙니다. 대소문자·밑줄을 확인하세요');
				causes.push('값을 넣은 곳(Origin)이 예상과 다르다면, 같은 키를 덮어쓰는 다른 설정(환경 변수·프로필 파일·명령줄)이 있는지 보세요');
				return F('config', `설정 값 바인딩 실패: ${prop ?? m[1]}`, [`대상: ${m[2] ?? m[1]}`, ...(prop ? [`속성: ${prop}`] : []), ...(value !== undefined ? [`값: ${value}`] : []), ...(origin ? [`넣은 곳: ${origin}`] : []), ...(reason ? [`이유: ${reason}`] : [])], causes, [], [repLine]);
			}
		},
		{
			stage: 'data',
			test: () => {
				if (!/Failed to configure a DataSource: 'url' attribute is not specified/.test(desc)) return;
				const reason = /Reason: (.*)/.exec(desc)?.[1];
				const noProfile = /no profiles are currently active/.test(report!.action);
				return F('data', 'DataSource 를 만들 수 없습니다: spring.datasource.url 이 없습니다', [`spring.datasource.url 설정이 없고 내장 DB(H2·HSQL·Derby)도 클래스패스에 없음`, ...(reason ? [`이유: ${reason}`] : []), ...profilesFact()], [
					...(noProfile ? ['DB 설정을 넣은 프로필(application-dev.yml 등)을 켜지 않았습니다: --spring.profiles.active=dev'] : []),
					'YAML 들여쓰기가 틀려 spring.datasource.url 로 읽히지 않았습니다 (datasource 가 spring 아래에 있는지)',
					'환경 변수 SPRING_DATASOURCE_URL 이 컨테이너에 전달되지 않았습니다',
					'DB 가 필요 없는 앱인데 spring-boot-starter-data-jpa·jdbc 가 들어 있다면 의존성을 빼거나 @SpringBootApplication(exclude = DataSourceAutoConfiguration.class)'
				], [{ label: '실행할 때 넣어 보기', cmd: 'java -jar app.jar --spring.datasource.url=jdbc:postgresql://localhost:5432/app' }], [repLine]);
			}
		},
		{
			stage: 'data',
			test: () => {
				const pats: [RegExp, string][] = [
					[/password authentication failed for user "([^"]+)"/, 'PostgreSQL'],
					[/Access denied for user '([^']+)'@'([^']+)' \(using password: (YES|NO)\)/, 'MySQL·MariaDB'],
					[/ORA-01017[^\n]*/, 'Oracle'],
					[/Login failed for user '([^']+)'/, 'SQL Server']
				];
				for (const [re, db] of pats) {
					const m = re.exec(all) ?? re.exec(text);
					if (!m) continue;
					const nopw = m[3] === 'NO';
					return F('data', `데이터베이스 로그인 실패 (${db})`, [`DB 서버가 응답했고 계정 인증을 거부함: ${m[0]}`, ...(info.db ? [`접속 주소: ${info.db}`] : []), '네트워크·포트 문제는 아닙니다'], [
						...(nopw ? ['비밀번호를 보내지 않았습니다 (using password: NO): spring.datasource.password 가 비어 있음'] : ['spring.datasource.username·password 가 틀렸습니다']),
						'비밀번호를 환경 변수·Secret 으로 넣었다면 값이 전달되지 않았거나 앞뒤 공백·따옴표가 섞였습니다',
						'Jasypt ENC(...) 값이면 복호화 키가 달라 다른 값으로 풀렸습니다',
						db === 'MySQL·MariaDB' ? `'${m[1]}'@'${m[2]}' 처럼 접속한 호스트로 계정이 만들어져 있지 않습니다 (GRANT 확인)` : db === 'PostgreSQL' ? 'pg_hba.conf 의 인증 방식(scram-sha-256·md5)과 비밀번호 저장 방식이 맞지 않습니다 (오래된 드라이버)' : ''
					].filter(Boolean), [], [lineOf(re)], { slug: 'jasypt', label: 'Jasypt 값 풀어 보기' });
				}
			}
		},
		{
			stage: 'data',
			test: () => {
				const m = /database "([^"]+)" does not exist/.exec(all) ?? /Unknown database '([^']+)'/.exec(all) ?? /(ORA-12514)[^\n]*/.exec(all) ?? /Cannot open database "([^"]+)"/.exec(all);
				if (!m) return;
				return F('data', `데이터베이스 '${m[1]}' 가 없습니다`, [`DB 서버에 접속은 됐고, 그 이름의 데이터베이스(스키마·서비스)가 없음: ${m[0]}`], ['spring.datasource.url 의 DB 이름 오타', '아직 DB 를 만들지 않았습니다 (CREATE DATABASE)', '다른 DB 서버(개발·운영)에 접속했습니다'], [], [lineOf(/does not exist|Unknown database|ORA-12514|Cannot open database/)]);
			}
		},
		{
			stage: 'data',
			test: () => {
				const pats: [RegExp, string][] = [
					[/Connection to ([^\s]+) refused/, 'refused'],
					[/Communications link failure/, 'mysql'],
					[/The TCP\/IP connection to the host ([^,]+), port (\d+) has failed/, 'mssql'],
					[/IO Error: The Network Adapter could not establish the connection|ORA-12541|ORA-17002/, 'oracle'],
					[/java\.net\.UnknownHostException: ([^\s]+)/, 'dns'],
					[/java\.net\.(?:Connect|SocketTimeout)Exception: (?:Connection timed out|Connect timed out|connect timed out)/, 'timeout']
				];
				for (const [re, kind] of pats) {
					const m = re.exec(all) ?? re.exec(text);
					if (!m) continue;
					const target = kind === 'refused' ? m[1] : kind === 'mssql' ? `${m[1]}:${m[2]}` : (/jdbc:[^\s'"]+/.exec(text)?.[0] ?? info.db);
					const causes =
						kind === 'dns'
							? ['DB 호스트 이름을 찾지 못했습니다: 오타, 또는 컨테이너 안에서 다른 컨테이너 이름(docker compose 서비스 이름)을 쓰지 않음']
							: kind === 'timeout'
								? ['방화벽·보안 그룹이 DB 포트를 막아 응답이 없습니다', 'DB 주소가 사설 IP 인데 다른 네트워크에서 실행했습니다']
								: [
										'DB 가 아직 뜨지 않았거나 그 포트에서 듣고 있지 않습니다',
										'컨테이너 안에서 localhost 는 자기 자신입니다: 다른 컨테이너의 DB 는 서비스 이름으로, 호스트의 DB 는 host.docker.internal 로',
										'docker compose 에서 DB 보다 앱이 먼저 떴습니다: depends_on 에 condition: service_healthy',
										'포트 번호가 틀렸습니다 (PostgreSQL 5432, MySQL 3306, Oracle 1521, SQL Server 1433)'
									];
					return F('data', kind === 'dns' ? 'DB 호스트 이름을 찾지 못했습니다' : 'DB 서버에 연결하지 못했습니다', [`${m[0]}`, ...(target ? [`접속하려던 곳: ${target}`] : []), '계정·비밀번호 문제는 아닙니다 (로그인 전에 실패)'], causes, [
						{ label: '포트가 열려 있는지 (앱이 도는 곳에서)', cmd: `nc -vz ${(target ?? 'db-host:5432').replace(/^jdbc:\w+:(\/\/)?(@)?/, '').replace(/[/?;].*$/, '').replace(':', ' ')}` }
					], [lineOf(re)]);
				}
			}
		},
		{
			stage: 'data',
			test: () => {
				const m = /Schema-validation: (missing table \[([^\]]+)\]|missing column \[([^\]]+)\] in table \[([^\]]+)\]|wrong column type encountered in column \[([^\]]+)\] in table \[([^\]]+)\]; found \[([^\]]+)[^\]]*\], but expecting \[([^\]]+)[^\]]*\])/.exec(all);
				if (!m) return;
				return F('data', 'JPA 엔티티와 DB 테이블이 맞지 않습니다 (ddl-auto=validate)', [`Hibernate 스키마 검증 실패: ${m[1]}`], [
					m[2] ? `테이블 ${m[2]} 가 없습니다: 마이그레이션(Flyway·Liquibase)을 아직 돌리지 않았거나 다른 스키마·DB 에 접속했습니다` : m[3] ? `컬럼 ${m[3]} 이 없습니다: 엔티티에 필드를 추가하고 마이그레이션을 만들지 않았습니다` : `컬럼 ${m[5]} 의 타입이 다릅니다 (DB ${m[7]}, 엔티티 ${m[8]}): @Column(columnDefinition) 이나 마이그레이션으로 맞추세요`,
					'이름 규칙: Spring Boot 는 camelCase 필드를 snake_case 컬럼으로 바꿉니다 (CamelCaseToUnderscoresNamingStrategy)',
					'스키마가 여럿이면 spring.jpa.properties.hibernate.default_schema 를 확인하세요'
				], [], [lineOf(/Schema-validation/)]);
			}
		},
		{
			stage: 'data',
			test: () => {
				const m = /(Validate failed: Migrations have failed validation|Migration checksum mismatch for migration version ([\w.]+)|Detected failed migration to version ([\w.]+)|Found non-empty schema\(s\) [^\n]+ but no schema history table|Detected resolved migration not applied to database: ([\w.]+)|Validation Failed:[^\n]*checksum)/.exec(all + '\n' + text);
				if (!m) return;
				const isLb = /Validation Failed/.test(m[1]);
				const causes = /checksum/i.test(m[1])
					? ['이미 적용한 마이그레이션 파일을 고쳤습니다. 적용한 파일은 고치지 말고 새 버전 파일을 만드세요', '줄바꿈(CRLF↔LF)·인코딩만 바뀌어도 체크섬이 달라집니다', '정말 고쳐야 했다면 flyway repair 로 기록을 맞춥니다 (운영 DB 는 신중히)']
					: /failed migration/.test(m[1])
						? ['이전 실행에서 마이그레이션이 중간에 실패해 기록이 남았습니다. DB 를 손으로 고친 뒤 flyway repair']
						: /non-empty schema/.test(m[1])
							? ['기존 DB 에 처음 Flyway 를 붙였습니다: spring.flyway.baseline-on-migrate=true']
							: /not applied/.test(m[1])
								? ['더 높은 버전이 이미 적용된 뒤에 낮은 버전 파일이 추가됐습니다 (브랜치 병합): spring.flyway.out-of-order=true 또는 버전 번호 바꾸기']
								: ['마이그레이션 파일과 DB 의 기록(flyway_schema_history)이 다릅니다'];
				return F('data', `${isLb ? 'Liquibase' : 'Flyway'} 마이그레이션 검증 실패`, [m[0]], causes, [{ label: '적용 기록 보기', cmd: isLb ? 'SELECT id, filename, md5sum FROM databasechangelog ORDER BY orderexecuted;' : 'SELECT version, description, checksum, success FROM flyway_schema_history ORDER BY installed_rank;' }], [lineOf(/Validate failed|checksum mismatch|failed migration|non-empty schema|not applied to database|Validation Failed/)]);
			}
		},
		{
			stage: 'data',
			test: () => {
				if (!/Unable to determine Dialect without JDBC metadata|Access to DialectResolutionInfo cannot be null/.test(all)) return;
				return F('data', 'Hibernate 가 DB 종류를 알아내지 못했습니다', ['Hibernate 가 DB 에 붙어 종류(Dialect)를 알아내려다 실패'], ['대개 DB 접속 자체가 실패한 결과입니다. 바로 위의 접속 오류(Connection refused·로그인 실패)를 먼저 보세요', 'spring.datasource.url 이 비었거나 드라이버가 없습니다'], [], [lineOf(/Unable to determine Dialect|DialectResolutionInfo/)]);
			}
		},
		{
			stage: 'webinit',
			test: () => {
				const m = /Could not load store from '([^']+)'|Unable to create key store|keystore password was incorrect|Alias name \[?([^\]\s]+)\]? does not identify a key entry|(?:Keystore|Key store) was tampered with, or password was incorrect|SSL bundle name '([^']+)' cannot be found/.exec(all + '\n' + text);
				if (!m) return;
				const wrongPw = /password/.test(m[0]);
				return F('webinit', 'HTTPS(SSL) 키스토어를 읽지 못해 웹 서버를 만들지 못했습니다', [m[0], ...(/FileNotFoundException: ([^\n]+)/.exec(text) ? [/FileNotFoundException: ([^\n]+)/.exec(text)![1]] : [])], wrongPw
					? ['server.ssl.key-store-password 가 틀렸습니다', 'PKCS12 의 키 비밀번호와 저장소 비밀번호가 다릅니다 (key-password)']
					: ['server.ssl.key-store 경로가 틀렸습니다: classpath: 는 jar 안 (src/main/resources), file: 은 서버의 파일', '키스토어를 컨테이너·서버에 복사·마운트하지 않았습니다', 'key-alias 가 키 항목이 아닌 인증서 항목을 가리킵니다'], [{ label: '키스토어 항목 보기', cmd: 'keytool -list -v -keystore keystore.p12' }], [lineOf(/Could not load store|key store|keystore|Alias name/i)], { slug: 'keystore', label: '키스토어 열어 보기' });
			}
		},
		{
			stage: 'webstart',
			test: () => {
				const m = /Web server failed to start\. Port (\d+) was already in use/.exec(desc) ?? /(?:Address already in use|BindException)[^\n]*?(?::(\d+))?/.exec(all);
				if (!m) return;
				const port = m[1] ?? info.ports?.[0] ?? '8080';
				return F('webstart', `포트 ${port} 를 이미 다른 프로세스가 쓰고 있습니다`, [`웹 서버가 포트 ${port} 를 열지 못함 (이미 사용 중)`, '앱 설정·빈 생성은 모두 끝난 뒤의 실패입니다'], [
					'같은 앱이 이미 떠 있습니다 (IDE 에서 한 번 더 실행, 이전 프로세스가 안 죽음)',
					'다른 프로그램이 그 포트를 씁니다',
					'다른 포트로 띄우려면 --server.port=8081, 테스트라면 server.port=0 (빈 포트)'
				], [
					{ label: '그 포트를 쓰는 프로세스 (macOS·리눅스)', cmd: `lsof -nP -iTCP:${port} -sTCP:LISTEN` },
					{ label: '리눅스', cmd: `ss -ltnp 'sport = :${port}'` },
					{ label: '윈도', cmd: `netstat -ano | findstr :${port}` }
				], [repLine]);
			}
		},
		{
			stage: 'webinit',
			test: () => {
				if (!/Unable to start ServletWebServerApplicationContext due to missing ServletWebServerFactory bean|Unable to start ReactiveWebApplicationContext due to missing ReactiveWebServerFactory bean/.test(all)) return;
				return F('webinit', '내장 웹 서버가 없습니다', ['웹 애플리케이션으로 뜨려는데 ServletWebServerFactory(Tomcat 등) 빈이 없음'], ['spring-boot-starter-web(또는 webflux)이 없거나 spring-boot-starter-tomcat 을 exclude 했습니다', 'WAR 로 외부 Tomcat 에 배포하려는 것이면 SpringBootServletInitializer 를 상속하고 tomcat 을 providedRuntime 으로', '웹 서버가 필요 없는 배치·CLI 앱이면 spring.main.web-application-type=none'], [], [lineOf(/missing (Servlet|Reactive)WebServerFactory/)]);
			}
		},
		{
			stage: 'beans',
			test: () => {
				const m = /The dependencies of some of the beans in the application context form a cycle:/.exec(desc);
				const m2 = !m && /Requested bean is currently in creation: Is there an unresolvable circular reference/.exec(all);
				if (!m && !m2) return;
				const beans = [...desc.matchAll(/^[|↑↓\s]*\|\s+(\S+)(?: \(field ([^)]+)\)| defined in (.+))?$/gm)].map((x) => ({ name: x[1], how: x[2] ? `필드 ${x[2]}` : x[3] ? x[3].replace(/^URL \[jar:nested:[^!]*!\/BOOT-INF\/classes\/!\/|^class path resource \[|^file \[/, '').replace(/\]$/, '') : '' }));
				const names = beans.map((b) => b.name);
				return F('beans', `빈 순환 참조: ${names.length ? names.join(' → ') + ' → ' + names[0] : '서로를 주입받는 빈'}`, [
					names.length ? `${names.length}개 빈이 서로를 주입받아 어느 것도 먼저 만들 수 없음` : 'Requested bean is currently in creation',
					...beans.map((b) => `${b.name}${b.how ? ` (${b.how})` : ''}`),
					'Spring Boot 2.6 부터 순환 참조를 기본으로 막습니다'
				], [
					'서로를 부르는 두 서비스의 공통 로직을 세 번째 빈으로 빼는 것이 가장 깔끔합니다',
					'한쪽이 다른 쪽을 부르는 대신 이벤트(ApplicationEventPublisher)로 알리게 바꿉니다',
					'당장 급하면 한쪽 생성자 파라미터에 @Lazy 를 붙입니다',
					'Boot 2.5 이하에서 올리다 생긴 것이면 원래 있던 순환입니다. spring.main.allow-circular-references=true 는 마지막 수단입니다'
				], [], [repLine ?? lineOf(/circular reference/)]);
			}
		},
		{
			stage: 'beans',
			test: () => {
				const m = /(?:Parameter (\d+) of (constructor|method (\S+)) in (\S+)|Field (\S+) in (\S+)|A component) required a bean (?:of type '([^']+)'|named '([^']+)') that could not be found/.exec(desc || all);
				if (!m) return;
				const type = m[7] ?? m[8];
				const who = m[4] ?? m[6] ?? '';
				const facts = [`${who ? `${who.replace(/^.*\./, '')} ${m[5] ? `필드 ${m[5]}` : m[2] === 'constructor' ? `생성자 ${+m[1] + 1}번째 파라미터` : `메서드 ${m[3]} 의 ${+m[1] + 1}번째 파라미터`}` : '어떤 컴포넌트'}가 ${m[8] ? `이름이 '${type}' 인 빈` : `${type} 타입 빈`}을 원하는데 없음`];
				// 조건 평가 보고 (The following candidates were found but could not be injected / Bean method ... not loaded because ...)
				const cond = [...desc.matchAll(/^\s*- (Bean method '[^']+' in '[^']+' not loaded because [^\n]+|User-defined bean[^\n]*|[^\n]+ not loaded because [^\n]+)$/gm)].map((x) => x[1]);
				facts.push(...cond.slice(0, 5), ...profilesFact());
				const causes: string[] = [];
				const known = knownBeanHint(type);
				if (known) causes.push(known);
				const pkg = type.includes('.') ? type.slice(0, type.lastIndexOf('.')).replace(/\$.*$/, '') : '';
				const appType = pkg && !/^(org\.springframework|java|jakarta|javax|com\.fasterxml|io\.micrometer|org\.hibernate|tools\.jackson)\b/.test(pkg);
				if (appType && info.mainPackage && !pkg.startsWith(info.mainPackage)) causes.push(`${type} 의 패키지(${pkg})가 @SpringBootApplication 클래스 패키지(${info.mainPackage}) 밖에 있어 컴포넌트 스캔되지 않습니다: 패키지를 옮기거나 @ComponentScan·@EnableJpaRepositories(basePackages=…)`);
				if (appType) {
					causes.push('구현 클래스에 @Component·@Service·@Repository 를 붙이지 않았습니다 (인터페이스 자체에는 붙여도 소용없음)');
					causes.push('구현 클래스가 @SpringBootApplication 패키지 아래에 없어 스캔되지 않습니다');
					if (info.profiles !== undefined) causes.push('구현에 @Profile·@ConditionalOnProperty 가 붙어 있는데 지금 프로필·설정에서는 꺼졌습니다');
				}
				if (/Repository$/.test(type)) causes.push('Spring Data 리포지토리라면 JPA 스타터가 있는지, 엔티티·리포지토리가 스캔 범위에 있는지');
				if (!causes.length) causes.push('그 빈을 만드는 자동 설정의 조건(의존성·설정 값)이 맞지 않았습니다. --debug 로 실행하면 조건 평가 보고서가 나옵니다');
				return F('beans', `필요한 빈이 없습니다: ${type.replace(/^.*\./, '')}`, facts, causes, [{ label: '자동 설정 조건 보고서', cmd: 'java -jar app.jar --debug' }], [repLine]);
			}
		},
		{
			stage: 'beans',
			test: () => {
				const m = /(?:Parameter (\d+) of (?:constructor|method \S+) in (\S+)|Field (\S+) in (\S+)) required a single bean, but (\d+) were found:/.exec(desc);
				if (!m) return;
				const cands = [...desc.matchAll(/^\s*- (\S+?):? (?:defined (?:in|by) [^\n]+|- [^\n]+)?$/gm)].map((x) => x[1].replace(/:$/, ''));
				const noParams = /missing parameter name information|'-parameters' flag/.test(desc);
				return F('beans', `같은 타입 빈이 ${m[5]}개라 무엇을 넣을지 모릅니다`, [`${(m[2] ?? m[4]).replace(/^.*\./, '')} 가 빈 하나를 원하는데 후보 ${m[5]}개: ${cands.join(', ')}`, ...(noParams ? ['컴파일 결과에 파라미터 이름이 없어 이름으로 고르지 못함 (-parameters 없음)'] : [])], [
					'주로 쓸 것에 @Primary, 또는 주입받는 곳에 @Qualifier("빈 이름")',
					'모두 필요하면 List<타입> 이나 Map<String, 타입> 으로 받기',
					...(noParams ? ['Spring 6.1 부터 파라미터 이름으로 빈을 고르려면 -parameters 로 컴파일해야 합니다 (Gradle: options.compilerArgs.add("-parameters"), IDE 빌드도 확인)'] : [])
				], [], [repLine]);
			}
		},
		{
			stage: 'define',
			test: () => {
				const m = /The bean '([^']+)', defined in (.+?), could not be registered\. A bean with that name has already been defined in (.+?) and overriding is disabled/.exec(desc);
				if (!m) return;
				return F('define', `같은 이름의 빈 '${m[1]}' 이 두 번 정의됐습니다`, [`나중 정의: ${shortRes(m[2])}`, `먼저 정의: ${shortRes(m[3])}`, 'Spring Boot 2.1 부터 빈 덮어쓰기를 기본으로 막습니다'], [
					'@Bean 메서드 이름이 같습니다: 메서드 이름을 바꾸거나 @Bean("다른이름")',
					'같은 설정 클래스를 두 번 가져왔습니다 (@Import 와 컴포넌트 스캔이 겹침)',
					'라이브러리가 같은 이름의 빈을 이미 만듭니다',
					'정말 덮어써야 하면 spring.main.allow-bean-definition-overriding=true'
				], [], [repLine]);
			}
		},
		{
			stage: 'beans',
			test: () => {
				const m = /Ambiguous mapping\. Cannot map '([^']+)' method\s*\n?\s*(\S+)\s*\n?\s*to \{([^}]+)\}: There is already '([^']+)' bean method\s*\n?\s*(\S+) mapped/.exec(all + '\n' + text);
				if (!m) return;
				return F('beans', `URL 매핑 중복: ${m[3]}`, [`${m[1]} 과 ${m[4]} 가 같은 요청 {${m[3]}} 을 처리하려 함`, `메서드: ${m[2]}`, `이미 매핑됨: ${m[5]}`], ['두 컨트롤러 메서드의 @GetMapping 등 경로·메서드가 같습니다', '클래스의 @RequestMapping 접두사를 빠뜨렸습니다'], [], [lineOf(/Ambiguous mapping/)]);
			}
		},
		{
			stage: 'beans',
			test: () => {
				if (!/An attempt was made to call a method that does not exist/.test(desc)) return;
				const call = /The attempt was made from the following location:\s*\n\s*(\S[^\n]*)/.exec(desc)?.[1];
				const missing = /The following method did not exist:\s*\n\s*(\S[^\n]*)/.exec(desc)?.[1] ?? /'([^']+)'/.exec(desc)?.[1];
				const jars = [...desc.matchAll(/^\s*(?:jar:)?(?:file:|nested:)\S+?\/([^/!\s]+\.jar)/gm)].map((x) => x[1]);
				return F('beans', '라이브러리 버전이 맞지 않습니다 (없는 메서드 호출)', [...(missing ? [`없는 메서드: ${missing}`] : []), ...(call ? [`부른 곳: ${call}`] : []), ...(jars.length ? [`관련 jar: ${[...new Set(jars)].join(', ')}`] : [])], [
					'한 라이브러리를 직접 다른 버전으로 지정해 Spring Boot 가 관리하는 버전과 어긋났습니다',
					'같은 라이브러리의 두 버전이 클래스패스에 함께 들어 있습니다',
					'Spring Boot 를 올렸는데 옛 버전에 맞춘 라이브러리(서드파티 스타터)를 그대로 썼습니다'
				], [{ label: '누가 그 버전을 끌어왔나 (Gradle)', cmd: 'gradle dependencyInsight --configuration runtimeClasspath --dependency <라이브러리>' }, { label: 'Maven', cmd: 'mvn dependency:tree -Dverbose -Dincludes=<groupId>' }], [repLine], { slug: 'deps', label: '의존성 트리에서 충돌 찾기' });
			}
		},
		{
			stage: 'beans',
			test: () => {
				const m = /(java\.lang\.NoClassDefFoundError|java\.lang\.ClassNotFoundException|java\.lang\.NoSuchMethodError|java\.lang\.NoSuchFieldError|java\.lang\.AbstractMethodError|java\.lang\.IncompatibleClassChangeError): ([^\n]+)/.exec(all);
				if (!m) return;
				const what = m[2].trim().replace(/\//g, '.');
				const isJakarta = /^javax\.(servlet|persistence|validation|annotation|transaction)\b/.test(what);
				return F('beans', `클래스·메서드를 찾지 못했습니다: ${m[1].replace(/^java\.lang\./, '')}`, [`${m[1]}: ${what}`], [
					...(isJakarta ? ['javax.* 를 찾습니다: Spring Boot 3 부터 jakarta.* 로 바뀌었습니다. 옛 라이브러리(javax 기반)를 쓰고 있거나 import 를 바꾸지 않았습니다'] : []),
					/NoSuchMethod|NoSuchField|AbstractMethod|IncompatibleClassChange/.test(m[1])
						? '컴파일할 때와 실행할 때 라이브러리 버전이 다릅니다 (한 라이브러리의 두 버전이 섞임)'
						: '필요한 의존성이 빠졌거나 scope 가 provided·test 라 실행 클래스패스에 없습니다',
					'Spring Boot 버전과 맞지 않는 서드파티 라이브러리 버전'
				], [{ label: '그 클래스가 어느 jar 에 있나', cmd: `unzip -l app.jar | grep -i ${what.replace(/^.*\./, '').replace(/[^\w$]/g, '')}` }], [lineOf(new RegExp(m[1].replace(/\./g, '\\.')))], { slug: 'jar', label: 'JAR 에서 클래스 찾기' });
			}
		},
		{
			stage: 'beans',
			test: () => {
				const m = /Not a managed type: class (\S+)/.exec(all) ?? /No property '([^']+)' found for type '([^']+)'/.exec(all) ?? /Could not create query for (?:public abstract )?(\S+)[^\n]*?Reason: ([^\n;]+)/.exec(all);
				if (!m) return;
				if (/Not a managed type/.test(m[0])) return F('beans', `JPA 엔티티로 등록되지 않은 클래스: ${m[1]}`, [m[0]], ['클래스에 @Entity 가 없거나 javax.persistence.Entity 를 썼습니다 (Boot 3 은 jakarta.persistence)', '엔티티가 @SpringBootApplication 패키지 밖에 있습니다: @EntityScan(basePackages=…)'], [], [lineOf(/Not a managed type/)]);
				return F('beans', 'Spring Data 쿼리 메서드 이름이 잘못됐습니다', [m[0]], ['findByXxx 의 Xxx 가 엔티티 필드 이름과 다릅니다 (대소문자·오타)', '@Query 의 JPQL 에 문법 오류나 없는 필드가 있습니다'], [], [lineOf(/No property|Could not create query/)]);
			}
		}
	];

	let fail: Finding | undefined;
	for (const r of rules) {
		const f = r.test();
		if (f) {
			fail = f;
			break;
		}
	}
	const failed = !started && (!!report || !!runFailed || !!fail || !!cancelLine || (!!exception && /Exception in thread "main"/.test(text)));
	if (failed && !fail) {
		// 분류하지 못한 실패: FailureAnalyzer 설명이나 근본 원인 그대로
		const root = exception ? causeChain(exception).at(-1)! : undefined;
		const stage = guessStage(all, stages);
		fail = F(
			stage,
			report ? `시작 실패: ${firstSentence(report.description)}` : root ? `시작 실패: ${root.type.replace(/^.*\./, '')}` : '시작 실패',
			[...(report ? [report.description] : []), ...(root ? [`근본 원인: ${root.type}: ${root.message}`] : [])],
			report?.action ? [report.action] : ['근본 원인 예외의 메시지를 먼저 보세요. 스택트레이스 도구에서 원인부터 볼 수 있습니다'],
			[],
			[repLine ?? runFailed?.n],
			{ slug: 'stacktrace', label: '스택트레이스로 원인 사슬 보기' }
		);
	}
	if (fail && !failed) fail.level = 'warning';
	if (fail) findings.push(fail);

	// ── 단계 판정 ──
	let outcome: Analysis['outcome'] = started ? 'success' : failed ? 'fail' : 'stopped';
	let where: StageId | undefined;
	if (outcome === 'fail' && fail) {
		where = fail.stage;
		// 실패 단계 뒤에서 흔적이 나온 단계가 있으면 그쪽이 실제 위치일 수 있다 (예: 빈 만들기 중 DB)
	}
	if (outcome === 'stopped') {
		const lastReached = [...stages].reverse().find((s) => s.lines.length);
		where = lastReached ? STAGES[Math.min(ORDER[lastReached.id] + 1, STAGES.length - 1)].id : 'jvm';
	}
	const whereIdx = where ? ORDER[where] : STAGES.length;
	for (const s of stages) {
		const i = ORDER[s.id];
		if (outcome === 'success') s.status = s.lines.length ? 'ok' : 'none';
		else if (i < whereIdx) s.status = s.lines.length ? 'ok' : 'none';
		else if (i === whereIdx) s.status = outcome === 'fail' ? 'fail' : 'stopped';
		else s.status = 'unreached';
	}
	if (fail && outcome === 'fail') for (const n of fail.lines) mark(n, fail.stage);
	if (report) for (let k = report.line - 1; k < lines.length && lines[k].cont; k++) lines[k].stage ??= where;

	// 단계 요약
	const sum = (id: StageId, s?: string) => s && (st(id).summary = s);
	sum('jvm', [info.boot && `Spring Boot ${info.boot}`, info.java && `Java ${info.java}`, info.pid && `PID ${info.pid}`].filter(Boolean).join(' · ') || undefined);
	sum('config', info.profiles ? (info.profiles.length ? `프로필 ${info.profiles.join(', ')}` : 'default 프로필') : undefined);
	sum('webinit', info.webServer ? `${info.webServer}${info.ports?.length ? ` · 포트 ${info.ports.join(', ')}` : ''}` : undefined);
	sum('data', [info.db, info.hibernate && `Hibernate ${info.hibernate}`].filter(Boolean).join(' · ') || undefined);
	sum('ready', info.startedIn !== undefined ? `${info.startedIn}초${info.processFor ? ` (프로세스 ${info.processFor}초)` : ''}` : undefined);

	// ── 오래 걸린 곳: 시작 스레드(main·restartedMain)에서 다음 로그 줄까지 ──
	const gaps: Gap[] = [];
	const startThreads = /^(main|restartedMain)$/;
	const timed = lines.filter((l) => !l.cont && l.t !== undefined && (!l.thread || startThreads.test(l.thread)));
	const readyAt = st('ready').lines[0];
	for (let k = 1; k < timed.length; k++) {
		if (readyAt && timed[k].n > readyAt) break;
		const ms = timed[k].t! - timed[k - 1].t!;
		if (ms >= 200) gaps.push({ from: timed[k - 1].n, to: timed[k].n, ms });
	}
	gaps.sort((a, b) => b.ms - a.ms);

	// ── 성공·경고 진단 ──
	if (outcome === 'success') {
		findings.unshift({
			level: 'success',
			stage: 'ready',
			title: `시작 완료${info.startedIn !== undefined ? `: ${info.startedIn}초` : ''}`,
			facts: [
				...(info.app ? [`${info.app} 시작`] : []),
				...(info.startedIn !== undefined && info.processFor !== undefined ? [`Spring 컨텍스트 ${info.startedIn}초, JVM 시작부터 ${info.processFor}초`] : []),
				...(info.ports?.length ? [`${info.webServer ?? '웹 서버'} 포트 ${info.ports.join(', ')}`] : [])
			],
			causes: [],
			checks: [],
			lines: st('ready').lines
		});
		if (info.startedIn !== undefined && info.startedIn >= 10) {
			findings.push({ level: 'warning', stage: 'beans', title: `시작이 느립니다 (${info.startedIn}초)`, facts: gaps.slice(0, 3).map((g) => `${g.from}번 줄 다음 ${(g.ms / 1000).toFixed(1)}초 걸림: ${lines[g.from - 1].msg?.slice(0, 100) ?? ''}`), causes: ['@PostConstruct·생성자에서 외부 호출(캐시 채우기·원격 설정)을 하는 빈', 'Hibernate 가 큰 스키마를 검사(ddl-auto=update·validate)', '컴포넌트 스캔 범위가 너무 넓음'], checks: [{ label: '빈마다 걸린 시간 (아래 /actuator/startup 붙여 넣기)', cmd: 'curl -X POST localhost:8080/actuator/startup > startup.json' }], lines: gaps.slice(0, 3).map((g) => g.from) });
		}
		if (info.startedIn !== undefined && info.processFor !== undefined && info.processFor - info.startedIn >= 3) {
			findings.push({ level: 'info', stage: 'jvm', title: `JVM 이 Spring 시작 전까지 ${(info.processFor - info.startedIn).toFixed(1)}초를 썼습니다`, facts: [`프로세스 ${info.processFor}초 중 Spring 컨텍스트는 ${info.startedIn}초`], causes: ['CPU 가 적게 할당된 컨테이너에서 클래스 로딩이 느림', 'javaagent(APM 에이전트 등)', 'CDS(Class Data Sharing)·AOT 를 쓰면 줄일 수 있습니다'], checks: [], lines: st('ready').lines });
		}
	} else if (gaps.length && gaps[0].ms >= 5000 && outcome === 'stopped') {
		const g = gaps[0];
		findings.push({ level: 'warning', stage: lines[g.from - 1].stage, title: `${(g.ms / 1000).toFixed(1)}초 동안 멈췄던 곳`, facts: [`${g.from}번 줄 다음 ${g.to}번 줄까지 ${(g.ms / 1000).toFixed(1)}초`], causes: ['DB·외부 서버 연결을 기다리는 중 (연결 시간 제한까지)'], checks: [{ label: '멈춘 동안 스레드 덤프', cmd: 'jcmd <PID> Thread.print' }], lines: [g.from, g.to] });
	}
	if (outcome === 'stopped') {
		findings.unshift({ level: 'warning', stage: where, title: `${STAGES[whereIdx]?.label ?? ''} 단계에서 로그가 끝남`, facts: ['"Started … in n seconds" 도, 실패 보고도 없음'], causes: ['아직 시작 중일 때 복사했습니다', '무언가를 기다리며 멈춰 있습니다 (DB·외부 서버 응답)', '프로세스가 로그 없이 강제 종료됐습니다 (OOMKilled·kill -9)'], checks: [{ label: '멈춘 동안 스레드 덤프', cmd: 'jcmd <PID> Thread.print' }, { label: '컨테이너가 메모리 때문에 죽었는지', cmd: 'kubectl describe pod <pod> | grep -A3 "Last State"' }], lines: [lines.filter((l) => !l.cont && l.text.trim()).at(-1)?.n ?? 1] });
	}
	findings.push(...warnings(lines, info));

	return { lines, stages, findings, outcome, where, info, report, exception, gaps: gaps.slice(0, 10) };
}

function firstSentence(s: string) {
	const one = s.split('\n').find((x) => x.trim()) ?? s;
	return one.length > 120 ? one.slice(0, 117) + '…' : one;
}

function shortRes(s: string) {
	return s.replace(/^class path resource \[|^URL \[jar:nested:[^!]*!\/BOOT-INF\/classes\/!\/|^file \[/, '').replace(/\]$/, '');
}

function guessStage(all: string, stages: StageState[]): StageId {
	if (/DataSource|Hikari|JDBC|jdbc|Hibernate|EntityManagerFactory|Flyway|Liquibase|SQL/.test(all)) return 'data';
	if (/WebServer|Tomcat|Connector|port/.test(all)) return stages.find((s) => s.id === 'webinit')!.lines.length ? 'webstart' : 'webinit';
	if (/ConfigData|property|properties|placeholder/i.test(all)) return 'config';
	if (/Error creating bean|UnsatisfiedDependency|BeanCreation/.test(all)) return 'beans';
	return 'beans';
}

const KNOWN_BEANS: [RegExp, string][] = [
	[/\.JavaMailSender$/, 'JavaMailSender 는 spring-boot-starter-mail 의존성과 spring.mail.host 설정이 모두 있어야 자동으로 만들어집니다'],
	[/\.RestTemplate$/, 'RestTemplate 은 Spring Boot 가 빈으로 만들어 주지 않습니다. RestTemplateBuilder 를 주입받아 @Bean 으로 직접 만드세요'],
	[/\.RestClient$/, 'RestClient 는 직접 빈으로 만들어야 합니다 (RestClient.Builder 는 자동 등록됨)'],
	[/\.WebClient$/, 'WebClient 는 직접 빈으로 만들어야 합니다 (WebClient.Builder 는 spring-boot-starter-webflux 가 있으면 자동 등록)'],
	[/WebClient\$Builder$/, 'WebClient.Builder 는 spring-boot-starter-webflux 가 있어야 자동 등록됩니다'],
	[/\.PasswordEncoder$/, 'PasswordEncoder 는 자동으로 만들어지지 않습니다: @Bean PasswordEncoder passwordEncoder() { return PasswordEncoderFactories.createDelegatingPasswordEncoder(); }'],
	[/\.AuthenticationManager$/, 'Spring Security 5.7+ 에서는 AuthenticationManager 를 AuthenticationConfiguration.getAuthenticationManager() 로 직접 @Bean 노출해야 합니다'],
	[/\.(RedisConnectionFactory|RedisTemplate|StringRedisTemplate)$/, 'spring-boot-starter-data-redis 가 필요합니다'],
	[/\.KafkaTemplate$/, 'spring-kafka 의존성과 spring.kafka.bootstrap-servers 가 필요합니다'],
	[/\.RabbitTemplate$/, 'spring-boot-starter-amqp 가 필요합니다'],
	[/\.MongoTemplate$/, 'spring-boot-starter-data-mongodb 가 필요합니다'],
	[/\.(DataSource|JdbcTemplate|NamedParameterJdbcTemplate|JdbcClient)$/, 'spring-boot-starter-jdbc(또는 data-jpa) 와 spring.datasource.url 이 필요합니다. DataSourceAutoConfiguration 을 exclude 했는지도 확인하세요'],
	[/\.(EntityManagerFactory|EntityManager)$/, 'spring-boot-starter-data-jpa 가 필요하고 DataSource 가 먼저 만들어져야 합니다'],
	[/^com\.fasterxml\.jackson\.databind\.ObjectMapper$/, 'Spring Boot 4 는 Jackson 3(tools.jackson.databind.ObjectMapper·JsonMapper) 빈을 만듭니다. Jackson 2 의 ObjectMapper 가 필요하면 spring-boot-jackson2 를 쓰거나 타입을 바꾸세요'],
	[/\.ObjectMapper$|\.JsonMapper$/, 'spring-boot-starter-json(웹 스타터에 포함)이 필요합니다'],
	[/\.MeterRegistry$/, 'spring-boot-starter-actuator 가 필요합니다'],
	[/\.(SqlSessionFactory|SqlSessionTemplate)$/, 'mybatis-spring-boot-starter 와 DataSource 가 필요합니다'],
	[/\.JPAQueryFactory$/, 'Querydsl 의 JPAQueryFactory 는 자동으로 만들어지지 않습니다: @Bean JPAQueryFactory jpaQueryFactory(EntityManager em)'],
	[/\.(Clock|ModelMapper|ExecutorService|Executor)$/, '이 타입은 Spring Boot 가 만들어 주지 않으므로 @Bean 으로 직접 등록해야 합니다']
];
function knownBeanHint(type: string): string | undefined {
	return KNOWN_BEANS.find(([re]) => re.test(type))?.[1];
}

function warnings(lines: Line[], info: Analysis['info']): Finding[] {
	const out: Finding[] = [];
	const find = (re: RegExp) => lines.filter((l) => !l.cont && re.test(l.msg ?? l.text));
	const w = (level: Finding['level'], stage: StageId, title: string, facts: string[], causes: string[], ls: Line[], checks: Finding['checks'] = []) => {
		for (const l of ls) l.key = true;
		out.push({ level, stage, title, facts, causes, checks, lines: ls.map((l) => l.n) });
	};
	let ls = find(/spring\.jpa\.open-in-view is enabled by default/);
	if (ls.length) w('info', 'data', 'spring.jpa.open-in-view 가 켜져 있습니다 (기본값)', ['요청이 끝날 때까지 DB 커넥션을 붙잡아 둠'], ['뷰 렌더링 중 지연 로딩이 일어나 쿼리가 늘고, 느린 요청이 커넥션 풀을 오래 차지합니다', '필요 없으면 spring.jpa.open-in-view=false 로 끄고 경고도 없앱니다'], ls);
	ls = find(/Using generated security password: /);
	if (ls.length) w('warning', 'beans', 'Spring Security 가 임시 비밀번호를 만들었습니다', ['기본 사용자 user 와 시작할 때마다 바뀌는 비밀번호로 모든 요청을 막음'], ['SecurityFilterChain·UserDetailsService 빈을 아직 만들지 않았습니다', '운영에서 이 메시지가 보이면 보안 설정이 적용되지 않은 것입니다'], ls);
	ls = find(/HHH90000025/);
	if (ls.length) w('info', 'data', 'hibernate.dialect 를 직접 지정할 필요가 없습니다', [ls[0].msg ?? ''], ['Hibernate 6 은 JDBC 메타데이터로 방언을 알아냅니다: spring.jpa.database-platform·hibernate.dialect 설정을 지우세요'], ls);
	ls = find(/Thread starvation or clock leap detected/);
	if (ls.length) w('warning', 'data', 'HikariCP 하우스키퍼가 늦게 깨어났습니다', [ls[0].msg ?? ''], ['GC 멈춤이 길거나 CPU 가 부족합니다 (컨테이너 CPU 제한)', '노트북 절전에서 깨어난 경우는 무시해도 됩니다'], ls, []);
	ls = find(/The use of configuration keys that have been (renamed|removed) was found|The use of configuration keys that are no longer supported was found/);
	if (ls.length) {
		const keys: string[] = [];
		for (const l of ls) {
			for (let k = l.n; k < lines.length && lines[k].cont; k++) {
				const m = /Key: (\S+)/.exec(lines[k].text);
				const r = /Replacement: (\S+)/.exec(lines[k + 1]?.text ?? '') ?? /Replacement: (\S+)/.exec(lines[k + 2]?.text ?? '');
				if (m) keys.push(r ? `${m[1]} → ${r[1]}` : m[1]);
			}
		}
		w('warning', 'config', '이름이 바뀌었거나 없어진 설정 키를 쓰고 있습니다', keys.length ? keys : [ls[0].msg ?? ''], ['spring-boot-properties-migrator 가 알려 준 키를 새 이름으로 바꾼 뒤 그 의존성을 빼세요'], ls);
	}
	if (info.defaultProfile && lines.some((l) => /Started \S+ in [\d.]+ seconds/.test(l.msg ?? ''))) {
		ls = find(/No active profile set/);
		w('info', 'config', '활성 프로필 없이 실행했습니다', ['default 프로필만 적용됨'], ['운영·개발 설정을 프로필 파일(application-prod.yml)에 두었다면 적용되지 않았습니다: --spring.profiles.active=prod 또는 SPRING_PROFILES_ACTIVE'], ls);
	}
	const warns = lines.filter((l) => !l.cont && l.level === 'WARN' && !l.key);
	if (warns.length) w('info', 'beans', `그 밖의 WARN 줄 ${warns.length}개`, warns.slice(0, 5).map((l) => `${l.n}: ${(l.msg ?? l.text).slice(0, 160)}`), [], warns.slice(0, 5));
	return out;
}

// ── /actuator/startup (BufferingApplicationStartup) ──

export type StartupStep = { id: number; parentId?: number; name: string; tags: Record<string, string>; ms: number; self: number; start: number; children: number[] };
export type StartupReport = { boot?: string; total: number; steps: StartupStep[]; beans: { name: string; ms: number; self: number; type?: string }[] };

const dur = (s: string) => {
	const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/.exec(s);
	return m ? ((+(m[1] ?? 0) * 60 + +(m[2] ?? 0)) * 60 + +(m[3] ?? 0)) * 1000 : NaN;
};

export function looksLikeStartupJson(text: string): boolean {
	const t = text.trimStart();
	return t.startsWith('{') && /"timeline"\s*:/.test(t.slice(0, 2000)) && /"startupStep"/.test(text);
}

export function parseStartup(text: string): StartupReport {
	const j = JSON.parse(text);
	const events: { startupStep: { id: number; parentId?: number; name: string; tags?: { key: string; value: string }[] }; duration?: string; startTime?: string; endTime?: string }[] = j.timeline?.events ?? [];
	const t0 = j.timeline?.startTime ? Date.parse(j.timeline.startTime) : 0;
	const steps = new Map<number, StartupStep>();
	for (const e of events) {
		const s = e.startupStep;
		const ms = e.duration ? dur(e.duration) : Date.parse(e.endTime!) - Date.parse(e.startTime!);
		steps.set(s.id, { id: s.id, parentId: s.parentId ?? undefined, name: s.name, tags: Object.fromEntries((s.tags ?? []).map((t) => [t.key, t.value])), ms, self: ms, start: e.startTime ? Date.parse(e.startTime) - t0 : 0, children: [] });
	}
	for (const s of steps.values()) {
		if (s.parentId === undefined) continue;
		const p = steps.get(s.parentId);
		if (!p) continue;
		p.children.push(s.id);
		p.self -= s.ms;
	}
	const list = [...steps.values()];
	const roots = list.filter((s) => s.parentId === undefined || !steps.has(s.parentId));
	const total = roots.reduce((a, s) => Math.max(a, s.start + s.ms), 0);
	const beans = list
		.filter((s) => s.name === 'spring.beans.instantiate' && s.tags.beanName)
		.map((s) => ({ name: s.tags.beanName, ms: s.ms, self: Math.max(0, s.self), type: s.tags.beanType }))
		.sort((a, b) => b.self - a.self);
	return { boot: j.springBootVersion, total, steps: list, beans };
}

// ── 가리기 ──

export function makeMasker(text: string): (s: string) => string {
	const map = new Map<string, string>();
	const n = { host: 0, ip: 0, user: 0, pw: 0 };
	const add = (v: string | undefined, kind: keyof typeof n) => {
		if (!v || map.has(v) || /^(localhost|127\.0\.0\.1|0\.0\.0\.0|::1|root|sa|SA)$/.test(v)) return;
		n[kind]++;
		map.set(v, kind === 'host' ? `host${n.host}.example` : kind === 'ip' ? `192.0.2.${n.ip}` : kind === 'user' ? `user${n.user}` : '****');
	};
	for (const m of text.matchAll(/jdbc:\w+:(?:\w+:)?(?:\/\/|@|thin:@\/?\/?)?([A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9])/g)) if (/[A-Za-z]/.test(m[1]) && /\./.test(m[1])) add(m[1], 'host');
	for (const m of text.matchAll(/Connection to ([A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9]):\d+ refused/g)) if (/[A-Za-z]/.test(m[1])) add(m[1], 'host');
	for (const m of text.matchAll(/UnknownHostException: ([A-Za-z0-9][A-Za-z0-9.-]*)/g)) add(m[1], 'host');
	for (const m of text.matchAll(/for user ["']([^"']+)["']/g)) add(m[1], 'user');
	for (const m of text.matchAll(/user=([^\s,]+)/g)) add(m[1], 'user');
	for (const m of text.matchAll(/started by (\S+) in/g)) add(m[1], 'user');
	for (const m of text.matchAll(/\/(?:home|Users)\/([^/\s'"\]]+)/g)) add(m[1], 'user');
	for (const m of text.matchAll(/(?:password|passwd|secret|token)\s*[=:]\s*([^\s,'"]+)/gi)) add(m[1], 'pw');
	for (const m of text.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g)) add(m[0], 'ip');
	const keys = [...map.keys()].sort((a, b) => b.length - a.length);
	if (!keys.length) return (s) => s;
	const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const re = new RegExp(keys.map((k) => (/^\w/.test(k) ? `(?<![\\w.-])${esc(k)}(?![\\w-]|\\.[\\w])` : esc(k))).join('|'), 'g');
	return (s) => s.replace(re, (x) => map.get(x) ?? x);
}
