/**
 * JVM 실행 옵션 풀이: `java …` 명령·JAVA_OPTS·JAVA_TOOL_OPTIONS·Dockerfile ENTRYPOINT 에서 옵션을 꺼내
 * 뜻, JDK 8·11·17·21·25 에서 그대로 뜨는지(ok)·경고를 내는지(warn)·뜨지 않는지(error), 옵션끼리 부딪침,
 * 그리고 고른 JDK 에서 그대로 뜨게 고친 옵션을 만든다. 컨테이너 메모리(힙·힙 밖 예산)는 jvmmem.ts.
 * JDK 별 판정은 Temurin JDK 에서 `java <옵션> -version` 을 실제로 돌린 결과다 (tests/fixtures/jvmflags → jvmflags-data.ts).
 */
import { MATRIX, MATRIX_VERSIONS } from './jvmflags-data.js';

export const JDKS = [8, 11, 17, 21, 25] as const;
export type Jdk = (typeof JDKS)[number];
export type Status = 'ok' | 'warn' | 'error';

export type Flag = {
	raw: string;
	/** 판정 표의 열쇠: XX:UseG1GC · Xmx · Xloggc · verbose:gc · add-opens · D:file.encoding … */
	key: string;
	/** -XX:+Name → true, -XX:-Name → false, 값 옵션은 undefined */
	on?: boolean;
	value?: string;
	/** 명령 줄에서의 순서 (Unlock… 이 앞에 왔는지 볼 때) */
	index: number;
};

// ── 명령 줄 나누기 ──

/** 따옴표·\ 줄 이음·$VAR 은 셸처럼 (변수는 펼치지 않고 그대로 둔다).
 * jvm.ts 의 shellWords 는 Paketo(go-shellwords)를 그대로 따라 하는 것이라 일부러 따로 둔다: 닫히지 않은 따옴표는 오류, "…" 안의 \ 는 아무 글자나 */
export function shellWords(s: string): string[] {
	const out: string[] = [];
	let cur = '';
	let has = false;
	let q: string | null = null;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (q) {
			if (c === q) q = null;
			else if (c === '\\' && q === '"' && i + 1 < s.length && '"\\$`'.includes(s[i + 1])) cur += s[++i];
			else cur += c;
		} else if (c === "'" || c === '"') {
			q = c;
			has = true;
		} else if (c === '\\' && s[i + 1] === '\n') i++;
		else if (c === '\\' && i + 1 < s.length) {
			cur += s[++i];
			has = true;
		} else if (/\s/.test(c)) {
			if (has || cur) out.push(cur);
			cur = '';
			has = false;
		} else {
			cur += c;
			has = true;
		}
	}
	if (has || cur) out.push(cur);
	return out;
}

