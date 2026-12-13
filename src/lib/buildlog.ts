// Gradle·Maven 빌드 실패 출력 분석. 실패한 태스크·골, 컴파일 오류 목록, 실패한 테스트, 의존성·플러그인을 못 받은 이유(DNS·인증·인증서·프록시),
// Java 버전 불일치(Gradle 실행 JVM·release·toolchain·class file version), 빌드 스크립트 오류를 확인한 사실과 추정 원인으로 나눠 적는다.
// stdout·stderr 가 뒤섞인 CI 로그, ANSI 색, GitHub Actions 시각 접두어도 읽는다.

import { featureOfMajor } from './javaver';

export type Tool = 'gradle' | 'maven' | 'unknown';
export type CompileError = { file: string; line?: number; col?: number; msg: string; detail: string[]; n: number; lang: 'java' | 'kotlin' };
export type TestFailure = { cls: string; method: string; kind: 'failure' | 'error'; exception?: string; message?: string; at?: string; n: number };
export type Finding = { level: 'error' | 'warning' | 'info' | 'success'; title: string; facts: string[]; causes: string[]; checks: { label: string; cmd: string }[]; lines: number[]; link?: { slug: string; label: string } };
export type Analysis = {
	tool: Tool;
	outcome: 'success' | 'fail' | 'unknown';
	lines: string[];
	failedTask?: string;
	wentWrong?: string;
	where?: string;
	compileErrors: CompileError[];
	tests: { total?: number; failed?: number; errors?: number; skipped?: number; failures: TestFailure[] };
	info: { gradle?: string; maven?: string; java?: string; took?: string; project?: string };
	findings: Finding[];
	key: Set<number>;
};

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const GHA_TS = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z ?/;

export function clean(text: string): string[] {
	return text
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((l) => l.replace(ANSI, '').replace(GHA_TS, ''));
}

const strip = (l: string) => l.replace(/^\[(INFO|ERROR|WARNING|WARN|DEBUG|FATAL)\]\s?/, '');

