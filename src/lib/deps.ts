import { pushTo } from './utils.js';
// 의존성 트리 분석: `gradle dependencies` · `mvn dependency:tree` (-Dverbose 포함) 출력 → 트리, 버전 충돌, 같이 움직여야 할 라이브러리의 버전 어긋남,
// 함께 있으면 안 되는 라이브러리, 잘 알려진 취약 버전, 두 트리 비교.

export type Tool = 'gradle' | 'maven';

export type Dep = {
	id: number;
	/** 0 = 최상위(직접 의존성) */
	depth: number;
	group: string;
	artifact: string;
	/** 요청한 버전 (없으면 BOM·플랫폼이 정함) */
	requested?: string;
	/** 실제로 쓰는 버전 */
	version: string;
	scope?: string;
	type?: string;
	classifier?: string;
	optional?: boolean;
	/** Gradle (*): 이미 위에서 펼친 하위 트리 / Maven omitted for duplicate */
	repeated?: boolean;
	/** Gradle (c): 제약일 뿐 의존성이 아님 */
	constraint?: boolean;
	/** Gradle (n): 해석하지 않음 (선언용 구성) */
	unresolved?: boolean;
	failed?: boolean;
	/** Gradle project :x */
	project?: string;
	/** Maven -Dverbose: 충돌로 빠짐 (이긴 버전) */
	conflictWith?: string;
	/** Maven: dependencyManagement 가 바꾼 원래 버전 */
	managedFrom?: string;
	strictly?: boolean;
	line: number;
	parent?: number;
	children: number[];
};

export type Tree = { name: string; desc?: string; project?: string; root?: string; deps: Dep[]; tops: number[] };
export type Parsed = { tool: Tool; trees: Tree[]; insight?: boolean };

export const key = (d: { group: string; artifact: string }) => `${d.group}:${d.artifact}`;

// ── 버전 비교 (Maven ComparableVersion 을 단순하게) ──

const QUAL: Record<string, number> = { alpha: -5, a: -5, beta: -4, b: -4, milestone: -3, m: -3, rc: -2, cr: -2, snapshot: -1, '': 0, ga: 0, final: 0, release: 0, sp: 1 };
function tokens(v: string): (number | string)[] {
	return v
		.toLowerCase()
		.replace(/([a-z])(\d)/g, '$1.$2')
		.replace(/(\d)([a-z])/g, '$1.$2')
		.split(/[.\-_+]/)
		.filter(Boolean)
		.map((x) => (/^\d+$/.test(x) ? +x : x));
}
export function compareVersions(a: string, b: string): number {
	const x = tokens(a), y = tokens(b);
	for (let i = 0; i < Math.max(x.length, y.length); i++) {
		const p = x[i] ?? 0, q = y[i] ?? 0;
		if (p === q) continue;
		if (typeof p === 'number' && typeof q === 'number') return p - q;
		// 숫자 > 한정자(rc 등). 'jre'·'android' 같은 이름은 릴리스로 본다
		const r = (t: number | string) => (typeof t === 'number' ? 10 + t : (QUAL[t] ?? 0));
		const d = r(p) - r(q);
		if (d) return d;
		if (typeof p === 'string' && typeof q === 'string') return p < q ? -1 : 1;
	}
	return 0;
}
export const majorOf = (v: string) => (/^(\d+)/.exec(v)?.[1] ?? v);
const minorKey = (v: string) => /^(\d+(?:\.\d+)?)/.exec(v)?.[1] ?? v;

// ── 읽기 ──

const GRADLE_LINE = /^((?:[| ] {4})*)([+\\])--- (.*)$/;
const MAVEN_LINE = /^((?:[| ] {2})*)([+\\])- (.*)$/;