/** 붙여 넣은 글 → JVM 에 가는 낱말들. Dockerfile ["java","-Xmx…"], JAVA_OPTS="…", `java … -jar app.jar 인자` 의 인자는 뺀다 */
export function jvmArgs(text: string): string[] {
	const words: string[] = [];
	for (const raw of text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
		let line = raw.trim();
		if (!line || line.startsWith('#')) continue;
		// Dockerfile 실행형: ENTRYPOINT ["java", "-Xmx512m", "-jar", "app.jar"]
		const arr = /^(?:ENTRYPOINT|CMD|RUN)?\s*(\[.*\])\s*$/i.exec(line);
		if (arr) {
			try {
				const a = JSON.parse(arr[1]);
				if (Array.isArray(a) && a.every((x) => typeof x === 'string')) {
					words.push(...cutApp(a));
					continue;
				}
			} catch {
				/* 셸 형식으로 */
			}
		}
		// K8s·compose YAML: `- name: JAVA_OPTS` 는 건너뛰고 `value: "…"` · `JAVA_OPTS: "…"` 의 값만
		if (/^-?\s*name:\s/.test(line)) continue;
		const yaml = /^-?\s*(?:value|[A-Z_][A-Z0-9_]*):\s+(.*)$/.exec(line);
		if (yaml) {
			const v = yaml[1].trim().replace(/^(['"])(.*)\1$/s, '$2');
			words.push(...cutApp(shellWords(v)));
			continue;
		}
		line = line.replace(/^(?:ENTRYPOINT|CMD|RUN|ENV|export)\s+/i, '');
		const ws = shellWords(line);
		// docker·podman·nerdctl·kubectl 명령: 그 도구의 옵션(--memory · -e · --image)은 JVM 옵션이 아니다 —
		// 환경 변수 값(-e JAVA_OPTS=… · --env=JAVA_TOOL_OPTIONS=…)과 java 뒤 낱말만
		const launcher = /^(?:sudo\s+)?(?:docker|podman|nerdctl|kubectl)\b/.test(line);
		const javaAt = ws.findIndex((w) => /(^|\/)java(\.exe)?$/.test(w));
		const out: string[] = [];
		for (const [i, w] of ws.entries()) {
			// JAVA_OPTS="-Xmx… -XX:…" · JAVA_TOOL_OPTIONS=… · - name: JAVA_OPTS / value: "…" (K8s) 의 값
			const env = /^(?:--env=)?[A-Z_][A-Z0-9_]*=(.*)$/s.exec(w);
			if (env && (javaAt < 0 || i < javaAt)) out.push(...shellWords(env[1]));
			else if (!launcher || (javaAt >= 0 && i >= javaAt)) out.push(w);
		}
		words.push(...(launcher && javaAt < 0 ? out : cutApp(out)));
	}
	return words;
}

/** java(·경로) 다음부터, -jar 파일·메인 클래스 앞까지 (그 뒤는 앱 인자) */
function cutApp(ws: string[]): string[] {
	const j = ws.findIndex((w) => /(^|\/)java(\.exe)?$/.test(w));
	const xs = j >= 0 ? ws.slice(j + 1) : ws;
	const out: string[] = [];
	for (let i = 0; i < xs.length; i++) {
		const w = xs[i];
		if (w === '-jar' || w === '--module' || w === '-m') break;
		if (TWO_WORD.has(w) && i + 1 < xs.length) {
			out.push(`${w}=${xs[++i]}`);
			continue;
		}
		if (/^-/.test(w)) out.push(w);
		else if (j >= 0) break; // 메인 클래스
	}
	return out;
}
const TWO_WORD = new Set(['--add-opens', '--add-exports', '--add-modules', '--add-reads', '-cp', '-classpath', '--class-path', '--module-path', '-p']);

// ── 옵션 하나 ──

const SIZE_X = ['Xmx', 'Xms', 'Xmn', 'Xss'];

export function parseFlag(raw: string, index = 0): Flag | null {
	let m: RegExpExecArray | null;
	if ((m = /^-XX:([+-])(\w+)$/.exec(raw))) return { raw, key: 'XX:' + m[2], on: m[1] === '+', index };
	if ((m = /^-XX:(\w+)=(.*)$/.exec(raw))) return { raw, key: 'XX:' + m[1], value: m[2], index };
	if ((m = /^-XX:(\w+)$/.exec(raw))) return { raw, key: 'XX:' + m[1], index };
	for (const k of SIZE_X) if (raw.startsWith('-' + k) && /^\d/.test(raw.slice(k.length + 1))) return { raw, key: k, value: raw.slice(k.length + 1), index };
	if ((m = /^-(Xloggc|Xlog|Xshare|Xverify|verbose|javaagent|agentlib|agentpath|Xbootclasspath(?:\/[ap])?):(.*)$/.exec(raw))) return { raw, key: m[1] === 'verbose' ? 'verbose:' + m[2] : m[1], value: m[2], index };
	if (raw === '-Xlog') return { raw, key: 'Xlog', value: '', index };
	if ((m = /^-D([^=]+)(?:=(.*))?$/.exec(raw))) return { raw, key: 'D:' + m[1], value: m[2] ?? '', index };
	if ((m = /^--(add-opens|add-exports|add-modules|add-reads|illegal-access|enable-preview|enable-native-access)(?:=(.*))?$/.exec(raw))) return { raw, key: m[1], value: m[2], index };
	if ((m = /^-(server|client|d64|d32|Xincgc|noverify|Xint|Xcomp|Xmixed|Xrs|Xbatch|ea|da|esa|dsa|enableassertions|disableassertions)$/.exec(raw))) return { raw, key: m[1], index };
	if (/^-(cp|classpath)=|^--(class-path|module-path)=|^-p=/.test(raw)) return null; // 클래스 경로는 옵션 풀이에서 뺀다
	if (/^-/.test(raw)) return { raw, key: raw.replace(/=.*$/, '').replace(/^-+/, ''), index };
	return null;
}

export function parseFlags(text: string): Flag[] {
	return jvmArgs(text)
		.map((w, i) => parseFlag(w, i))
		.filter((f): f is Flag => f !== null);
}

/** 512m · 1g · 1048576 · 4k → 바이트 */
export function sizeBytes(v: string | undefined): number | null {
	const m = /^(\d+(?:\.\d+)?)([kKmMgGtT]?)$/.exec(v ?? '');
	if (!m) return null;
	return Math.round(+m[1] * 1024 ** ' kmgt'.indexOf(m[2].toLowerCase() || ' '));
}

// ── 뜻 ──

/** needs: 이 옵션이 뜻을 가지려면 있어야 하는 옵션 — 그 옵션을 바꾸거나 빼면 함께 뺀다 (CMS 조율 → CMS) */
type Kb = { ko: string; cat: Cat; fix?: Fix; needs?: string };
export type Cat = '메모리' | 'GC' | 'GC 로그' | '장애 대비' | 'JIT·실행' | '모듈' | '시스템 속성' | '에이전트·진단';
/** 고친 옵션: 바꿀 낱말(들) · 빼기('') · 이유 */
type Fix = { to?: (f: Flag) => string; why: string };

const SIZE = (to: string) => (f: Flag) => `-XX:${to}=${f.value}`;
const GC_LOG: Fix = { why: 'JDK 9 부터 GC 로그는 통합 로깅 -Xlog 하나로 (아래 「GC 로그」)' };
const KB: Record<string, Kb> = {
	Xmx: { ko: '최대 힙', cat: '메모리' },
	Xms: { ko: '처음 힙 (Xmx 와 같게 두면 늘이고 줄이는 일이 없다)', cat: '메모리' },
	Xmn: { ko: '젊은 세대 크기 (G1 에서는 정지 시간 목표 조정을 막으니 보통 두지 않는다)', cat: '메모리' },
	Xss: { ko: '스레드 하나의 스택 크기', cat: '메모리' },
	'XX:MaxRAMPercentage': { ko: '컨테이너·기계 메모리 중 최대 힙 비율 (-Xmx 가 있으면 -Xmx 가 이긴다)', cat: '메모리' },
	'XX:InitialRAMPercentage': { ko: '메모리 중 처음 힙 비율', cat: '메모리' },
	'XX:MinRAMPercentage': { ko: '메모리가 아주 작을 때(250MB 미만)의 최대 힙 비율 — 이름과 달리 「최소」가 아니다', cat: '메모리' },
	'XX:MaxRAM': { ko: 'JVM 이 보는 기계 메모리 크기를 이 값으로', cat: '메모리' },
	'XX:MaxMetaspaceSize': { ko: '클래스 정보(메타스페이스) 최대 크기 — 넘으면 OutOfMemoryError: Metaspace', cat: '메모리' },
	'XX:MetaspaceSize': { ko: '메타스페이스가 이만큼 차면 처음 Full GC (최소 크기가 아님)', cat: '메모리' },
	'XX:PermSize': { ko: 'PermGen 처음 크기 — JDK 8 에서 없어짐(메타스페이스로)', cat: '메모리', fix: { to: SIZE('MetaspaceSize'), why: 'PermGen 은 JDK 8 에서 메타스페이스로 바뀌었다' } },
	'XX:MaxPermSize': { ko: 'PermGen 최대 크기 — JDK 8 에서 없어짐', cat: '메모리', fix: { to: SIZE('MaxMetaspaceSize'), why: 'PermGen 은 JDK 8 에서 메타스페이스로 바뀌었다' } },
	'XX:MaxDirectMemorySize': { ko: 'NIO 다이렉트 버퍼(힙 밖) 최대 — 없으면 최대 힙만큼', cat: '메모리' },
	'XX:ReservedCodeCacheSize': { ko: 'JIT 가 컴파일한 코드 캐시 크기', cat: '메모리' },
	'XX:CompressedClassSpaceSize': { ko: '압축 클래스 포인터 영역 크기', cat: '메모리' },
	'XX:UseCompressedOops': { ko: '힙이 32GB 미만이면 객체 참조를 4바이트로 (기본 켜짐)', cat: '메모리' },
	'XX:NewRatio': { ko: '늙은 세대 : 젊은 세대 비율', cat: '메모리' },
	'XX:SurvivorRatio': { ko: 'Eden : Survivor 한 칸 비율', cat: '메모리' },
	'XX:MaxTenuringThreshold': { ko: '젊은 세대에서 몇 번 살아남으면 늙은 세대로', cat: '메모리' },
	'XX:AlwaysPreTouch': { ko: '시작할 때 힙 전체를 미리 건드려 실제 메모리를 잡는다 (시작이 느려짐)', cat: '메모리' },
	'XX:UseContainerSupport': { ko: '컨테이너 메모리·CPU 한도를 본다 (JDK 10+·8u191+ 기본 켜짐)', cat: '메모리' },
	'XX:ActiveProcessorCount': { ko: 'JVM 이 보는 CPU 수를 이 값으로 (GC·스레드 풀 크기에 쓰임)', cat: '메모리' },
	'XX:UseTransparentHugePages': { ko: '리눅스 THP 로 큰 페이지', cat: '메모리' },
	'XX:UseLargePages': { ko: '큰 페이지(hugepage) 사용', cat: '메모리' },
	'XX:UseG1GC': { ko: 'G1 GC (JDK 9+ 기본)', cat: 'GC' },
	'XX:UseParallelGC': { ko: 'Parallel GC — 처리량 위주 (JDK 8 서버 기본)', cat: 'GC' },
	'XX:UseParallelOldGC': { ko: 'Parallel 의 늙은 세대 — JDK 15 에서 없어짐 (UseParallelGC 가 함께 켬)', cat: 'GC', fix: { to: () => '-XX:+UseParallelGC', why: 'UseParallelGC 가 늙은 세대까지 병렬로 한다' } },
	'XX:UseSerialGC': { ko: 'Serial GC — CPU 1개·작은 힙', cat: 'GC' },
	'XX:UseConcMarkSweepGC': { ko: 'CMS GC — JDK 9 에서 사용 중단, 14 에서 없어짐', cat: 'GC', fix: { to: () => '-XX:+UseG1GC', why: 'CMS 는 JDK 14 에서 없어졌다: 짧은 정지가 목적이면 G1(기본)이나 ZGC' } },
	'XX:UseParNewGC': { ko: 'CMS 와 짝인 젊은 세대 GC — JDK 10 에서 없어짐', cat: 'GC', fix: { why: 'CMS 와 함께 없어졌다' }, needs: 'XX:UseConcMarkSweepGC' },
	'XX:UseZGC': { ko: 'ZGC — 큰 힙에서도 정지 1ms 안팎 (JDK 11~14 은 실험 옵션, 15+ 정식, 21+ 세대 구분, 23+ 세대 구분이 기본)', cat: 'GC' },
	'XX:ZGenerational': { ko: 'ZGC 세대 구분 (JDK 21·22 에서 켜야 하고, 23 부터 기본, 24 에서 옵션이 없어짐)', cat: 'GC', fix: { why: 'JDK 23 부터 ZGC 는 늘 세대 구분이라 옵션이 필요 없다' }, needs: 'XX:UseZGC' },
	'XX:UseShenandoahGC': { ko: 'Shenandoah GC — 짧은 정지 (Temurin 은 JDK 11+, JDK 8 판에는 없음)', cat: 'GC' },
	'XX:UseEpsilonGC': { ko: 'Epsilon — 메모리를 치우지 않는 GC (성능 시험용, 실험 옵션)', cat: 'GC' },
	'XX:MaxGCPauseMillis': { ko: 'GC 정지 시간 목표 (G1 기본 200ms)', cat: 'GC' },
	'XX:G1HeapRegionSize': { ko: 'G1 영역 크기 (1~32MB, 큰 객체가 많을 때 키운다)', cat: 'GC' },
	'XX:InitiatingHeapOccupancyPercent': { ko: '힙이 이만큼 차면 G1 동시 표시 시작', cat: 'GC' },
	'XX:ParallelGCThreads': { ko: 'GC 정지 중 일하는 스레드 수', cat: 'GC' },
	'XX:ConcGCThreads': { ko: '앱과 함께 도는 GC 스레드 수', cat: 'GC' },
	'XX:CMSInitiatingOccupancyFraction': { ko: 'CMS 시작 점유율 — CMS 와 함께 없어짐', cat: 'GC', fix: { why: 'CMS 와 함께 없어졌다 (G1 은 InitiatingHeapOccupancyPercent)' }, needs: 'XX:UseConcMarkSweepGC' },
	'XX:UseCMSInitiatingOccupancyOnly': { ko: 'CMS 시작 점유율만 따름 — CMS 와 함께 없어짐', cat: 'GC', fix: { why: 'CMS 와 함께 없어졌다' }, needs: 'XX:UseConcMarkSweepGC' },
	'XX:CMSClassUnloadingEnabled': { ko: 'CMS 클래스 내리기 — CMS 와 함께 없어짐', cat: 'GC', fix: { why: 'CMS 와 함께 없어졌다 (G1 은 기본으로 내린다)' }, needs: 'XX:UseConcMarkSweepGC' },
	'XX:ExplicitGCInvokesConcurrent': { ko: 'System.gc() 를 동시 GC 로', cat: 'GC' },
	'XX:DisableExplicitGC': { ko: 'System.gc() 를 무시 (다이렉트 버퍼 회수가 늦어질 수 있다)', cat: 'GC' },
	'XX:UseStringDeduplication': { ko: '같은 내용 String 의 배열을 하나로', cat: 'GC' },
	'XX:ParallelRefProcEnabled': { ko: '참조 처리를 병렬로', cat: 'GC' },
	'XX:ScavengeBeforeFullGC': { ko: 'Full GC 전에 젊은 세대 먼저 — JDK 25 에서 없어짐', cat: 'GC', fix: { why: 'JDK 25 에서 없어졌다' } },
	'verbose:gc': { ko: 'GC 를 표준 출력에 한 줄씩 (모든 JDK, 9+ 는 -Xlog:gc 와 같음)', cat: 'GC 로그' },
	'XX:PrintGC': { ko: 'GC 한 줄 로그 — 9+ 는 -Xlog:gc 로', cat: 'GC 로그', fix: GC_LOG },
	'XX:PrintGCDetails': { ko: 'GC 자세한 로그 — 9+ 는 -Xlog:gc* 로', cat: 'GC 로그', fix: GC_LOG },
	'XX:PrintGCDateStamps': { ko: 'GC 로그에 날짜 — 9+ 에서 JVM 이 뜨지 않음', cat: 'GC 로그', fix: GC_LOG },
	'XX:PrintGCTimeStamps': { ko: 'GC 로그에 경과 시간 — 9+ 에서 JVM 이 뜨지 않음', cat: 'GC 로그', fix: GC_LOG },
	'XX:PrintTenuringDistribution': { ko: '나이별 객체 분포 — 9+ 는 -Xlog:gc+age=trace', cat: 'GC 로그', fix: GC_LOG },
	'XX:PrintGCApplicationStoppedTime': { ko: '앱이 멈춘 시간 — 9+ 는 -Xlog:safepoint', cat: 'GC 로그', fix: GC_LOG },
	'XX:PrintHeapAtGC': { ko: 'GC 앞뒤 힙 — 9+ 는 -Xlog:gc+heap=debug', cat: 'GC 로그', fix: GC_LOG },
	'XX:PrintAdaptiveSizePolicy': { ko: '세대 크기 조정 — 9+ 는 -Xlog:gc+ergo*=trace', cat: 'GC 로그', fix: GC_LOG },
	Xloggc: { ko: 'GC 로그 파일 (9+ 는 -Xlog:gc:file=…)', cat: 'GC 로그', fix: GC_LOG },
	'XX:UseGCLogFileRotation': { ko: 'GC 로그 파일 돌려 쓰기 — 9+ 에서 JVM 이 뜨지 않음', cat: 'GC 로그', fix: GC_LOG },
	'XX:NumberOfGCLogFiles': { ko: 'GC 로그 파일 수 — 9+ 는 -Xlog 의 filecount', cat: 'GC 로그', fix: GC_LOG },
	'XX:GCLogFileSize': { ko: 'GC 로그 파일 크기 — 9+ 는 -Xlog 의 filesize', cat: 'GC 로그', fix: GC_LOG },
	Xlog: { ko: '통합 로깅 (JDK 9+): 무엇:어디로:꾸밈:파일 옵션', cat: 'GC 로그', fix: { why: 'JDK 8 에는 -Xlog 가 없다: -XX:+PrintGCDetails -Xloggc:<파일>' } },
	'XX:HeapDumpOnOutOfMemoryError': { ko: 'OutOfMemoryError 때 힙 덤프 (.hprof) 남기기', cat: '장애 대비' },
	'XX:HeapDumpPath': { ko: '힙 덤프를 남길 곳 (없으면 작업 폴더) — 컨테이너면 볼륨으로', cat: '장애 대비' },
	'XX:ExitOnOutOfMemoryError': { ko: 'OutOfMemoryError 가 나면 바로 끝낸다 (재시작하는 환경에서)', cat: '장애 대비' },
	'XX:CrashOnOutOfMemoryError': { ko: 'OutOfMemoryError 때 hs_err·코어 덤프를 남기고 끝낸다', cat: '장애 대비' },
	'XX:OnOutOfMemoryError': { ko: 'OutOfMemoryError 때 이 명령을 돌린다', cat: '장애 대비' },
	'XX:ErrorFile': { ko: 'JVM 크래시 기록(hs_err_pid*.log) 위치', cat: '장애 대비' },
	'XX:NativeMemoryTracking': { ko: '힙 밖 메모리 추적 (jcmd VM.native_memory 로 봄, 5~10% 느려짐)', cat: '장애 대비' },
	'XX:FlightRecorder': { ko: 'JFR 켜기 — JDK 13 부터 사용 중단 (JFR 은 늘 쓸 수 있다)', cat: '장애 대비', fix: { why: 'JDK 11+ 는 JFR 이 늘 들어 있어 켤 필요가 없다' } },
	'XX:StartFlightRecording': { ko: '시작하면서 JFR 기록 (8u262+ · 11+)', cat: '장애 대비' },
	'XX:OmitStackTraceInFastThrow': { ko: '자주 나는 예외의 스택트레이스 생략 (끄면 NPE 도 매번 스택이 남는다)', cat: '장애 대비' },
	'XX:PrintCommandLineFlags': { ko: 'JVM 이 고른 옵션(최대 힙·GC 등)을 시작할 때 출력', cat: '에이전트·진단' },
	'XX:PrintFlagsFinal': { ko: '모든 옵션의 최종 값을 출력', cat: '에이전트·진단' },
	'XX:UnlockExperimentalVMOptions': { ko: '실험 옵션 쓰기 (쓸 옵션보다 앞에)', cat: '에이전트·진단' },
	'XX:UnlockDiagnosticVMOptions': { ko: '진단 옵션 쓰기 (쓸 옵션보다 앞에)', cat: '에이전트·진단' },
	'XX:TieredCompilation': { ko: '단계별 JIT (기본 켜짐)', cat: 'JIT·실행' },
	'XX:TieredStopAtLevel': { ko: 'JIT 단계 제한 (1 이면 C1 만: 시작은 빠르고 최고 성능은 낮다)', cat: 'JIT·실행' },
	'XX:AggressiveOpts': { ko: '실험적 최적화 묶음 — JDK 11 에서 사용 중단, 12 에서 없어짐', cat: 'JIT·실행', fix: { why: 'JDK 12 에서 없어졌다 (넣던 최적화는 기본이 됐다)' } },
	'XX:UseBiasedLocking': { ko: '편향 잠금 — JDK 15 에서 사용 중단, 18 에서 없어짐', cat: 'JIT·실행', fix: { why: 'JDK 18 에서 없어졌다' } },
	'XX:UseFastAccessorMethods': { ko: 'JDK 9 에서 없어짐', cat: 'JIT·실행', fix: { why: 'JDK 9 에서 없어졌다' } },
	'XX:UseStringCache': { ko: 'JDK 8 에서 없어짐', cat: 'JIT·실행', fix: { why: 'JDK 8 에서 이미 무시되고 9 에서 없어졌다' } },
	'XX:OptimizeStringConcat': { ko: '문자열 + 최적화 (기본 켜짐)', cat: 'JIT·실행' },
	'XX:UseCodeCacheFlushing': { ko: '코드 캐시가 차면 오래된 코드를 비운다', cat: 'JIT·실행' },
	'XX:UseCompressedClassPointers': { ko: '압축 클래스 포인터 (기본 켜짐) — JDK 25 에서 사용 중단', cat: 'JIT·실행', fix: { why: 'JDK 25 에서 사용 중단 (기본으로 켜져 있다)' } },
	'XX:UseNUMA': { ko: 'NUMA 기계에서 메모리를 가까운 노드에 (libnuma 가 없으면 경고만)', cat: 'JIT·실행' },
	'XX:UseAppCDS': { ko: '앱 클래스 공유 — JDK 11 에서 늘 켜짐, 12 에서 옵션 없어짐', cat: 'JIT·실행', fix: { why: 'AppCDS 는 JDK 11 부터 늘 켜져 있다 (-XX:SharedArchiveFile 만)' } },
	'XX:SharedArchiveFile': { ko: 'CDS 아카이브 파일 (시작을 빠르게)', cat: 'JIT·실행' },
	Xshare: { ko: '클래스 데이터 공유 (auto 기본)', cat: 'JIT·실행' },
	Xverify: { ko: '바이트코드 검증 — none 은 JDK 13 에서 사용 중단', cat: 'JIT·실행', fix: { why: '검증 끄기는 JDK 13 부터 사용 중단 (안전하지 않다)' } },
	noverify: { ko: '바이트코드 검증 끄기 — JDK 13 에서 사용 중단', cat: 'JIT·실행', fix: { why: '검증 끄기는 JDK 13 부터 사용 중단 (안전하지 않다)' } },
	Xincgc: { ko: '점진 GC — JDK 9 에서 없어짐', cat: 'GC', fix: { why: 'JDK 9 에서 없어졌다' } },
	server: { ko: '서버 VM (64비트 JDK 는 늘 서버 VM 이라 아무 일도 하지 않는다)', cat: 'JIT·실행' },
	client: { ko: '클라이언트 VM (64비트 JDK 는 무시)', cat: 'JIT·실행' },
	d64: { ko: '64비트 VM — JDK 9 에서 없어짐', cat: 'JIT·실행', fix: { why: 'JDK 9 에서 없어졌다 (늘 64비트)' } },
	'add-opens': { ko: '모듈의 패키지를 리플렉션에 연다 (JDK 9+)', cat: '모듈', fix: { why: 'JDK 8 에는 모듈이 없다' } },
	'add-exports': { ko: '모듈의 패키지를 컴파일·실행에 내보낸다 (JDK 9+)', cat: '모듈', fix: { why: 'JDK 8 에는 모듈이 없다' } },
	'illegal-access': { ko: '모듈 밖 리플렉션 허용 — JDK 16 까지, 17 에서 없어짐', cat: '모듈', fix: { why: 'JDK 17 부터 무시: 필요한 패키지만 --add-opens 로 연다' } },
	'XX:EnableDynamicAgentLoading': { ko: '실행 중 에이전트 붙이기 허용 (JDK 21+ 는 붙일 때 경고)', cat: '에이전트·진단', fix: { why: 'JDK 8 에는 없는 옵션이다' } },
	javaagent: { ko: 'Java 에이전트 (APM·계측)', cat: '에이전트·진단' },
	'D:java.security.egd': { ko: '난수 원천 (JDK 8 의 SecureRandom 막힘 해결용, 11+ 는 거의 필요 없음)', cat: '시스템 속성' },
	'D:file.encoding': { ko: '기본 문자 인코딩 (JDK 18+ 는 기본이 UTF-8)', cat: '시스템 속성' },
	'D:user.timezone': { ko: 'JVM 기본 시간대', cat: '시스템 속성' },
	'D:java.net.preferIPv4Stack': { ko: 'IPv4 만 쓰기', cat: '시스템 속성' },
	'D:spring.profiles.active': { ko: 'Spring 활성 프로필', cat: '시스템 속성' }
};

export function meaning(f: Flag): { ko: string; cat: Cat } | null {
	const k = KB[f.key];
	if (k) return { ko: k.ko, cat: k.cat };
	if (f.key.startsWith('D:')) return { ko: `시스템 속성 ${f.key.slice(2)}`, cat: '시스템 속성' };
	return null;
}

// ── JDK 별 판정 (실제 JVM 결과) ──

export type Verdict = { status: Status; msg: string; known: boolean };

/** 이 옵션 하나를 그 JDK 에서 넘기면. Unlock… 이 앞에 있으면 「실험 옵션이라 켜야 함」 오류는 없어진다 */
export function verdict(f: Flag, jdk: Jdk, all: Flag[] = [f]): Verdict {
	const row = MATRIX[f.key];
	if (!row) return { status: 'ok', msg: '', known: false };
	let [status, msg] = row[jdk];
	if (status === 'error' && /is experimental and must be enabled/.test(msg)) {
		const unlock = all.find((x) => x.key === 'XX:UnlockExperimentalVMOptions' && x.on);
		const ok = row.unlocked?.[jdk];
		if (unlock && unlock.index < f.index && ok) [status, msg] = ok;
		else if (unlock) msg = `-XX:+UnlockExperimentalVMOptions 가 이 옵션보다 앞에 와야 한다 (${msg})`;
	}
	return { status, msg, known: true };
}

/** 경고의 종류: 곧 없어짐(deprecated) · 무시됨(이미 없어짐) · 그 밖(환경·권고) */
export function warnKind(msg: string): 'deprecated' | 'ignored' | 'other' {
	if (/ignoring option|ignoring obsolete|support was removed|Ignoring option/i.test(msg)) return 'ignored';
	if (/deprecated/i.test(msg)) return 'deprecated';
	return 'other';
}

// ── 옵션끼리 ──

export type Issue = { level: 'error' | 'warn' | 'info'; msg: string; flags?: string[] };

/** GC 를 고르는 옵션 → GC 이름 (jvmmem.ts 도 쓴다) */
export const GCS: Record<string, string> = {
	'XX:UseG1GC': 'G1',
	'XX:UseParallelGC': 'Parallel',
	'XX:UseParallelOldGC': 'Parallel',
	'XX:UseSerialGC': 'Serial',
	'XX:UseConcMarkSweepGC': 'CMS',
	'XX:UseParNewGC': 'CMS',
	'XX:UseZGC': 'ZGC',
	'XX:UseShenandoahGC': 'Shenandoah',
	'XX:UseEpsilonGC': 'Epsilon'
};

/** 같은 옵션이 여러 번이면 마지막이 이긴다 (실제 JVM: -Xmx256m -Xmx1g → 1g) */
export function effective(flags: Flag[]): Map<string, Flag> {
	const m = new Map<string, Flag>();
	for (const f of flags) m.set(f.key, f);
	return m;
}

export function crossChecks(flags: Flag[], jdk: Jdk): Issue[] {
	const out: Issue[] = [];
	const eff = effective(flags);
	const gcs = [...new Set([...eff.values()].filter((f) => GCS[f.key] && f.on).map((f) => GCS[f.key]))];
	if (gcs.length > 1)
		out.push({
			level: 'error',
			msg: `GC 를 ${gcs.length}개 골랐다 (${gcs.join(' · ')}): JVM 이 뜨지 않는다 — ${jdk === 8 ? 'Conflicting collector combinations' : 'Multiple garbage collectors selected'}`,
			flags: [...eff.values()].filter((f) => GCS[f.key] && f.on).map((f) => f.raw)
		});
	const xmx = sizeBytes(eff.get('Xmx')?.value);
	const xms = sizeBytes(eff.get('Xms')?.value);
	if (xmx != null && xms != null && xms > xmx)
		out.push({ level: 'error', msg: `-Xms(${eff.get('Xms')!.value}) 가 -Xmx(${eff.get('Xmx')!.value}) 보다 크다: JVM 이 뜨지 않는다 — Initial heap size set to a larger value than the maximum heap size`, flags: [eff.get('Xms')!.raw, eff.get('Xmx')!.raw] });
	for (const [k, f] of eff) {
		const dup = flags.filter((x) => x.key === k);
		if (dup.length > 1 && new Set(dup.map((x) => x.raw)).size > 1) out.push({ level: 'warn', msg: `${dup.map((x) => x.raw).join(' · ')}: 여러 번 넣으면 마지막(${f.raw})이 이긴다`, flags: dup.map((x) => x.raw) });
	}
	if (eff.has('Xmx') && (eff.has('XX:MaxRAMPercentage') || eff.has('XX:MaxRAM')))
		out.push({ level: 'warn', msg: `-Xmx 가 있으면 ${eff.has('XX:MaxRAMPercentage') ? '-XX:MaxRAMPercentage' : '-XX:MaxRAM'} 는 최대 힙에 쓰이지 않는다 (-Xmx 가 이긴다)`, flags: [eff.get('Xmx')!.raw] });
	if (eff.get('XX:HeapDumpOnOutOfMemoryError')?.on && !eff.has('XX:HeapDumpPath'))
		out.push({ level: 'info', msg: '-XX:HeapDumpPath 가 없어 힙 덤프는 작업 폴더에 남는다: 컨테이너면 지워지지 않는 볼륨을 가리키게' });
	if (eff.get('XX:ExitOnOutOfMemoryError')?.on && eff.get('XX:CrashOnOutOfMemoryError')?.on) out.push({ level: 'info', msg: 'ExitOnOutOfMemoryError 와 CrashOnOutOfMemoryError 를 함께 켰다: 하나만' });
	if (eff.get('XX:DisableExplicitGC')?.on) out.push({ level: 'info', msg: '-XX:+DisableExplicitGC: System.gc() 로 다이렉트 버퍼를 회수하던 라이브러리(Netty 등)는 힙 밖 메모리가 늘 수 있다' });
	return out;
}

// ── 고친 옵션 ──

/** JDK 8 의 GC 로그 옵션 → 9+ 의 -Xlog 하나 (실제 JDK 11·17·21·25 에서 뜨는지 시험: tests/docker/jvmflags.test.mjs) */
export function xlogFromLegacy(flags: Flag[]): string | null {
	const eff = effective(flags);
	const has = (k: string) => eff.get(k)?.on === true;
	const file = eff.get('Xloggc')?.value;
	const any = file || ['XX:PrintGC', 'XX:PrintGCDetails', 'XX:PrintGCDateStamps', 'XX:PrintGCTimeStamps', 'XX:PrintTenuringDistribution', 'XX:PrintGCApplicationStoppedTime', 'XX:PrintHeapAtGC', 'XX:PrintAdaptiveSizePolicy'].some(has);
	if (!any) return null;
	const what = [has('XX:PrintGCDetails') ? 'gc*' : 'gc'];
	if (has('XX:PrintTenuringDistribution')) what.push('gc+age=trace');
	if (has('XX:PrintGCApplicationStoppedTime')) what.push('safepoint');
	if (has('XX:PrintHeapAtGC')) what.push('gc+heap=debug');
	if (has('XX:PrintAdaptiveSizePolicy')) what.push('gc+ergo*=trace');
	const opts: string[] = [];
	if (file && has('XX:UseGCLogFileRotation')) {
		const n = eff.get('XX:NumberOfGCLogFiles')?.value;
		const size = eff.get('XX:GCLogFileSize')?.value;
		if (n) opts.push(`filecount=${n}`);
		if (size) opts.push(`filesize=${size.toLowerCase()}`);
	}
	// JDK 8 의 -Xloggc 파일 이름에는 %p·%t 를 쓸 수 있다: -Xlog 도 같은 뜻
	return `-Xlog:${what.join(',')}:${file ? `file=${file}` : 'stdout'}:time,uptime,level,tags${opts.length ? ':' + opts.join(',') : ''}`;
}

export type Change = { from: string; to: string; why: string };

/** 고른 JDK 에서 오류·무시·곧 없어짐이 없게 바꾼 옵션 (모르는 옵션·문제없는 옵션은 그대로) */
export function fixFor(flags: Flag[], jdk: Jdk): { args: string[]; changes: Change[] } {
	const args: string[] = [];
	const changes: Change[] = [];
	const xlog = jdk >= 11 ? xlogFromLegacy(flags) : null;
	let xlogPut = false;
	const eff = effective(flags);
	const zgcExperimental = jdk === 11 && eff.get('XX:UseZGC')?.on;
	let unlockPut = flags.some((f, i) => f.key === 'XX:UnlockExperimentalVMOptions' && f.on && i < flags.findIndex((g) => g.key === 'XX:UseZGC'));
	// 그 JDK 에서 오류·무시·곧 없어짐 (그대로 두면 안 되는 옵션)
	const isBad = (g: Flag) => {
		const v = verdict(g, jdk, flags);
		return v.known && (v.status === 'error' || (v.status === 'warn' && warnKind(v.msg) !== 'other'));
	};
	for (const f of flags) {
		// 같은 옵션이 여러 번이면 마지막만
		if (eff.get(f.key) !== f) {
			changes.push({ from: f.raw, to: '', why: '같은 옵션이 뒤에 또 있다 (마지막이 이긴다)' });
			continue;
		}
		const kb = KB[f.key];
		const v = verdict(f, jdk, flags);
		const bad = isBad(f);
		const need = kb?.needs ? eff.get(kb.needs) : undefined;
		if (need?.on && isBad(need)) {
			changes.push({ from: f.raw, to: '', why: `${need.raw} 를 바꾸면 쓸모가 없다` });
			continue;
		}
		if (kb?.fix === GC_LOG && xlog) {
			if (!xlogPut) {
				args.push(xlog);
				xlogPut = true;
			}
			changes.push({ from: f.raw, to: xlog, why: GC_LOG.why });
			continue;
		}
		if (f.key === 'XX:UseZGC' && zgcExperimental && !unlockPut) {
			args.push('-XX:+UnlockExperimentalVMOptions');
			unlockPut = true;
			changes.push({ from: f.raw, to: '-XX:+UnlockExperimentalVMOptions ' + f.raw, why: 'JDK 11 의 ZGC 는 실험 옵션이라 먼저 풀어야 한다' });
			args.push(f.raw);
			continue;
		}
		if (bad && kb?.fix) {
			const to = kb.fix.to ? kb.fix.to(f) : '';
			// 바꿀 옵션이 이미 있으면 (예: CMS → G1 인데 G1 이 있다) 넣지 않는다
			const dupTo = to && (args.includes(to) || flags.some((g) => g.raw === to));
			if (to && !dupTo) args.push(to);
			changes.push({ from: f.raw, to: dupTo ? '' : to, why: kb.fix.why });
			continue;
		}
		if (bad && v.status === 'error') {
			changes.push({ from: f.raw, to: '', why: `JDK ${jdk} 에서 JVM 이 뜨지 않는다: ${v.msg}` });
			continue;
		}
		args.push(f.raw);
	}
	// GC 를 둘 이상 고르면 JVM 이 뜨지 않는다: 마지막 것만 남긴다 (바꾼 뒤 기준: CMS → G1 등)
	const gcOf = (a: string) => {
		const f = parseFlag(a);
		return f?.on ? (GCS[f.key] ?? null) : null;
	};
	const gcAt = args.map((a, i) => ({ a, i, gc: gcOf(a) })).filter((x) => x.gc);
	const last = gcAt.at(-1);
	if (last && new Set(gcAt.map((x) => x.gc)).size > 1) {
		for (const x of gcAt.reverse()) {
			if (x.gc === last.gc) continue;
			args.splice(x.i, 1);
			changes.push({ from: x.a, to: '', why: `GC 는 하나만 고를 수 있다: 뒤에 있는 ${last.a} 를 남긴다` });
		}
	}
	return { args, changes };
}

// ── 한 번에 ──

export type Row = { flag: Flag; meaning: { ko: string; cat: Cat } | null; byJdk: Record<Jdk, Verdict> };
export type Analysis = { rows: Row[]; issues: Issue[]; fixed: { args: string[]; changes: Change[] }; xlog: string | null; starts: boolean };

export function analyze(text: string, jdk: Jdk): Analysis {
	const flags = parseFlags(text);
	const rows = flags.map((flag) => ({ flag, meaning: meaning(flag), byJdk: Object.fromEntries(JDKS.map((j) => [j, verdict(flag, j, flags)])) as Record<Jdk, Verdict> }));
	const issues = crossChecks(flags, jdk);
	const starts = !rows.some((r) => r.byJdk[jdk].status === 'error') && !issues.some((i) => i.level === 'error');
	return { rows, issues, fixed: fixFor(flags, jdk), xlog: xlogFromLegacy(flags), starts };
}

export const VERSIONS = MATRIX_VERSIONS;