export function analyze(text: string): Analysis {
	const lines = clean(text);
	const all = lines.join('\n');
	const tool: Tool = /^\[(INFO|ERROR)\]|BUILD (SUCCESS|FAILURE)$|\bmvn\b|maven-[\w-]+-plugin|Apache Maven \d/m.test(all) ? 'maven' : /\* What went wrong:|BUILD (SUCCESSFUL|FAILED) in|> Task :|gradlew|Gradle \d+\.\d+|\bgradle\b/i.test(all) ? 'gradle' : 'unknown';
	const outcome: Analysis['outcome'] = /BUILD (FAILED|FAILURE)\b|FAILURE: Build failed|Build failed with an exception|\[ERROR\] Failed to execute goal|\[FATAL\]|Gradle requires JVM/.test(all) ? 'fail' : /BUILD SUCCESS(FUL)?\b/.test(all) ? 'success' : 'unknown';
	const key = new Set<number>();
	const find = (re: RegExp) => lines.findIndex((l) => re.test(l));
	const findAll = (re: RegExp) => lines.map((l, i) => (re.test(l) ? i : -1)).filter((i) => i >= 0);
	const mark = (...ns: number[]) => ns.forEach((n) => n >= 0 && key.add(n + 1));

	const info: Analysis['info'] = {};
	info.gradle = /gradle(?:-|\/|\.org\/)(\d+\.\d+(?:\.\d+)?)(?:\/|-bin|-all)/.exec(all)?.[1] ?? /^Gradle (\d+\.\d+(?:\.\d+)?)$/m.exec(all)?.[1];
	info.maven = /Apache Maven (\d+\.\d+\.\d+)/.exec(all)?.[1];
	info.took = /BUILD (?:SUCCESSFUL|FAILED) in ((?:\d+h )?(?:\d+m )?\d+m?s)/.exec(all)?.[1] ?? /Total time:\s+([\d.:]+ ?\w*)/.exec(all)?.[1];
	info.project = /on project ([\w.-]+)/.exec(all)?.[1] ?? /Building ([\w.-]+) [\d.]+[\w.-]*$/m.exec(all)?.[1];

	// ── Gradle: What went wrong / Where ──
	let wentWrong: string | undefined;
	let where: string | undefined;
	const ww = find(/^\* What went wrong:/);
	if (ww >= 0) {
		const body: string[] = [];
		for (let i = ww + 1; i < lines.length; i++) {
			const l = lines[i];
			if (/^\* (Try|Get more help|Exception is):|^BUILD FAILED/.test(l)) break;
			if (/^(Deprecated Gradle features|You can use '--warning-mode|For more on this, please refer|\d+ actionable tasks?:|To honour the JVM|Daemon will be stopped|\[Incubating\] Problems report)/.test(l)) continue;
			if (l.trim() || body.length) body.push(l);
			mark(i);
		}
		// stderr 가 늦게 찍혀 뒤로 밀린 "> Could not find …" 조각
		const tail = lines.slice(ww).findIndex((l) => /^\* Try:/.test(l));
		wentWrong = body.join('\n').trim();
		void tail;
		mark(ww);
	}
	const wh = find(/^\* Where:/);
	if (wh >= 0) {
		where = lines[wh + 1]?.trim();
		mark(wh, wh + 1);
	}
	const failedTask = /Execution failed for task '([^']+)'/.exec(all)?.[1] ?? /^> Task (\S+) FAILED/m.exec(all)?.[1] ?? /Failed to execute goal ([\w.-]+:[\w.-]+:[\w.-]+:[\w-]+)/.exec(all)?.[1];
	for (const i of findAll(/^> Task \S+ FAILED|Execution failed for task|Failed to execute goal|BUILD FAILED|BUILD FAILURE|FAILURE: Build failed/)) mark(i);

	// ── 컴파일 오류 ──
	const compileErrors: CompileError[] = [];
	for (let i = 0; i < lines.length; i++) {
		const l = strip(lines[i]);
		let m = /^(\S+\.java):(\d+): error: (.+)$/.exec(l) ?? null;
		let file: string, line: number | undefined, col: number | undefined, msg: string, lang: 'java' | 'kotlin' = 'java';
		if (m) [file, line, msg] = [m[1], +m[2], m[3]];
		else if ((m = /^(\S+\.java):\[(\d+),(\d+)\] (.+)$/.exec(l))) [file, line, col, msg] = [m[1], +m[2], +m[3], m[4]];
		else if ((m = /^e: (?:file:\/\/)?(\S+\.kts?):(\d+):(\d+):? (.+)$/.exec(l))) [file, line, col, msg, lang] = [m[1], +m[2], +m[3], m[4], 'kotlin'];
		else if ((m = /^e: (?:file:\/\/)?(\S+\.kts?): \((\d+), (\d+)\): (.+)$/.exec(l))) [file, line, col, msg, lang] = [m[1], +m[2], +m[3], m[4], 'kotlin'];
		else continue;
		if (compileErrors.some((c) => c.file === file && c.line === line && c.msg === msg)) continue;
		const detail: string[] = [];
		for (let j = i + 1; j < lines.length && j < i + 6; j++) {
			const d = strip(lines[j]);
			if (!d.trim() || /^\S+\.java:|^\d+ errors?$|^e: |^\[(INFO|ERROR)\] \S+\.java/.test(d) || /^\[INFO\]/.test(lines[j])) break;
			detail.push(d);
			mark(j);
		}
		mark(i);
		if (/\.gradle\.kts$|\.gradle$/.test(file)) continue; // 빌드 스크립트 오류는 따로 다룸
		compileErrors.push({ file, line, col, msg, detail, n: i + 1, lang });
	}

	// ── 테스트 ──
	const failures: TestFailure[] = [];
	const tests: Analysis['tests'] = { failures };
	let tm = /(\d+) tests? completed, (\d+) failed(?:, (\d+) skipped)?/.exec(all);
	if (tm) Object.assign(tests, { total: +tm[1], failed: +tm[2], skipped: tm[3] ? +tm[3] : undefined });
	const mvnRuns = [...all.matchAll(/Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)(?!.*-- in)/g)];
	if (mvnRuns.length) {
		const last = mvnRuns[mvnRuns.length - 1];
		Object.assign(tests, { total: +last[1], failed: +last[2], errors: +last[3], skipped: +last[4] });
	}
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		let m = /^(\S+) > (.+?)\(\)?\s*FAILED$/.exec(l) ?? /^(\S+) > (.+) FAILED$/.exec(l);
		if (m) {
			const ex = /^\s+([\w.$]+(?:Exception|Error|Failure|Failed\w*))(?::\s*(.*?))?(?: at (\S+:\d+))?$/.exec(lines[i + 1] ?? '');
			failures.push({ cls: m[1], method: m[2].replace(/\($/, ''), kind: ex && !/Assertion|ComparisonFailure|AssertionFailed/.test(ex[1]) ? 'error' : 'failure', exception: ex?.[1], message: ex?.[2], at: ex?.[3], n: i + 1 });
			mark(i, ex ? i + 1 : -1);
			continue;
		}
		m = /^\[ERROR\] ([\w.$]+)\.([\w$]+)(?:\(\))?\s+-- Time elapsed: .*<<< (FAILURE|ERROR)!$/.exec(l) ?? /^\[ERROR\] ([\w$]+)\(([\w.$]+)\)\s+Time elapsed: .*<<< (FAILURE|ERROR)!$/.exec(l);
		if (m) {
			const [cls, method] = /\(/.test(l) && !/--/.test(l) ? [m[2], m[1]] : [m[1], m[2]];
			const exl = lines[i + 1] ?? '';
			const ex = /^([\w.$]+)(?::\s*(.*))?$/.exec(exl);
			const at = lines.slice(i + 2, i + 30).find((x) => new RegExp(`\\bat ${cls.replace(/[$.]/g, '\\$&')}\\.`).test(x));
			failures.push({ cls, method, kind: m[3] === 'ERROR' ? 'error' : 'failure', exception: ex?.[1], message: ex?.[2], at: at ? /\(([^)]+)\)/.exec(at)?.[1] : undefined, n: i + 1 });
			mark(i, i + 1);
		}
	}
	tm = null;

	const a: Analysis = { tool, outcome, lines, failedTask, wentWrong, where, compileErrors, tests, info, findings: [], key };
	a.findings = rules(a, all, find, findAll, mark);
	return a;
}

type Find = (re: RegExp) => number;
type FindAll = (re: RegExp) => number[];

const GRADLE_JAVA: [number, string][] = [
	[25, '9.1'],
	[24, '8.14'],
	[23, '8.10'],
	[22, '8.8'],
	[21, '8.5'],
	[20, '8.3'],
	[19, '7.6'],
	[18, '7.5'],
	[17, '7.3'],
	[16, '7.0'],
	[15, '6.7'],
	[14, '6.3'],
	[13, '6.0'],
	[12, '5.4'],
	[11, '5.0']
];