function parseGradleEntry(s: string): Partial<Dep> {
	const d: Partial<Dep> = {};
	let t = s.trim();
	const flag = (re: RegExp) => {
		const m = re.exec(t);
		if (m) t = t.replace(re, '').trim();
		return !!m;
	};
	if (flag(/ FAILED$/)) d.failed = true;
	if (flag(/ \(\*\)$/)) d.repeated = true;
	if (flag(/ \(c\)$/)) d.constraint = true;
	if (flag(/ \(n\)$/)) d.unresolved = true;
	if (flag(/ \(\*\)$/)) d.repeated = true;
	let m = /^project (\S+)(?: -> (\S+))?$/.exec(t);
	if (m) {
		d.project = m[1];
		d.group = 'project';
		d.artifact = m[1];
		d.version = '';
		return d;
	}
	t = t.replace(/\{strictly ([^}]+)\}/, (_, v) => {
		d.strictly = true;
		return v.trim();
	});
	t = t.replace(/\{require ([^}]+)\}|\{prefer ([^}]+)\}/, (_, a, b) => (a ?? b).trim());
	m = /^([^:\s]+):([^:\s]+)(?::(\S+))?(?: -> (\S+))?$/.exec(t);
	if (!m) {
		d.group = '?';
		d.artifact = t;
		d.version = '';
		return d;
	}
	d.group = m[1];
	d.artifact = m[2];
	d.requested = m[3];
	d.version = m[4] ?? m[3] ?? '';
	return d;
}

function parseMavenCoords(s: string): Partial<Dep> | undefined {
	// g:a:type[:classifier]:version[:scope]
	const p = s.split(':');
	if (p.length < 4) return;
	const d: Partial<Dep> = { group: p[0], artifact: p[1], type: p[2] };
	if (p.length >= 6) Object.assign(d, { classifier: p[3], version: p[4], scope: p[5] });
	else if (p.length === 5) Object.assign(d, { version: p[3], scope: p[4] });
	else d.version = p[3];
	return d;
}

function parseMavenEntry(s: string): Partial<Dep> | undefined {
	const t = s.trim();
	let d: Partial<Dep> | undefined;
	// (g:a:jar:1.0:compile - version managed from 0.9; omitted for conflict with 2.0)
	let m = /^\((\S+?)(?: - (.*))?\)$/.exec(t);
	let notes = '';
	if (m) {
		d = parseMavenCoords(m[1]);
		notes = m[2] ?? '';
	} else {
		m = /^(\S+?)(?: \(([^)]*)\))?( \(optional\))?$/.exec(t);
		if (!m) return;
		d = parseMavenCoords(m[1]);
		notes = m[2] ?? '';
		if (m[3] || /optional/.test(notes)) d && (d.optional = true);
	}
	if (!d) return;
	d.requested = d.version;
	let n: RegExpExecArray | null;
	if ((n = /omitted for conflict with ([^;)\s]+)/.exec(notes))) {
		d.conflictWith = n[1];
		d.repeated = true;
	}
	if (/omitted for duplicate|omitted for cycle/.test(notes)) d.repeated = true;
	if ((n = /version managed from ([^;)\s]+)/.exec(notes))) {
		d.managedFrom = n[1];
		d.requested = n[1];
	}
	return d;
}

export function parse(text: string): Parsed {
	const raw = text.replace(/\r\n?/g, '\n').replace(/\x1b\[[0-9;]*m/g, '').split('\n');
	const isMaven = raw.some((l) => /^(\[INFO\] )?(?:[| ] {2})*[+\\]- \S+:\S+:\S+:\S+/.test(l));
	const isGradle = raw.some((l) => GRADLE_LINE.test(l));
	if (isMaven && !isGradle) return { tool: 'maven', trees: parseMaven(raw) };
	const insight = raw.some((l) => /^\s+Selection reasons:|^ {2}Variant [\w-]+:/.test(l));
	return { tool: 'gradle', trees: parseGradle(raw), insight };
}

function attach(tree: Tree, d: Dep, stack: number[]) {
	stack.length = d.depth;
	const parent = d.depth > 0 ? stack[d.depth - 1] : undefined;
	if (parent !== undefined) {
		d.parent = parent;
		tree.deps[parent].children.push(d.id);
	} else tree.tops.push(d.id);
	stack[d.depth] = d.id;
	tree.deps.push(d);
}

function parseGradle(lines: string[]): Tree[] {
	const trees: Tree[] = [];
	let project: string | undefined;
	let cur: Tree | undefined;
	const stack: number[] = [];
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		let m = /^(?:Root project|Project) '?([^'\s]+)'?/.exec(l);
		if (m && /^-{10,}/.test(lines[i - 1] ?? '')) {
			project = /^Root project/.test(l) ? undefined : m[1];
			cur = undefined;
			continue;
		}
		m = GRADLE_LINE.exec(l);
		if (m) {
			if (!cur) {
				cur = { name: '(구성 이름 없음)', deps: [], tops: [] };
				trees.push(cur);
				// 앞 트리의 깊이 스택을 이어 쓰면 이 트리에 없는 부모를 가리킨다 (구성 이름 줄을 빼고 붙였을 때)
				stack.length = 0;
			}
			const depth = m[1].length / 5;
			const e = parseGradleEntry(m[3]);
			attach(cur, { id: cur.deps.length, depth, line: i + 1, children: [], group: '', artifact: '', version: '', ...e } as Dep, stack);
			continue;
		}
		m = /^([a-zA-Z][\w-]*)(?: - (.+?))?(?: \(n\))?$/.exec(l);
		if (m && (GRADLE_LINE.test(lines[i + 1] ?? '') || /^No dependencies/.test(lines[i + 1] ?? ''))) {
			cur = { name: m[1], desc: m[2], project, deps: [], tops: [] };
			trees.push(cur);
			stack.length = 0;
			continue;
		}
		if (!l.trim()) {
			cur = undefined;
			stack.length = 0;
		}
	}
	return trees.filter((t) => t.deps.length);
}

function parseMaven(lines: string[]): Tree[] {
	const trees: Tree[] = [];
	let cur: Tree | undefined;
	const stack: number[] = [];
	let module: string | undefined;
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i].replace(/^\[(INFO|WARNING)\] ?/, '');
		let m = /^--- (?:maven-)?dependency(?::[\w.-]+)?:tree[^@]*@ (\S+) ---/.exec(l);
		if (m) {
			module = m[1];
			cur = undefined;
			continue;
		}
		m = MAVEN_LINE.exec(l);
		if (m && cur) {
			const e = parseMavenEntry(m[3]);
			if (!e) continue;
			const depth = m[1].length / 3;
			attach(cur, { id: cur.deps.length, depth, line: i + 1, children: [], group: '', artifact: '', version: '', ...e } as Dep, stack);
			continue;
		}
		// 루트 줄: g:a:packaging:version (다음 줄이 트리)
		m = /^(\S+:\S+:\S+:\S+)$/.exec(l.trim());
		if (m && MAVEN_LINE.test((lines[i + 1] ?? '').replace(/^\[(INFO|WARNING)\] ?/, ''))) {
			const c = parseMavenCoords(m[1]);
			cur = { name: c ? `${c.group}:${c.artifact}` : m[1], root: m[1], project: module, deps: [], tops: [] };
			trees.push(cur);
			stack.length = 0;
		}
	}
	return trees;
}

// ── 분석 ──

export type Occ = { dep: Dep; path: Dep[] };
export type Lib = {
	key: string;
	group: string;
	artifact: string;
	/** 실제로 쓰는 버전 (Maven 은 이긴 버전) */
	version: string;
	requested: string[];
	occ: Dep[];
	scope?: string;
};
export type Conflict = {
	key: string;
	version: string;
	/** 요청한 버전 → 누가 */
	asks: { version: string; by: string; line: number }[];
	kind: 'up' | 'down' | 'major';
	managed?: boolean;
};
export type Finding = { level: 'error' | 'warning' | 'info'; title: string; facts: string[]; advice: string[]; keys: string[] };

export type Analysis = { tree: Tree; libs: Map<string, Lib>; conflicts: Conflict[]; findings: Finding[]; boot?: string; spring?: string };

export function pathOf(tree: Tree, d: Dep): Dep[] {
	const out: Dep[] = [];
	for (let c: Dep | undefined = d; c; c = c.parent !== undefined ? tree.deps[c.parent] : undefined) out.unshift(c);
	return out;
}
const label = (d: Dep) => (d.project ? `project ${d.project}` : `${d.group}:${d.artifact}${d.requested ? ':' + d.requested : ''}`);