function rules(a: Analysis, all: string, find: Find, findAll: FindAll, mark: (...n: number[]) => void): Finding[] {
	const out: Finding[] = [];
	const L = (re: RegExp) => findAll(re).map((i) => i + 1);
	const isG = a.tool === 'gradle';
	const add = (f: Finding) => {
		out.push(f);
		f.lines.forEach((n) => mark(n - 1));
	};

	// ── Java 버전 ──
	let m = /Gradle requires JVM (\d+) or later to run\. Your build is currently configured to use JVM (\d+)/.exec(all);
	if (m)
		add({
			level: 'error',
			title: `Gradle 을 돌리는 JVM 이 Java ${m[2]} 입니다 (이 Gradle 은 ${m[1]} 이상 필요)`,
			facts: [m[0]],
			causes: ['JAVA_HOME 이 옛 JDK 를 가리킵니다. 빌드할 프로젝트의 Java 버전과 Gradle 을 돌리는 JVM 은 따로입니다', 'IDE 에서는 Gradle JVM 설정(IntelliJ: Settings → Build Tools → Gradle → Gradle JVM)이 따로 있습니다', 'CI 이미지의 기본 JDK 가 옛 것일 수 있습니다 (actions/setup-java 의 java-version)'],
			checks: [{ label: '지금 쓰는 JDK', cmd: 'echo $JAVA_HOME && java -version' }, { label: '이 빌드에서만 JDK 바꾸기 (gradle.properties)', cmd: 'org.gradle.java.home=/path/to/jdk-21' }],
			lines: L(/Gradle requires JVM/)
		});
	m = /Unsupported class file major version (\d+)/.exec(all);
	if (m) {
		const java = featureOfMajor(+m[1]);
		const need = GRADLE_JAVA.find(([j]) => j === java)?.[1];
		add({
			level: 'error',
			title: `Unsupported class file major version ${m[1]} (Java ${java})`,
			facts: [m[0], ...(a.info.gradle ? [`Gradle ${a.info.gradle}`] : [])],
			causes: [isG ? `이 Gradle 이 Java ${java} 를 모릅니다. Java ${java} 로 Gradle 을 돌리려면 Gradle ${need ?? '최신'} 이상이 필요합니다 (gradle/wrapper/gradle-wrapper.properties 의 distributionUrl)` : `빌드 도구·플러그인(ASM 을 쓰는 것: jacoco·spotbugs·shade 등)이 Java ${java} class 를 모릅니다. 플러그인을 올리세요`, `또는 Gradle 을 돌리는 JDK 를 낮추고 toolchain 으로 Java ${java} 를 쓰세요`],
			checks: [{ label: 'wrapper 버전 올리기', cmd: `./gradlew wrapper --gradle-version ${need ?? 'latest'}` }],
			lines: L(/Unsupported class file major version/)
		});
	}
	m = /(?:error: )?(?:release|target|source) version (\d+) not supported|invalid (?:target|source) release: (\d+)/.exec(all);
	if (m) {
		const v = m[1] ?? m[2];
		add({
			level: 'error',
			title: `컴파일러가 Java ${v} 를 모름: 빌드하는 JDK 가 ${v} 보다 낮습니다`,
			facts: [m[0]],
			causes: [isG ? `build.gradle 의 options.release·sourceCompatibility·targetCompatibility 가 ${v} 인데 Gradle 이 쓰는 JDK 가 그보다 낮습니다. toolchain(java { toolchain { languageVersion = JavaLanguageVersion.of(${v}) } }) 을 쓰면 JDK 를 따로 찾습니다` : `pom.xml 의 java.version·maven.compiler.release 가 ${v} 인데 mvn 을 돌리는 JDK(JAVA_HOME) 가 그보다 낮습니다`, `CI 의 JDK 를 ${v} 이상으로 (actions/setup-java java-version)`],
			checks: [{ label: '빌드에 쓰는 JDK', cmd: isG ? './gradlew --version' : 'mvn -version' }],
			lines: L(/version \d+ not supported|invalid (target|source) release/)
		});
	}
	m = /Cannot find a Java installation on your machine \(([^)]*)\) matching: \{languageVersion=(\d+)[^}]*\}\.(.*)/.exec(all);
	if (m)
		add({
			level: 'error',
			title: `toolchain 이 Java ${m[2]} 를 찾지 못함`,
			facts: [`Gradle 이 찾은 곳: ${m[1]}`, m[3].trim()].filter(Boolean),
			causes: [`이 컴퓨터(또는 CI)에 Java ${m[2]} JDK 가 없습니다`, /download repositories have not been configured/i.test(m[3]) ? '자동으로 내려받게 하려면 settings.gradle 에 foojay-resolver 플러그인을 넣으세요' : '자동 내려받기가 꺼져 있거나 막혔습니다 (org.gradle.java.installations.auto-download)', '이미 설치했다면 org.gradle.java.installations.paths 로 알려 주세요'],
			checks: [{ label: 'settings.gradle.kts 에 추가', cmd: 'plugins { id("org.gradle.toolchains.foojay-resolver-convention") version "1.0.0" }' }, { label: 'Gradle 이 아는 JDK 목록', cmd: './gradlew -q javaToolchains' }],
			lines: L(/Cannot find a Java installation/)
		});
	m = /class file has wrong version (\d+)\.0, should be (\d+)\.0/.exec(all) ?? /has been compiled by a more recent version of the Java Runtime \(class file version (\d+)\.0\), this version of the Java Runtime only recognizes class file versions up to (\d+)\.0/.exec(all);
	if (m) {
		const [have, can] = [featureOfMajor(+m[1]), featureOfMajor(+m[2])];
		const cls = /bad class file: ([^\n]+)/.exec(all)?.[1] ?? /cannot access ([\w.$]+)/.exec(all)?.[1];
		add({ level: 'error', title: `Java ${have} 용으로 만든 class 를 Java ${can} 으로 읽으려 함`, facts: [m[0], ...(cls ? [`class: ${cls}`] : [])], causes: [`의존성이 Java ${have} 이상을 요구합니다 (예: Spring Framework 6·Spring Boot 3 은 Java 17, Hibernate 7 은 17). 프로젝트의 Java 를 ${have} 이상으로 올리거나 그 라이브러리의 옛 버전을 쓰세요`], checks: [], lines: L(/class file has wrong version|compiled by a more recent version/), link: { slug: 'jar', label: 'JAR 검사에서 class 버전 확인' } });
	}
	m = /Inconsistent JVM[- ]?[Tt]arget compatibility detected for tasks '(\w+)' \((\d+)\) and '(\w+)' \((\d+)\)/.exec(all);
	if (m) add({ level: 'error', title: `Java(${m[2]}) 와 Kotlin(${m[4]}) 의 JVM target 이 다름`, facts: [m[0]], causes: ['java toolchain 과 kotlin jvmToolchain 을 같은 버전으로 맞추세요'], checks: [{ label: 'build.gradle.kts', cmd: 'kotlin { jvmToolchain(21) }' }], lines: L(/Inconsistent JVM/) });

	// ── 의존성·플러그인 받기 ──
	const notFound = [...new Set([...all.matchAll(/Could not find ([\w.-]+:[\w.-]+:[\w.+-]+)\./g)].map((x) => x[1]))];
	const mvnNotFound = [...new Set([...all.matchAll(/Could not find artifact ([\w.-]+:[\w.-]+:\w+:(?:[\w-]+:)?[\w.+-]+) in ([\w.-]+) \(([^)]+)\)/g)].map((x) => `${x[1]} (${x[2]}: ${x[3]})`))];
	const transfer = [...all.matchAll(/(?:Could not transfer artifact|Could not GET|Could not HEAD|Could not get resource) '?([^'\n]+?)'?(?: from\/to ([\w.-]+) \(([^)]+)\))?[:.]\s*([^\n]*)/g)];
	const netReason = (s: string) =>
		/Name or service not known|UnknownHost|nodename nor servname|No such host|Temporary failure in name resolution/i.test(s)
			? 'dns'
			: /\b401\b|Unauthorized/i.test(s)
				? '401'
				: /\b403\b|Forbidden/i.test(s)
					? '403'
					: /PKIX path building failed|unable to find valid certification path|SSLHandshakeException|certificate/i.test(s)
						? 'pkix'
						: /timed out|Connect to .* failed|Connection refused|No route to host|proxy/i.test(s)
							? 'net'
							: /Blocked mirror|maven-default-http-blocker/i.test(s)
								? 'http-block'
								: /status code: 5\d\d|50\d/i.test(s)
									? '5xx'
									: '';
	const reasons = new Set(transfer.map((t) => netReason(t[0])).filter(Boolean));
	if (transfer.length && !reasons.size) {
		// Gradle 은 원인을 다음 줄(> …)에 적는다
		const r = netReason((a.wentWrong ?? '') + '\n' + a.lines.filter((l) => /^\s+> /.test(l)).join('\n'));
		if (r) reasons.add(r);
	}
	if (/Blocked mirror for repositories|maven-default-http-blocker/.test(all)) reasons.add('http-block');
	const resolveLines = L(/Could not find |Could not resolve [\w.-]+:|Could not transfer|Could not GET|Could not HEAD|Could not get resource|Could not resolve dependencies|Could not collect dependencies|Failed to read artifact descriptor|Blocked mirror/);
	if (notFound.length || mvnNotFound.length || reasons.size || transfer.length || (/Could not resolve all (files|dependencies) for configuration|Could not resolve dependencies for project|Could not collect dependencies/.test(all) && !/Cannot find a Java installation|toolchain/i.test(all))) {
		const facts = [...notFound.map((x) => `찾지 못함: ${x}`), ...mvnNotFound.map((x) => `찾지 못함: ${x}`)];
		const hosts = [...new Set(transfer.map((t) => (/https?:\/\/([^/'\s)]+)/.exec(t[0]) ?? [])[1]).filter(Boolean))];
		if (hosts.length) facts.push(`저장소: ${hosts.join(', ')}`);
		for (const t of transfer.slice(0, 2)) facts.push(t[0].trim().slice(0, 220));
		const causes: string[] = [];
		if (reasons.has('dns')) causes.push(`저장소 주소(${hosts.join(', ') || '?'})의 이름을 찾지 못했습니다: 사내망·VPN 밖이거나 주소 오타입니다. CI 라면 그 러너가 사내 저장소에 닿는지 보세요`);
		if (reasons.has('401')) causes.push(isG ? '저장소가 401: 계정이 없거나 틀립니다. repositories { maven { credentials { … } } } 와 ~/.gradle/gradle.properties·환경 변수의 값을 확인하세요' : '저장소가 401: ~/.m2/settings.xml 의 <server><id> 가 pom·mirror 의 저장소 id 와 같아야 합니다');
		if (reasons.has('403')) causes.push('저장소가 403: 계정은 맞지만 그 저장소·경로에 권한이 없습니다 (Nexus·Artifactory 권한)');
		if (reasons.has('pkix')) causes.push('PKIX path building failed: 회사 프록시·사내 저장소의 인증서를 JDK 가 믿지 못합니다. 사내 루트 인증서를 JDK cacerts 에 넣거나 -Djavax.net.ssl.trustStore 로 지정하세요');
		if (reasons.has('net')) causes.push('연결이 안 됩니다 (시간 초과·거부): 프록시가 필요한 망이면 systemProp.https.proxyHost(gradle.properties)·settings.xml <proxies> 를 설정하세요');
		if (reasons.has('http-block')) causes.push('Maven 3.8.1+ 는 http:// 저장소를 막습니다 (maven-default-http-blocker). 저장소를 https 로 바꾸세요');
		if (reasons.has('5xx')) causes.push('저장소 서버 오류(5xx): 잠시 뒤 다시 시도하거나 저장소 관리자에게 알리세요');
		if (!reasons.size && (notFound.length || mvnNotFound.length)) {
			causes.push('그 버전이 저장소에 없습니다: 좌표·버전 오타, 아직 배포 안 된 사내 라이브러리, 또는 그 저장소를 repositories 에 넣지 않음');
			if ([...notFound, ...mvnNotFound].some((x) => /SNAPSHOT/.test(x))) causes.push('SNAPSHOT 은 snapshot 저장소에만 있습니다');
			if (/central|repo\.maven\.apache\.org|mavenCentral|MavenRepo/.test(all) && [...notFound, ...mvnNotFound].some((x) => /^com\.example|internal|corp|company/i.test(x))) causes.push('사내 라이브러리로 보이는데 Maven Central 에서만 찾았습니다: 사내 저장소를 repositories 에 넣으세요');
		}
		if (/was cached in the local repository, resolution will not be reattempted|resolution will not be reattempted until the update interval/.test(all)) causes.push('실패가 로컬 저장소(~/.m2)에 기록되어 다시 시도하지 않습니다: mvn -U 로 강제로 다시 받으세요');
		if (/Repository [\w-]+ is disabled due to earlier error/.test(all)) causes.push('Gradle 은 한 번 실패한 저장소를 그 빌드 동안 끕니다: 첫 오류가 진짜 원인입니다');
		if (/offline mode|--offline|Cannot access .* in offline mode/i.test(all)) causes.push('오프라인 모드(--offline·-o)라 새로 받지 않았습니다');
		add({
			level: 'error',
			title: `의존성을 받지 못함${notFound.length + mvnNotFound.length ? ` (${notFound.length + mvnNotFound.length}개)` : ''}`,
			facts,
			causes,
			checks: isG ? [{ label: '어디서 찾았는지 자세히', cmd: './gradlew build --refresh-dependencies --info | grep -i -E "Could not|Resource missing"' }, { label: '그 의존성이 어디서 왔는지', cmd: './gradlew dependencyInsight --dependency <artifactId> --configuration compileClasspath' }] : [{ label: '실패 기록 무시하고 다시 받기', cmd: 'mvn -U package' }, { label: '저장소·미러·계정 확인', cmd: 'mvn help:effective-settings' }],
			lines: resolveLines.slice(0, 8),
			link: reasons.has('pkix') ? { slug: 'tls', label: 'TLS 분석기로 저장소 인증서 확인' } : undefined
		});
	}
	m = /Plugin \[id: '([^']+)'(?:, version: '([^']+)')?\] was not found in any of the following sources/.exec(all);
	if (m)
		add({
			level: 'error',
			title: `Gradle 플러그인을 찾지 못함: ${m[1]}${m[2] ? ` ${m[2]}` : ''}`,
			facts: [m[0]],
			causes: [m[2] ? `그 버전(${m[2]})이 Gradle Plugin Portal 에 없습니다: 버전 오타 (Spring Boot 는 3.5.x·4.0.x 식)` : '버전을 적지 않았는데 settings.gradle 의 pluginManagement 에도 버전이 없습니다', '사내 저장소에만 있는 플러그인이면 settings.gradle 의 pluginManagement { repositories { … } } 에 그 저장소를 넣으세요', '프록시·사내망 문제로 plugins.gradle.org 에 닿지 못해도 이렇게 나옵니다'],
			checks: [],
			lines: L(/was not found in any of the following sources/)
		});
	m = /Plugin ([\w.-]+:[\w.-]+:[\w.-]+) or one of its dependencies could not be resolved/.exec(all);
	if (m) add({ level: 'error', title: `Maven 플러그인을 받지 못함: ${m[1]}`, facts: [m[0], ...(/Could not find artifact [^\n]+/.exec(all)?.[0] ? [/Could not find artifact [^\n]+/.exec(all)![0]] : [])], causes: ['플러그인 버전 오타이거나 그 버전이 없습니다', '사내 저장소에만 있으면 <pluginRepositories> 또는 settings.xml 의 mirror 를 확인하세요'], checks: [], lines: L(/could not be resolved|Could not find artifact/) });

	// ── 빌드 스크립트 ──
	if (/Script compilation errors?:/.test(all)) {
		const refs = [...new Set([...all.matchAll(/Unresolved reference:? '?([\w.]+)'?/g)].map((x) => x[1]))];
		const lineInfo = [...all.matchAll(/Line (\d+):\s+(.+)/g)].map((x) => `${x[1]}번 줄: ${x[2].trim()}`);
		const known: Record<string, string> = { implementaton: 'implementation', implmentation: 'implementation', testImplementaion: 'testImplementation', compileOnyl: 'compileOnly', runtimeOnyl: 'runtimeOnly' };
		const causes: string[] = [];
		for (const r of refs) {
			if (known[r]) causes.push(`'${r}' 는 '${known[r]}' 의 오타로 보입니다`);
			else if (/^(implementation|api|compileOnly|runtimeOnly|testImplementation|annotationProcessor)$/.test(r)) causes.push(`'${r}' 구성을 만드는 플러그인(java·java-library)이 plugins { } 에 없습니다`);
			else if (/^(kapt|ksp)$/.test(r)) causes.push(`'${r}' 를 쓰려면 kotlin("kapt")·com.google.devtools.ksp 플러그인이 필요합니다`);
			else if (r === 'compile' || r === 'testCompile' || r === 'runtime') causes.push(`'${r}' 구성은 Gradle 7 에서 없어졌습니다: implementation·testImplementation·runtimeOnly 로 바꾸세요`);
		}
		if (!causes.length) causes.push('Kotlin DSL 문법·이름 오류입니다. 표시된 줄을 확인하세요 (Groovy 문법을 .kts 에 그대로 쓴 경우가 흔함: 작은따옴표 문자열, 괄호 없는 메서드 호출)');
		add({ level: 'error', title: '빌드 스크립트 컴파일 오류', facts: [...(a.where ? [a.where] : []), ...lineInfo, ...refs.map((r) => `알 수 없는 이름: ${r}`)], causes, checks: [], lines: L(/Script compilation error|Unresolved reference|^\s*Line \d+:/) });
	} else if (/Could not compile (build|settings) file|A problem occurred evaluating (root )?project|A problem occurred configuring (root )?project/.test(all) && !out.length) {
		add({ level: 'error', title: '빌드 스크립트를 실행하다 실패', facts: [a.where ?? '', (a.wentWrong ?? '').split('\n').slice(0, 4).join(' / ')].filter(Boolean), causes: ['아래 "What went wrong" 의 가장 안쪽(> 가 가장 많은) 줄이 원인입니다'], checks: [{ label: '스택까지 보기', cmd: './gradlew build --stacktrace' }], lines: L(/A problem occurred|Could not compile/) });
	}
	m = /Non-parseable POM ([^:]+): ([^\n]+?)(?: @ line (\d+), column (\d+))?$/m.exec(all);
	if (m) add({ level: 'error', title: 'pom.xml 을 읽지 못함 (XML 문법 오류)', facts: [`${m[1]}${m[3] ? ` ${m[3]}번 줄 ${m[4]}번째 칸` : ''}`, m[2].replace(/\s+@\s*$/, '')], causes: ['여닫는 태그 이름이 다르거나(대소문자 포함), 닫지 않은 태그, & < 같은 특수 문자가 그대로 들어 있습니다'], checks: [], lines: L(/Non-parseable POM/) });
	m = /Non-resolvable parent POM for ([^:]+:[^:]+:[^:]+): ([^\n]+)/.exec(all);
	if (m) add({ level: 'error', title: '부모 POM 을 받지 못함', facts: [m[0].slice(0, 300)], causes: ['<parent> 의 버전 오타(spring-boot-starter-parent 버전), 사내 부모 POM 이면 저장소 설정, 멀티 모듈이면 relativePath'], checks: [], lines: L(/Non-resolvable parent POM/) });
	const missingVer = [...all.matchAll(/'dependencies\.dependency\.version' for ([\w.:-]+) is missing/g)].map((x) => x[1]);
	if (missingVer.length) add({ level: 'error', title: `버전이 없는 의존성 ${missingVer.length}개`, facts: missingVer, causes: ['이 의존성의 버전을 관리해 주는 BOM(spring-boot-starter-parent·dependencyManagement)이 없습니다. 버전을 적거나 BOM 을 import 하세요'], checks: [], lines: L(/dependency\.version' for/) });

	// ── 컴파일 오류 ──
	if (a.compileErrors.length) {
		const causes: string[] = [];
		const msgs = a.compileErrors.map((e) => e.msg + ' ' + e.detail.join(' '));
		const pkgs = [...new Set(msgs.flatMap((s) => [...s.matchAll(/package ([\w.]+) does not exist/g)].map((x) => x[1])))];
		const javax = pkgs.filter((p) => /^javax\.(persistence|servlet|validation|annotation|transaction|xml\.bind|ws\.rs|inject|mail|websocket)/.test(p));
		if (javax.length) causes.push(`${javax.join(', ')}: Spring Boot 3 부터는 jakarta.* 입니다. import 를 jakarta 로 바꾸세요 (IntelliJ: Refactor → Migrate Packages and Classes → Java EE to Jakarta EE)`);
		const otherPkgs = pkgs.filter((p) => !javax.includes(p));
		if (otherPkgs.length) causes.push(`package ${otherPkgs.join(', ')} does not exist: 그 라이브러리가 의존성에 없거나 compileOnly·runtimeOnly·test 범위에만 있습니다`);
		if (msgs.some((s) => /cannot find symbol/.test(s))) {
			const syms = [...new Set(msgs.flatMap((s) => [...s.matchAll(/symbol:\s+(\w+)\s+([\w.<>]+)/g)].map((x) => `${x[1]} ${x[2]}`)))];
			causes.push(`cannot find symbol${syms.length ? ` (${syms.slice(0, 5).join(', ')})` : ''}: 이름 오타·import 빠짐·지워진 메서드. Lombok 의 getter·builder 라면 annotationProcessor("org.projectlombok:lombok") 가 빠졌는지 보세요`);
		}
		if (msgs.some((s) => /incompatible types/.test(s))) causes.push('incompatible types: 반환·대입하는 값의 타입이 다릅니다');
		if (msgs.some((s) => /method does not override or implement/.test(s))) causes.push('@Override 대상 메서드가 상위 타입에 없습니다: 라이브러리를 올리면서 시그니처가 바뀌었는지 보세요 (예: WebSecurityConfigurerAdapter 제거)');
		if (msgs.some((s) => /unreported exception/.test(s))) causes.push('unreported exception: 검사 예외를 잡거나 throws 에 넣으세요');
		if (msgs.some((s) => /is deprecated and marked for removal|has been deprecated and marked for removal/.test(s))) causes.push('제거 예정 API 를 쓰고 있고 -Werror 로 오류가 되었습니다');
		if (msgs.some((s) => /Unresolved reference/.test(s))) causes.push('Kotlin Unresolved reference: 이름 오타·import 빠짐·의존성 없음');
		const files = [...new Set(a.compileErrors.map((e) => e.file.replace(/^.*\/src\//, 'src/')))];
		add({ level: 'error', title: `컴파일 오류 ${a.compileErrors.length}개 (파일 ${files.length}개)`, facts: a.compileErrors.slice(0, 6).map((e) => `${e.file.replace(/^.*\/src\//, 'src/')}${e.line ? `:${e.line}` : ''} — ${e.msg}`), causes, checks: [], lines: a.compileErrors.slice(0, 6).map((e) => e.n) });
	}

	// ── 테스트 ──
	const t = a.tests;
	if (t.failures.length || (t.failed ?? 0) + (t.errors ?? 0) > 0) {
		const causes: string[] = [];
		const ex = t.failures.map((f) => `${f.exception ?? ''} ${f.message ?? ''}`).join('\n') + '\n' + all;
		if (/Failed to load ApplicationContext|ApplicationContext failure threshold|Error creating bean with name/.test(ex)) causes.push('Failed to load ApplicationContext: @SpringBootTest 가 컨텍스트를 못 띄웠습니다. 아래 Caused by 를 시작 로그 분석기에 넣어 보세요');
		if (/Could not find a valid Docker environment|DockerClientProviderStrategy|Testcontainers/i.test(ex)) causes.push('Testcontainers 가 Docker 를 찾지 못했습니다: CI 러너에 Docker 가 없거나 소켓 권한이 없습니다');
		if (/expected: <|but was: <|expected:<|ComparisonFailure|AssertionFailedError/.test(ex)) causes.push('단언 실패: 기대값과 실제값이 다릅니다. 시간대·정렬 순서·로캘(소수점·통화)처럼 환경에 따라 바뀌는 값인지 보세요');
		if (/NullPointerException/.test(ex)) causes.push('NullPointerException: 목(mock)이 설정되지 않았거나 테스트 데이터가 없습니다');
		if (/Connection refused|UnknownHost|Communications link failure/.test(ex)) causes.push('테스트가 실제 DB·외부 서버에 연결하려 합니다: CI 에는 그 서버가 없습니다');
		const total = t.total !== undefined ? `${t.total}개 중 ` : '';
		const bad = (t.failed ?? 0) + (t.errors ?? 0) || t.failures.length;
		add({
			level: 'error',
			title: `테스트 실패 ${total}${bad}개`,
			facts: t.failures.slice(0, 8).map((f) => `${f.cls.replace(/^.*\./, '')}.${f.method}: ${f.exception?.replace(/^.*\./, '') ?? (f.kind === 'error' ? '오류' : '실패')}${f.message ? ` — ${f.message.slice(0, 160)}` : ''}${f.at ? ` (${f.at})` : ''}`),
			causes,
			checks: isG ? [{ label: '실패한 테스트만 다시', cmd: `./gradlew test --tests '${t.failures[0]?.cls ?? '*'}' -i` }, { label: '보고서', cmd: 'build/reports/tests/test/index.html' }] : [{ label: '실패한 테스트만 다시', cmd: `mvn test -Dtest='${t.failures[0]?.cls.replace(/^.*\./, '') ?? '*'}'` }, { label: '보고서', cmd: 'target/surefire-reports/' }],
			lines: t.failures.slice(0, 8).map((f) => f.n),
			link: /Failed to load ApplicationContext/.test(ex) ? { slug: 'spring-startup', label: '시작 로그 분석기' } : undefined
		});
	}
	if (/No tests found for given includes|No matching tests found|No tests to run/.test(all)) add({ level: 'warning', title: '실행된 테스트가 없음', facts: [find(/No tests found|No matching tests|No tests to run/) >= 0 ? a.lines[find(/No tests found|No matching tests|No tests to run/)] : ''], causes: ['Gradle: tasks.test { useJUnitPlatform() } 이 없으면 JUnit 5 테스트를 못 찾습니다', '--tests·-Dtest 의 이름이 틀렸습니다'], checks: [], lines: L(/No tests found|No matching tests|No tests to run/) });

	// ── 기타 ──
	if (/OutOfMemoryError: (Java heap space|Metaspace|GC overhead limit exceeded)/.test(all) || /Daemon disappeared unexpectedly|Gradle build daemon disappeared unexpectedly|The daemon has terminated unexpectedly/.test(all))
		add({ level: 'error', title: '빌드 프로세스 메모리 부족', facts: [/OutOfMemoryError: [^\n]+/.exec(all)?.[0] ?? /Gradle build daemon disappeared unexpectedly[^\n]*/.exec(all)?.[0] ?? ''].filter(Boolean), causes: [isG ? 'Gradle 데몬 힙이 모자랍니다: gradle.properties 에 org.gradle.jvmargs=-Xmx2g -XX:MaxMetaspaceSize=512m' : 'MAVEN_OPTS=-Xmx2g', '데몬이 말없이 사라졌다면 CI 컨테이너 메모리 한도에 걸려 OOM killer 가 죽인 것입니다 (dmesg·kubectl describe 의 OOMKilled)', '테스트 JVM 이면 tasks.test { maxHeapSize = "1g" } / surefire argLine'], checks: [], lines: L(/OutOfMemoryError|daemon disappeared|terminated unexpectedly/i) });
	if (/Timeout waiting to lock/.test(all)) add({ level: 'warning', title: 'Gradle 캐시 잠금 대기 시간 초과', facts: [/Timeout waiting to lock[^\n]*/.exec(all)![0]], causes: ['다른 Gradle 프로세스(IDE 동기화·다른 빌드)가 같은 캐시를 잡고 있습니다. 그 프로세스를 끝내거나 ./gradlew --stop'], checks: [{ label: '데몬 모두 끝내기', cmd: './gradlew --stop' }], lines: L(/Timeout waiting to lock/) });
	m = /Main class name has not been configured and it could not be resolved|Unable to find main class|Unable to find a single main class from the following candidates \[([^\]]+)\]/.exec(all);
	if (m) add({ level: 'error', title: m[1] ? 'main 클래스가 여러 개' : 'main 클래스를 찾지 못함 (bootJar·repackage)', facts: [m[0]], causes: [m[1] ? `후보: ${m[1]}. springBoot { mainClass = "…" } 또는 <start-class> 로 하나를 정하세요` : '@SpringBootApplication 과 main 메서드가 있는 클래스가 없습니다 (라이브러리 모듈이면 bootJar 를 끄고 jar 를 켜세요)'], checks: [], lines: L(/Main class name|Unable to find (a single )?main class/) });
	if (/Could not create the Java Virtual Machine|Unrecognized VM option|Unrecognized option: /.test(all)) add({ level: 'error', title: 'JVM 옵션 오류', facts: [/(Unrecognized VM option|Unrecognized option)[^\n]*/.exec(all)?.[0] ?? ''], causes: ['JDK 버전에서 없어진 옵션입니다 (예: -XX:MaxPermSize 는 Java 8 부터, -XX:+UseConcMarkSweepGC 는 Java 14 부터 없음). gradle.properties·MAVEN_OPTS·JAVA_TOOL_OPTIONS 를 보세요'], checks: [], lines: L(/Unrecognized|Could not create the Java Virtual Machine/) });
	if (/Deprecated Gradle features were used in this build, making it incompatible with Gradle (\d+)/.test(all)) {
		const v = /incompatible with Gradle (\d+)/.exec(all)![1];
		add({ level: 'info', title: `Gradle ${v} 에서 안 될 기능을 쓰는 중`, facts: [], causes: [`지금은 경고뿐입니다. Gradle ${v} 로 올리기 전에 --warning-mode all 로 어느 줄인지 보세요`], checks: [{ label: '경고 자세히', cmd: './gradlew build --warning-mode all' }], lines: [] });
	}

	// 아무 규칙에도 안 걸린 실패: What went wrong 을 그대로
	if (a.outcome === 'fail' && !out.some((f) => f.level === 'error')) {
		const deep = (a.wentWrong ?? '').split('\n').filter((l) => l.trim()).sort((x, y) => (y.match(/^\s*>/)?.[0].length ?? 0) - (x.match(/^\s*>/)?.[0].length ?? 0) || (y.search(/\S/) - x.search(/\S/)))[0];
		const mvnErr = a.lines.map(strip).find((l, i) => /^\[ERROR\]/.test(a.lines[i]) && l.trim() && !/^(To see the full|Re-run Maven|For more information|\[Help|-> \[Help|\s*$)/.test(l));
		add({ level: 'error', title: '빌드 실패', facts: [deep?.trim() ?? mvnErr ?? '오류 문단을 찾지 못했습니다'].filter(Boolean), causes: ['가장 안쪽의 원인 줄(> 가 가장 많이 붙은 줄, 또는 Caused by)을 기준으로 찾아보세요'], checks: [isG ? { label: '스택까지 보기', cmd: './gradlew build --stacktrace' } : { label: '스택까지 보기', cmd: 'mvn -e package' }], lines: [] });
	}
	if (a.outcome === 'success' && !out.some((f) => f.level === 'error' || f.level === 'warning')) out.unshift({ level: 'success', title: `빌드 성공${a.info.took ? ` (${a.info.took})` : ''}`, facts: [], causes: [], checks: [], lines: [] });
	return out;
}