export function analyze(tree: Tree, tool: Tool): Analysis {
	const libs = new Map<string, Lib>();
	for (const d of tree.deps) {
		if (d.project || d.constraint || d.group === '?') continue;
		const k = key(d);
		const won = d.conflictWith ?? d.version;
		let lib = libs.get(k);
		if (!lib) {
			lib = { key: k, group: d.group, artifact: d.artifact, version: won, requested: [], occ: [], scope: d.scope };
			libs.set(k, lib);
		}
		if (!d.conflictWith && !d.repeated) lib.version = d.version;
		if (d.requested && !lib.requested.includes(d.requested)) lib.requested.push(d.requested);
		lib.occ.push(d);
	}
	// Gradle 제약(c)만 있고 실제로 없는 라이브러리는 빼둔다 (위 루프에서 이미 제외)
	const conflicts: Conflict[] = [];
	for (const lib of libs.values()) {
		const asks = new Map<string, { version: string; by: string; line: number }>();
		for (const d of lib.occ) {
			const req = d.requested;
			if (!req || req === lib.version || /[+\[\](),]|latest/.test(req)) continue;
			const parent = d.parent !== undefined ? tree.deps[d.parent] : undefined;
			const by = parent ? label(parent) : '직접 선언';
			if (!asks.has(req + by)) asks.set(req + by, { version: req, by, line: d.line });
		}
		if (!asks.size) continue;
		const list = [...asks.values()];
		const down = list.some((a) => compareVersions(a.version, lib.version) > 0);
		const major = list.some((a) => majorOf(a.version) !== majorOf(lib.version) && /^\d/.test(a.version));
		conflicts.push({ key: lib.key, version: lib.version, asks: list, kind: major ? 'major' : down ? 'down' : 'up', managed: lib.occ.some((d) => d.managedFrom) });
	}
	const rank = { major: 0, down: 1, up: 2 };
	conflicts.sort((a, b) => rank[a.kind] - rank[b.kind] || a.key.localeCompare(b.key));
	const boot = libs.get('org.springframework.boot:spring-boot')?.version;
	const spring = libs.get('org.springframework:spring-core')?.version;
	const findings = [...familyFindings(libs), ...clashFindings(libs, boot), ...vulnFindings(libs)];
	if (tool === 'maven' && !tree.deps.some((d) => d.conflictWith || d.managedFrom) && tree.deps.length > 5)
		findings.push({ level: 'info', title: 'Maven 기본 출력에는 충돌로 빠진 버전이 보이지 않습니다', facts: ['이 출력에는 이긴 버전만 있음'], advice: ['누가 어떤 버전을 원했는지까지 보려면 mvn dependency:tree -Dverbose 출력을 넣으세요'], keys: [] });
	const downs = conflicts.filter((c) => c.kind !== 'up' && compareMax(c) > 0);
	if (downs.length)
		findings.unshift({
			level: 'warning',
			title: `원한 것보다 낮은 버전으로 정해진 라이브러리 ${downs.length}개`,
			facts: downs.slice(0, 8).map((c) => `${c.key}: ${c.asks.filter((a) => compareVersions(a.version, c.version) > 0).map((a) => `${a.by} 가 ${a.version}`).join(', ')} 를 원했지만 ${c.version}`),
			advice: [
				tool === 'maven' ? 'Maven 은 트리에서 가까운 선언이 이깁니다 (nearest wins): 직접 선언한 옛 버전이나 dependencyManagement 가 더 높은 요구를 눌렀습니다' : 'Gradle 은 보통 높은 버전을 고르므로, 낮아졌다면 직접 고정(strictly·force)·io.spring.dependency-management 플러그인·BOM 이 정한 것입니다',
				'낮은 버전을 받은 라이브러리가 새 API 를 부르면 실행 중 NoSuchMethodError·ClassNotFoundException 이 납니다',
				'일부러 고정한 게 아니면 직접 지정한 버전을 지우고 BOM 에 맡기세요'
			],
			keys: downs.map((c) => c.key)
		});
	return { tree, libs, conflicts, findings, boot, spring };
}
const compareMax = (c: Conflict) => c.asks.reduce((m, a) => Math.max(m, compareVersions(a.version, c.version)), -Infinity);

/** 같은 버전으로 움직여야 하는 라이브러리 묶음 */
const FAMILIES: { name: string; match: (l: Lib) => boolean; level?: 'minor' }[] = [
	{ name: 'Spring Framework', match: (l) => l.group === 'org.springframework' && /^spring-/.test(l.artifact) },
	{ name: 'Spring Boot', match: (l) => l.group === 'org.springframework.boot' },
	{ name: 'Jackson', match: (l) => /^com\.fasterxml\.jackson(\.|$)/.test(l.group) && l.artifact !== 'jackson-bom', level: 'minor' },
	{ name: 'Jackson 3', match: (l) => /^tools\.jackson(\.|$)/.test(l.group), level: 'minor' },
	{ name: 'Netty', match: (l) => l.group === 'io.netty' && /^netty-(?!tcnative)/.test(l.artifact) },
	{ name: 'Hibernate ORM', match: (l) => l.group === 'org.hibernate.orm' || (l.group === 'org.hibernate' && /^hibernate-(core|envers|jcache)$/.test(l.artifact)) },
	{ name: 'Tomcat', match: (l) => l.group === 'org.apache.tomcat.embed' },
	{ name: 'Micrometer', match: (l) => l.group === 'io.micrometer' && /^micrometer-(core|commons|observation|registry-)/.test(l.artifact) },
	{ name: 'SLF4J', match: (l) => l.group === 'org.slf4j', level: 'minor' },
	{ name: 'Logback', match: (l) => l.group === 'ch.qos.logback' },
	{ name: 'Log4j 2', match: (l) => l.group === 'org.apache.logging.log4j' },
	{ name: 'Kotlin', match: (l) => l.group === 'org.jetbrains.kotlin' && /^kotlin-(stdlib|reflect)/.test(l.artifact) },
	{ name: 'gRPC', match: (l) => l.group === 'io.grpc' },
	{ name: 'AWS SDK v2', match: (l) => l.group === 'software.amazon.awssdk' && !/^(bom|aws-crt)$/.test(l.artifact) },
	{ name: 'Spring Security', match: (l) => l.group === 'org.springframework.security' && /^spring-security-(core|web|config|crypto|oauth2-|saml2)/.test(l.artifact) }
];

function familyFindings(libs: Map<string, Lib>): Finding[] {
	const out: Finding[] = [];
	for (const f of FAMILIES) {
		const ms = [...libs.values()].filter(f.match).filter((l) => /^\d/.test(l.version));
		if (ms.length < 2) continue;
		const by = new Map<string, Lib[]>();
		for (const l of ms) {
			const k = f.level === 'minor' ? minorKey(l.version) : l.version;
			pushTo(by, k, l);
		}
		if (by.size < 2) continue;
		const groups = [...by.entries()].sort((a, b) => b[1].length - a[1].length);
		out.push({
			level: 'warning',
			title: `${f.name} 라이브러리 버전이 섞여 있습니다`,
			facts: groups.map(([v, ls]) => `${v}${f.level === 'minor' ? '.x' : ''}: ${ls.map((l) => l.artifact).slice(0, 6).join(', ')}${ls.length > 6 ? ` 외 ${ls.length - 6}개` : ''}`),
			advice: [`${f.name} 모듈은 같은 버전끼리 맞춰 써야 합니다. 하나만 직접 버전을 지정하면 나머지와 어긋납니다`, `BOM(${f.name === 'Jackson' ? 'com.fasterxml.jackson:jackson-bom' : f.name === 'Netty' ? 'io.netty:netty-bom' : f.name === 'AWS SDK v2' ? 'software.amazon.awssdk:bom' : '해당 프로젝트의 bom'})이나 Spring Boot 가 관리하는 버전 하나로 맞추세요`],
			keys: ms.map((l) => l.key)
		});
	}
	return out;
}

const SLF4J_PROVIDERS = ['ch.qos.logback:logback-classic', 'org.slf4j:slf4j-simple', 'org.slf4j:slf4j-reload4j', 'org.slf4j:slf4j-log4j12', 'org.slf4j:slf4j-jdk14', 'org.slf4j:slf4j-nop', 'org.apache.logging.log4j:log4j-slf4j2-impl', 'org.apache.logging.log4j:log4j-slf4j-impl'];

function clashFindings(libs: Map<string, Lib>, boot?: string): Finding[] {
	const out: Finding[] = [];
	const have = (k: string) => libs.has(k);
	const providers = SLF4J_PROVIDERS.filter(have);
	if (providers.length > 1)
		out.push({
			level: 'error',
			title: `SLF4J 구현이 ${providers.length}개 들어 있습니다`,
			facts: providers.map((k) => `${k}:${libs.get(k)!.version}`),
			advice: [
				'로그 구현은 하나만 있어야 합니다. 어느 것이 쓰일지 정해지지 않고 "Class path contains multiple SLF4J providers" 경고가 납니다',
				...(providers.includes('ch.qos.logback:logback-classic') ? ['Spring Boot 는 Logback 과 다른 구현이 함께 있으면 "LoggerFactory is not a Logback LoggerContext but Logback is on the classpath" 로 시작하지 못합니다'] : []),
				'원치 않는 구현을 끌어온 라이브러리에서 exclude 하세요'
			],
			keys: providers
		});
	if (have('org.apache.logging.log4j:log4j-to-slf4j') && (have('org.apache.logging.log4j:log4j-slf4j-impl') || have('org.apache.logging.log4j:log4j-slf4j2-impl')))
		out.push({ level: 'error', title: 'log4j-to-slf4j 와 log4j-slf4j(2)-impl 이 함께 있습니다', facts: ['Log4j → SLF4J 다리와 SLF4J → Log4j 다리가 서로를 부름'], advice: ['둘 중 하나를 exclude 하세요. Logback 을 쓰면 log4j-slf4j(2)-impl 을, Log4j2 를 쓰면 spring-boot-starter-logging 을 뺍니다'], keys: ['org.apache.logging.log4j:log4j-to-slf4j'] });
	if (have('commons-logging:commons-logging') && have('org.springframework:spring-jcl'))
		out.push({ level: 'warning', title: 'commons-logging 과 spring-jcl 이 함께 있습니다', facts: [`commons-logging:${libs.get('commons-logging:commons-logging')!.version}`, `spring-jcl:${libs.get('org.springframework:spring-jcl')!.version}`, '둘 다 org.apache.commons.logging 클래스를 담고 있음 (중복 클래스)'], advice: ['Spring 6.x 이하는 spring-jcl 이 그 역할을 하므로 commons-logging 은 exclude 하세요 (Spring Boot 가 시작할 때 경고를 냅니다)'], keys: ['commons-logging:commons-logging', 'org.springframework:spring-jcl'] });
	const pairs: [string, string, string][] = [
		['javax.servlet:javax.servlet-api', 'jakarta.servlet:jakarta.servlet-api', 'Servlet'],
		['javax.persistence:javax.persistence-api', 'jakarta.persistence:jakarta.persistence-api', 'JPA'],
		['javax.validation:validation-api', 'jakarta.validation:jakarta.validation-api', 'Bean Validation'],
		['javax.ws.rs:javax.ws.rs-api', 'jakarta.ws.rs:jakarta.ws.rs-api', 'JAX-RS']
	];
	const bootMajor = boot ? +majorOf(boot) : undefined;
	for (const [jx, jk, what] of pairs) {
		if (!have(jx)) continue;
		if (have(jk) || (bootMajor && bootMajor >= 3))
			out.push({ level: 'warning', title: `javax ${what} 가 들어 있습니다 (Spring Boot ${boot ?? '3+'} 은 jakarta)`, facts: [`${jx}:${libs.get(jx)!.version}`, ...(have(jk) ? [`${jk}:${libs.get(jk)!.version} 도 있음`] : [])], advice: ['javax.* 를 쓰는 라이브러리는 Spring Boot 3 이상에서 동작하지 않습니다. jakarta 지원 버전으로 올리세요', '그 라이브러리가 끌어온 것이면 트리에서 누가 가져왔는지 확인하세요'], keys: [jx] });
	}
	const dup: [string[], string][] = [
		[['org.bouncycastle:bcprov-jdk15on', 'org.bouncycastle:bcprov-jdk18on'], 'BouncyCastle 이 두 이름(jdk15on·jdk18on)으로 들어 있어 클래스가 겹칩니다. jdk15on 을 exclude 하세요'],
		[['mysql:mysql-connector-java', 'com.mysql:mysql-connector-j'], 'MySQL 드라이버가 옛 이름과 새 이름으로 둘 다 있습니다. mysql:mysql-connector-java 를 빼세요'],
		[['org.springframework.boot:spring-boot-starter-tomcat', 'org.springframework.boot:spring-boot-starter-undertow'], '내장 웹 서버가 둘입니다. 쓰지 않는 쪽을 exclude 하세요'],
		[['org.springframework.boot:spring-boot-starter-tomcat', 'org.springframework.boot:spring-boot-starter-jetty'], '내장 웹 서버가 둘입니다. 쓰지 않는 쪽을 exclude 하세요'],
		[['com.google.collections:google-collections', 'com.google.guava:guava'], 'google-collections 는 Guava 의 옛 이름이라 클래스가 겹칩니다'],
		[['org.hibernate:hibernate-core', 'org.hibernate.orm:hibernate-core'], 'Hibernate 5 와 6 이 함께 있습니다'],
		[['junit:junit', 'org.junit.vintage:junit-vintage-engine'], '']
	];
	for (const [ks, msg] of dup) if (msg && ks.every(have)) out.push({ level: 'warning', title: `함께 있으면 안 되는 라이브러리: ${ks.map((k) => k.split(':')[1]).join(' + ')}`, facts: ks.map((k) => `${k}:${libs.get(k)!.version}`), advice: [msg], keys: ks });
	if (have('log4j:log4j')) out.push({ level: 'warning', title: 'Log4j 1.x 가 들어 있습니다', facts: [`log4j:log4j:${libs.get('log4j:log4j')!.version}`], advice: ['2015년에 지원이 끝났고 알려진 취약점이 있습니다. 끌어온 라이브러리에서 exclude 하고 log4j-1.2-api 나 reload4j 로 바꾸세요'], keys: ['log4j:log4j'] });
	return out;
}

/** 잘 알려진 취약 버전 (전체 목록이 아님: 이름 있는 큰 취약점만) */
const VULNS: { key: string; below: string; from?: string; name: string; fix: string }[] = [
	{ key: 'org.apache.logging.log4j:log4j-core', from: '2.0', below: '2.17.1', name: 'Log4Shell (CVE-2021-44228 등)', fix: '2.17.1 이상' },
	{ key: 'org.springframework:spring-beans', from: '5.3.0', below: '5.3.18', name: 'Spring4Shell (CVE-2022-22965)', fix: '5.3.18 이상' },
	{ key: 'org.springframework:spring-beans', from: '5.0', below: '5.2.20', name: 'Spring4Shell (CVE-2022-22965)', fix: '5.2.20 이상' },
	{ key: 'org.apache.commons:commons-text', from: '1.5', below: '1.10.0', name: 'Text4Shell (CVE-2022-42889)', fix: '1.10.0 이상' },
	{ key: 'org.yaml:snakeyaml', below: '2.0', name: 'SnakeYAML 역직렬화 (CVE-2022-1471)', fix: '2.0 이상' },
	{ key: 'com.h2database:h2', from: '1.4.198', below: '2.1.210', name: 'H2 콘솔 원격 코드 실행 (CVE-2021-42392·CVE-2022-23221)', fix: '2.1.210 이상' },
	{ key: 'commons-collections:commons-collections', below: '3.2.2', name: '역직렬화 원격 코드 실행 (CVE-2015-7501)', fix: '3.2.2 이상 또는 commons-collections4' },
	{ key: 'com.fasterxml.jackson.core:jackson-databind', below: '2.9.10.8', name: '다형성 역직렬화 취약점 다수', fix: '2.12 이상' },
	{ key: 'org.apache.struts:struts2-core', below: '2.5.33', name: 'Struts 원격 코드 실행', fix: '최신 6.x' },
	{ key: 'ch.qos.logback:logback-classic', below: '1.2.13', name: 'Logback 직렬화 취약점 (CVE-2023-6378)', fix: '1.2.13·1.3.12·1.4.12 이상' },
	{ key: 'com.thoughtworks.xstream:xstream', below: '1.4.20', name: 'XStream 역직렬화 취약점 다수', fix: '1.4.20 이상' }
];

/** 그 버전에 해당하는 잘 알려진 취약점 */
export function knownVuln(key: string, version: string): { name: string; fix: string } | undefined {
	if (!/^\d/.test(version)) return;
	for (const v of VULNS) {
		if (v.key !== key || compareVersions(version, v.below) >= 0) continue;
		if (v.from && compareVersions(version, v.from) < 0) continue;
		return { name: v.name, fix: v.fix };
	}
}

function vulnFindings(libs: Map<string, Lib>): Finding[] {
	const out: Finding[] = [];
	for (const l of libs.values()) {
		const v = knownVuln(l.key, l.version);
		if (!v) continue;
		out.push({ level: 'error', title: `알려진 취약 버전: ${l.artifact} ${l.version}`, facts: [`${l.key}:${l.version}`, v.name], advice: [`${v.fix} 로 올리세요`, '여기서는 이름 있는 큰 취약점만 봅니다. 전체는 위의 「취약점 전체 검사」(OSV)나 OWASP Dependency-Check·GitHub Dependabot 으로 확인하세요'], keys: [l.key] });
	}
	return out;
}

// ── 고치기 스니펫 ──

export function snippets(lib: Lib, tree: Tree, tool: Tool, version = lib.version): { label: string; code: string }[] {
	const k = lib.key;
	// 이 라이브러리를 끌어오는 최상위 의존성
	const tops = [...new Set(lib.occ.map((d) => pathOf(tree, d)[0]).filter((d) => d && key(d) !== k && !d.project).map((d) => key(d)))];
	const out: { label: string; code: string }[] = [];
	if (tool === 'gradle') {
		out.push({ label: '버전 맞추기 (Gradle constraints)', code: `dependencies {\n    constraints {\n        implementation("${k}:${version}") {\n            because("버전 충돌 정리")\n        }\n    }\n}` });
		out.push({ label: '이 버전으로 고정 (strictly: 더 높은 요구도 무시)', code: `dependencies {\n    implementation("${k}") {\n        version { strictly("${version}") }\n    }\n}` });
		if (tops.length) out.push({ label: `빼기 (exclude): ${tops[0].split(':')[1]} 에서`, code: `implementation("${tops[0]}") {\n    exclude(group = "${lib.group}", module = "${lib.artifact}")\n}` });
		out.push({ label: '모든 구성에서 빼기', code: `configurations.all {\n    exclude(group = "${lib.group}", module = "${lib.artifact}")\n}` });
	} else {
		out.push({ label: '버전 맞추기 (dependencyManagement)', code: `<dependencyManagement>\n  <dependencies>\n    <dependency>\n      <groupId>${lib.group}</groupId>\n      <artifactId>${lib.artifact}</artifactId>\n      <version>${version}</version>\n    </dependency>\n  </dependencies>\n</dependencyManagement>` });
		if (tops.length) {
			const [g, a] = tops[0].split(':');
			out.push({ label: `빼기 (exclusion): ${a} 에서`, code: `<dependency>\n  <groupId>${g}</groupId>\n  <artifactId>${a}</artifactId>\n  <exclusions>\n    <exclusion>\n      <groupId>${lib.group}</groupId>\n      <artifactId>${lib.artifact}</artifactId>\n    </exclusion>\n  </exclusions>\n</dependency>` });
		}
	}
	return out;
}

// ── 두 트리 비교 ──

export type DiffRow = { key: string; before?: string; after?: string; kind: 'added' | 'removed' | 'up' | 'down' };
export function diffTrees(a: Analysis, b: Analysis): DiffRow[] {
	const out: DiffRow[] = [];
	for (const [k, l] of a.libs) {
		const m = b.libs.get(k);
		if (!m) out.push({ key: k, before: l.version, kind: 'removed' });
		else if (m.version !== l.version) out.push({ key: k, before: l.version, after: m.version, kind: compareVersions(m.version, l.version) > 0 ? 'up' : 'down' });
	}
	for (const [k, m] of b.libs) if (!a.libs.has(k)) out.push({ key: k, after: m.version, kind: 'added' });
	const r = { down: 0, removed: 1, added: 2, up: 3 };
	return out.sort((x, y) => r[x.kind] - r[y.kind] || x.key.localeCompare(y.key));
}

/** 여러 트리 중 기본으로 보여 줄 것: runtimeClasspath > compileClasspath > 첫 해석된 것 */
export function defaultTree(p: Parsed): number {
	const pref = ['runtimeClasspath', 'compileClasspath', 'productionRuntimeClasspath', 'testRuntimeClasspath'];
	for (const n of pref) {
		const i = p.trees.findIndex((t) => t.name === n);
		if (i >= 0) return i;
	}
	const i = p.trees.findIndex((t) => t.deps.some((d) => !d.unresolved));
	return Math.max(0, i);
}
