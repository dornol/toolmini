// Spring Boot 업그레이드 검사: application.yml·properties 의 키, Java·Kotlin 코드의 import·API, pom.xml·build.gradle 을 읽어
// 올릴 버전에서 이름이 바뀌었거나 없어진 것을 짚는다.
// 설정 키·클래스 이동·스타터는 Boot jar 의 메타데이터에서 만든 boot-meta.ts(scripts/boot-metadata.mjs),
// 코드 규칙은 Spring Security 6.5/7.0·spring-web 6.2/7.0 jar 를 javap 로 확인한 것.
import { VERSIONS, MAPS, KEYS, CLASSES, STARTERS, MODULES } from './boot-meta';
import { parseYaml, parseProperties, toYaml, type ConfigDoc } from './config';

export const MINORS = VERSIONS.map((v) => v.split('.').slice(0, 2).join('.'));
export const vIndex = (minor: string) => MINORS.indexOf(minor);

export type Kind = 'key-renamed' | 'key-removed' | 'key-deprecated' | 'key-unknown' | 'value' | 'jakarta' | 'class-moved' | 'class-removed' | 'api' | 'starter' | 'java' | 'factories';
export type Issue = {
	level: 'error' | 'warning' | 'info';
	kind: Kind;
	file: string;
	line: number;
	/** 문제의 키·클래스·코드 조각 */
	subject: string;
	title: string;
	detail?: string;
	/** 바꿀 값 (키·클래스·import) */
	replacement?: string;
	/** 이 변화가 생긴 버전 */
	at?: string;
};
export type FileResult = { name: string; kind: 'yaml' | 'properties' | 'code' | 'build' | 'factories' | 'unknown'; issues: Issue[]; rewritten?: string; renamed?: number; dropped?: number; error?: string };
export type Result = { files: FileResult[]; issues: Issue[]; detected?: { version?: string; java?: string; file: string }; notes: { at: string; items: string[] }[] };

// ── 설정 키 ──

/** Spring 의 느슨한 바인딩: camelCase·snake_case·대문자 → kebab-case 소문자, [0] 같은 인덱스는 떼고 본다 */
export function canonical(key: string): string {
	return key
		.split('.')
		.map((seg) => seg.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/_/g, '-').toLowerCase())
		.join('.');
}
const noIndex = (k: string) => k.replace(/\[[^\]]*\]/g, '');

const FOREIGN = /^spring\.(cloud|ai|shell|modulith|grpc|statemachine|integration\.(?!jdbc|rsocket|poller|channel|endpoint|error|management)|batch\.job\.names)|^spring\.(application\.json)$/;
const OWNED = /^(spring|server|management|logging|debug|trace)(\.|$)/;

type KeyHit = { key: string; row?: (string | number)[]; map?: string };
export function lookup(rawKey: string): KeyHit {
	const k = canonical(noIndex(rawKey));
	if (KEYS[k]) return { key: k, row: KEYS[k] };
	// Map 형 속성 아래의 자유 키 (logging.level.com.foo, spring.jpa.properties.hibernate.x)
	let best: string | undefined;
	for (const m in MAPS) if ((k.startsWith(m + '.') || k === m) && (!best || m.length > best.length)) best = m;
	if (best) return { key: k, map: best, row: KEYS[best] };
	return { key: k };
}

function nearest(k: string): string | undefined {
	const pre = k.split('.').slice(0, 2).join('.') + '.';
	let best: string | undefined, bd = 4;
	for (const c in KEYS) {
		if (!c.startsWith(pre) || Math.abs(c.length - k.length) > 3) continue;
		const d = lev(c, k, bd);
		if (d < bd) {
			bd = d;
			best = c;
		}
	}
	return best;
}
function lev(a: string, b: string, max: number): number {
	let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const cur = [i];
		let rowMin = i;
		for (let j = 1; j <= b.length; j++) {
			cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
			rowMin = Math.min(rowMin, cur[j]);
		}
		if (rowMin >= max) return max;
		prev = cur;
	}
	return prev[b.length];
}

/** 키 하나를 from→to 로 올릴 때 */
export function checkKey(rawKey: string, from: number, to: number): Omit<Issue, 'file' | 'line'> | undefined {
	const hit = lookup(rawKey);
	const r = hit.row;
	const subject = rawKey;
	if (!r) {
		if (!OWNED.test(hit.key) || FOREIGN.test(hit.key)) return;
		const near = nearest(hit.key);
		return { level: 'info', kind: 'key-unknown', subject, title: `Boot 메타데이터에 없는 키`, detail: `어느 Boot 버전(${VERSIONS[0]}~${VERSIONS.at(-1)})의 공식 속성에도 없습니다. 오타이거나, 다른 라이브러리의 키이거나, @ConfigurationProperties 로 직접 만든 키입니다.${near ? ` 비슷한 키: ${near}` : ''}`, replacement: near };
	}
	if (hit.map && hit.map !== hit.key) {
		// Map 아래 키는 상위 Map 속성의 변화를 따른다
		const parent = checkKey(hit.map, from, to);
		if (!parent || parent.kind === 'key-unknown') return;
		const rest = hit.key.slice(hit.map.length);
		const replacement = parent.replacement ? parent.replacement + rest : undefined;
		return { ...parent, subject, replacement, title: parent.title.replace(parent.replacement ?? '\u0000', replacement ?? '') };
	}
	const [first, last, lvl, repl, reason, since, at, errAt] = r as [number, number, number?, string?, string?, string?, number?, number?];
	const replacement = repl || undefined;
	const why = reason ? ` 이유: ${reason}` : '';
	if (lvl === 2 && errAt !== undefined && errAt >= 0 && errAt <= to) {
		const already = errAt <= from;
		return {
			level: 'error',
			kind: replacement ? 'key-renamed' : 'key-removed',
			subject,
			title: replacement ? `${replacement} 로 바뀜` : '없어진 키',
			detail: `${already ? `지금 버전(${MINORS[from]})에서도 이미 값이 쓰이지 않습니다` : `${MINORS[errAt]} 부터 값이 쓰이지 않습니다`}${since ? ` (since ${since})` : ''}.${replacement ? '' : ' 대신 쓸 키가 없습니다.'}${why}`,
			replacement,
			at: MINORS[errAt]
		};
	}
	if (last < to) {
		return { level: 'error', kind: replacement ? 'key-renamed' : 'key-removed', subject, title: replacement ? `${replacement} 로 바뀜` : '없어진 키', detail: `${MINORS[last + 1]} 에서 없어졌습니다.${lvl ? ` ${MINORS[at ?? last]} 부터 deprecated 였습니다.` : ''}${why}`, replacement, at: MINORS[last + 1] };
	}
	if (lvl && at !== undefined && at <= to) {
		return { level: 'warning', kind: 'key-deprecated', subject, title: replacement ? `deprecated, ${replacement} 를 쓰세요` : 'deprecated', detail: `${MINORS[at]} 부터 deprecated (아직 동작함)${since ? `, since ${since}` : ''}.${why}`, replacement, at: MINORS[at] };
	}
	if (first > from && first <= to) return;
	return;
}

/** yml 의 키 경로 → 줄 번호 (들여쓰기·- 목록·--- 문서 구분, a.b: 처럼 점이 든 키) */
export function yamlLines(text: string): Map<string, number> {
	const out = new Map<string, number>();
	type F = { indent: number; path: string; list?: number };
	let stack: F[] = [];
	const counters = new Map<string, number>();
	text.split(/\r?\n/).forEach((raw, i) => {
		if (/^---/.test(raw)) {
			stack = [];
			return;
		}
		const line = raw.replace(/(?<!\s)\s+#.*$/, '');
		if (!line.trim() || /^\s*#/.test(line)) return;
		let indent = line.search(/\S/);
		let body = line.slice(indent);
		while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
		let parent = stack.at(-1)?.path ?? '';
		if (body.startsWith('- ')) {
			const n = counters.get(parent + '@' + indent) ?? 0;
			counters.set(parent + '@' + indent, n + 1);
			parent = `${parent}[${n}]`;
			stack.push({ indent, path: parent });
			indent += 2;
			body = body.slice(2);
		}
		const m = /^("[^"]+"|'[^']+'|[^:#\s][^:#]*?)\s*:(\s|$)/.exec(body);
		if (!m) return;
		const k = m[1].replace(/^["']|["']$/g, '');
		const path = parent ? `${parent}.${k}` : k;
		if (!out.has(path)) out.set(path, i + 1);
		counters.forEach((_, key) => key.startsWith(path + '@') && counters.delete(key));
		stack.push({ indent, path });
	});
	return out;
}

function configFile(name: string, text: string, from: number, to: number): FileResult {
	const isYaml = /\.ya?ml$/i.test(name) || (!/\.properties$/i.test(name) && /^\s*[\w.-]+:\s*(\S|$)/m.test(text) && !/^\s*[\w.-]+\s*=/m.test(text));
	let docs: ConfigDoc[];
	try {
		docs = (isYaml ? parseYaml(text) : parseProperties(text)).docs;
	} catch (e) {
		return { name, kind: isYaml ? 'yaml' : 'properties', issues: [], error: (e as Error).message };
	}
	const lines = isYaml ? yamlLines(text) : propLines(text);
	const issues: Issue[] = [];
	const renames = new Map<string, string>();
	const drops = new Set<string>();
	const values = new Map<string, string>();
	for (const d of docs)
		for (const e of d.entries) {
			const it = checkKey(e.key, from, to);
			if (it) {
				const line = lines.get(e.key) ?? lines.get(noIndex(e.key)) ?? findLine(text, e.key);
				if (!issues.some((x) => x.subject === e.key && x.line === line)) issues.push({ ...it, file: name, line });
				if (it.replacement && it.kind !== 'key-unknown') renames.set(e.key, it.replacement);
				else if (it.kind === 'key-removed') drops.add(e.key);
			}
			const v = valueIssue(e.key, e.value, from, to);
			if (v) {
				issues.push({ ...v, file: name, line: lines.get(e.key) ?? findLine(text, e.key) });
				if (v.replacement) values.set(e.key, v.replacement);
			}
		}
	let rewritten: string | undefined;
	if (renames.size || drops.size || values.size) {
		if (isYaml) {
			const nd = docs.map((d) => ({ entries: d.entries.filter((e) => !drops.has(e.key)).map((e) => ({ ...e, key: renames.get(e.key) ?? e.key, value: values.get(e.key) ?? e.value })) }));
			rewritten = toYaml(nd).text;
		} else {
			rewritten = text
				.split(/\r?\n/)
				.flatMap((l) => {
					const m = /^(\s*)([^=:\s#!][^=:\s]*)(\s*[=:]\s*)(.*)$/.exec(l);
					if (!m) return [l];
					if (drops.has(m[2])) return [`# (Boot ${MINORS[to]} 에서 없어진 키) ${l.trim()}`];
					return [m[1] + (renames.get(m[2]) ?? m[2]) + m[3] + (values.get(m[2]) ?? m[4])];
				})
				.join('\n');
		}
	}
	return { name, kind: isYaml ? 'yaml' : 'properties', issues, rewritten, renamed: renames.size, dropped: drops.size };
}
function propLines(text: string): Map<string, number> {
	const out = new Map<string, number>();
	text.split(/\r?\n/).forEach((l, i) => {
		const m = /^\s*([^=:\s#!][^=:\s]*)\s*[=:]/.exec(l);
		if (m && !out.has(m[1])) out.set(m[1], i + 1);
	});
	return out;
}
function findLine(text: string, key: string): number {
	const last = noIndex(key).split('.').at(-1)!;
	const i = text.split(/\r?\n/).findIndex((l) => l.includes(last + ':') || l.includes(last + '=') || l.includes(last + ' '));
	return i + 1;
}

/** 값의 변화: Hibernate 6 방언 이름 */
function valueIssue(key: string, value: string, from: number, to: number): Omit<Issue, 'file' | 'line'> | undefined {
	const v3 = vIndex('3.0');
	if (from < v3 && to >= v3 && /dialect$/i.test(key)) {
		const m = /^org\.hibernate\.dialect\.(MySQL|MariaDB|PostgreSQL|Oracle|SQLServer|H2)\w*?Dialect$/.exec(value.trim());
		if (m && !/^org\.hibernate\.dialect\.(MySQL|MariaDB|PostgreSQL|Oracle|SQLServer|H2)Dialect$/.test(value.trim()))
			return { level: 'warning', kind: 'value', subject: `${key}=${value}`, title: `Hibernate 6 에서는 org.hibernate.dialect.${m[1]}Dialect`, detail: 'Hibernate 6(Boot 3) 은 버전이 붙은 방언(MySQL8Dialect, PostgreSQL10Dialect…)을 deprecated 하거나 없앴고, DB 버전은 접속해서 알아냅니다. 대개 이 설정을 지워도 됩니다.', replacement: `org.hibernate.dialect.${m[1]}Dialect`, at: '3.0' };
	}
}

// ── 코드·빌드 ──

/** Jakarta EE 9 로 옮겨 간 javax 패키지 (JDK 에 남는 javax.sql·javax.crypto·javax.annotation.processing 등은 그대로) */
const JAKARTA = ['servlet', 'persistence', 'validation', 'annotation', 'transaction', 'ws.rs', 'inject', 'mail', 'activation', 'xml.bind', 'websocket', 'json', 'jms', 'el', 'faces', 'ejb', 'security.enterprise', 'enterprise', 'interceptor', 'batch', 'resource', 'jws', 'xml.ws', 'xml.soap'];
const JDK_KEEP = /^javax\.(annotation\.(processing|meta|Nullable|Nonnull|CheckForNull|ParametersAreNonnullByDefault|concurrent)|transaction\.xa|xml\.(parsers|transform|stream|xpath|validation|namespace|datatype|catalog|crypto)|security\.(auth|cert|sasl)(?!\.message))/;
// jsr305 의 javax.annotation.Nonnull 등은 Jakarta 가 아니다
const JSR305 = /^javax\.annotation\.(Nonnull|Nullable|CheckForNull|ParametersAreNonnullByDefault|CheckReturnValue|concurrent|meta|RegEx|MatchesPattern|Syntax|Untainted|Tainted|Detainted|WillClose|WillCloseWhenClosed|WillNotClose|OverridingMethodsMustInvokeSuper|PropertyKey|Signed|Nonnegative)\b/;

type ClassMove = { to: string[]; at: string };
let moveIndex: Map<string, ClassMove> | undefined;
function moves(): Map<string, ClassMove> {
	if (moveIndex) return moveIndex;
	moveIndex = new Map();
	for (const [at, rows] of Object.entries(CLASSES))
		for (const row of rows) {
			const [pkg, to, names] = row.split('|');
			for (const n of names.split(',')) moveIndex.set(`${pkg}.${n}`, { to: to ? to.split(',').map((p) => `${p}.${n}`) : [], at });
		}
	return moveIndex;
}

/** Boot 4 는 기능마다 모듈(jar)이 나뉘었다: 옮겨 간 클래스가 든 모듈과 그것을 가져오는 스타터 */
function moduleHint(fq: string): string {
	const m = MODULES[fq.slice(0, fq.lastIndexOf('.'))];
	if (!m) return ' Boot 4 는 기능마다 모듈(jar)이 나뉘어, 해당 모듈이 의존성에 있어야 이 클래스가 보입니다.';
	return ` Boot 4 는 기능마다 모듈(jar)이 나뉘었습니다: 이 클래스는 ${m[0]} 에 있으니 ${m[1] ? `${m[1]} (또는 ${m[0]})` : m[0]} 를 의존성에 넣으세요.`;
}

type Rule = { re: RegExp; at: string; warnFrom?: string; level: 'error' | 'warning'; title: string; detail: string; replacement?: string };
/** Spring Security 6.5/7.0, spring-web 6.2/7.0 jar 를 javap 로 확인한 것 */
const RULES: Rule[] = [
	{ re: /\bWebSecurityConfigurerAdapter\b/, at: '3.0', level: 'error', title: 'WebSecurityConfigurerAdapter 없어짐 (Spring Security 6)', detail: 'SecurityFilterChain 을 @Bean 으로 만드세요: @Bean SecurityFilterChain filterChain(HttpSecurity http) { … return http.build(); }' },
	{ re: /\.(antMatchers|mvcMatchers|regexMatchers)\s*\(/, at: '3.0', level: 'error', title: 'antMatchers·mvcMatchers 없어짐 (Spring Security 6)', detail: 'requestMatchers(…) 로 바꾸세요.', replacement: 'requestMatchers' },
	{ re: /\.authorizeRequests\s*\(/, at: '4.0', warnFrom: '3.0', level: 'error', title: 'authorizeRequests 없어짐 (Spring Security 7, 6 에서 deprecated)', detail: 'authorizeHttpRequests(auth -> auth.requestMatchers(…).permitAll().anyRequest().authenticated()) 로 바꾸세요.', replacement: 'authorizeHttpRequests' },
	{ re: /\.(csrf|cors|formLogin|httpBasic|oauth2ResourceServer|oauth2Login|headers|sessionManagement|exceptionHandling|logout|rememberMe|authorizeHttpRequests|requiresChannel|anonymous)\(\s*\)|\.and\(\s*\)/, at: '4.0', warnFrom: '3.1', level: 'error', title: '인자 없는 HttpSecurity 메서드·and() 없어짐 (Spring Security 7, 6.1 에서 deprecated)', detail: '람다 DSL 로 바꾸세요: http.csrf(csrf -> csrf.disable()), http.httpBasic(Customizer.withDefaults()). .and() 로 잇지 않습니다.' },
	{ re: /@EnableGlobalMethodSecurity\b/, at: '3.0', level: 'warning', title: '@EnableGlobalMethodSecurity 는 deprecated', detail: '@EnableMethodSecurity 를 쓰세요 (prePostEnabled 가 기본으로 켜짐).', replacement: '@EnableMethodSecurity' },
	{ re: /\.getStatusCodeValue\s*\(\s*\)/, at: '4.0', warnFrom: '3.0', level: 'error', title: 'ResponseEntity.getStatusCodeValue() 없어짐 (Spring 7, 6 에서 deprecated)', detail: 'getStatusCode().value() 로 바꾸세요.', replacement: 'getStatusCode().value()' },
	{ re: /@(MockBean|SpyBean)\b/, at: '4.0', warnFrom: '3.4', level: 'error', title: '@MockBean·@SpyBean 없어짐 (Boot 3.4 에서 deprecated)', detail: 'Spring Framework 의 @MockitoBean·@MockitoSpyBean (org.springframework.test.context.bean.override.mockito) 을 쓰세요.' },
	{ re: /^\s*import\s+com\.fasterxml\.jackson\.(databind|core|dataformat|datatype|module)\./, at: '4.0', level: 'warning', title: 'Boot 4 의 기본 Jackson 은 3 (패키지 tools.jackson)', detail: 'Jackson 3 은 tools.jackson.databind·tools.jackson.core 패키지를 씁니다 (어노테이션 com.fasterxml.jackson.annotation 은 그대로). Jackson 2 를 계속 쓰려면 spring-boot-jackson2 모듈을 넣어야 하고 deprecated 입니다. ObjectMapper 대신 JsonMapper, Jackson2ObjectMapperBuilderCustomizer 대신 JsonMapperBuilderCustomizer.' },
	{ re: /@Type\s*\(\s*type\s*=|@TypeDef\b|\bTypeDefs?\b/, at: '3.0', level: 'error', title: 'Hibernate 6: @Type(type=…)·@TypeDef 없어짐', detail: '@Type(JsonType.class) 처럼 클래스를 주거나 @JdbcTypeCode(SqlTypes.JSON) 을 쓰세요.' }
];

const JAVA_VER: RegExp[] = [/<java\.version>\s*(\d+(?:\.\d+)?)\s*</, /<maven\.compiler\.(?:source|target|release)>\s*(\d+(?:\.\d+)?)\s*</, /<release>\s*(\d+)\s*</, /(?:source|target)Compatibility\s*=?\s*['"]?(?:JavaVersion\.VERSION_)?(\d+(?:[._]\d+)?)/, /JavaLanguageVersion\.of\(\s*(\d+)\s*\)/, /jvmToolchain\(\s*(\d+)\s*\)/, /jvmTarget\s*=\s*['"]?(?:JvmTarget\.JVM_)?(\d+)/];

export function detectBoot(text: string): string | undefined {
	const m =
		/<parent>[\s\S]*?<artifactId>spring-boot-starter-parent<\/artifactId>\s*<version>([\d.]+)[^<]*<\/version>/.exec(text) ??
		/<artifactId>spring-boot-dependencies<\/artifactId>\s*<version>([\d.]+)/.exec(text) ??
		/id\s*\(?\s*['"]org\.springframework\.boot['"]\s*\)?\s*version\s*['"]([\d.]+)/.exec(text) ??
		/org\.springframework\.boot['"]?\s*\)?\s*version\s*['"]([\d.]+)/.exec(text) ??
		/spring-boot-gradle-plugin:([\d.]+)/.exec(text) ??
		/springBootVersion\s*=\s*['"]([\d.]+)/.exec(text) ??
		/spring-boot\s*=\s*["']([\d.]+)["']/.exec(text);
	return m?.[1];
}

function codeFile(name: string, text: string, from: number, to: number): FileResult {
	const issues: Issue[] = [];
	const isBuild = /pom\.xml$|\.gradle(\.kts)?$|libs\.versions\.toml$/.test(name) || /<project[\s>]|plugins\s*\{|dependencies\s*\{/.test(text);
	const isFactories = /spring\.factories$/.test(name) || /^org\.springframework\.boot\.autoconfigure\.EnableAutoConfiguration\s*=/m.test(text);
	const crossed = (at: string) => vIndex(at) > from && vIndex(at) <= to;
	const reached = (at: string) => vIndex(at) <= to;
	const lines = text.split(/\r?\n/);
	const add = (it: Omit<Issue, 'file'>) => issues.push({ ...it, file: name });
	const mv = moves();
	lines.forEach((l, i) => {
		const line = i + 1;
		if (/^\s*(\/\/|\*|#)/.test(l) && !isFactories) return;
		// javax → jakarta
		const jx = /\bjavax\.([a-z]+(?:\.[a-z]+)?)[\w.*]*/.exec(l);
		if (jx && crossed('3.0')) {
			const full = jx[0];
			const pkg = JAKARTA.find((p) => full.startsWith(`javax.${p}.`) || full === `javax.${p}`);
			if (pkg && !JDK_KEEP.test(full) && !JSR305.test(full)) add({ level: 'error', kind: 'jakarta', line, subject: full, title: `javax.${pkg} → jakarta.${pkg}`, detail: 'Boot 3 은 Jakarta EE 9+ 를 씁니다. 패키지 이름만 바뀌고 클래스 이름은 같습니다.', replacement: full.replace(/^javax\./, 'jakarta.'), at: '3.0' });
		}
		// Boot 클래스 이동·삭제 (import, 완전한 이름, spring.factories)
		for (const m of l.matchAll(/\borg\.springframework\.boot(?:\.[a-z][\w]*)+\.[A-Z]\w*/g)) {
			const fq = m[0];
			const mvd = mv.get(fq);
			if (!mvd || !crossed(mvd.at)) continue;
			const simple = fq.slice(fq.lastIndexOf('.') + 1);
			if (mvd.to.length === 1) add({ level: 'error', kind: 'class-moved', line, subject: fq, title: `패키지가 바뀜 (Boot ${mvd.at})`, detail: `${simple} 는 ${mvd.to[0].slice(0, -simple.length - 1)} 로 옮겨 갔습니다.${mvd.at === '4.0' ? moduleHint(mvd.to[0]) : ''}`, replacement: mvd.to[0], at: mvd.at });
			else if (mvd.to.length > 1) add({ level: 'error', kind: 'class-moved', line, subject: fq, title: `패키지가 바뀜 (Boot ${mvd.at}, 후보 ${mvd.to.length}곳)`, detail: `같은 이름의 클래스가 여러 곳에 있습니다: ${mvd.to.join(', ')}`, at: mvd.at });
			else add({ level: 'error', kind: 'class-removed', line, subject: fq, title: `없어진 클래스 (Boot ${mvd.at})`, detail: `${MINORS[vIndex(mvd.at)]} 의 Boot jar 에 ${simple} 가 없습니다.${/MockBean|SpyBean/.test(simple) ? ' @MockitoBean·@MockitoSpyBean 을 쓰세요.' : ''}`, at: mvd.at });
		}
		// API 규칙
		for (const r of RULES) {
			if (!r.re.test(l)) continue;
			if (crossed(r.at) || (r.warnFrom && reached(r.at) && vIndex(r.at) > from) ) add({ level: r.level, kind: 'api', line, subject: l.trim().slice(0, 120), title: r.title, detail: r.detail, replacement: r.replacement, at: r.at });
			else if (r.warnFrom && vIndex(r.warnFrom) <= to && vIndex(r.at) > to) add({ level: 'warning', kind: 'api', line, subject: l.trim().slice(0, 120), title: r.title.replace(/없어짐/, 'deprecated'), detail: `${r.detail} Boot ${r.at} 에서 없어집니다.`, replacement: r.replacement, at: r.warnFrom });
		}
		// 스타터
		for (const m of l.matchAll(/\bspring-boot-starter(?:-[\w]+)*\b/g)) {
			const st = STARTERS[m[0]];
			if (!st || !crossed(st[1])) continue;
			add(st[2] ? { level: 'warning', kind: 'starter', line, subject: m[0], title: `${st[0]} 로 이름이 바뀜 (Boot ${st[1]}, 옛 이름은 deprecated)`, replacement: st[0], at: st[1] } : { level: 'error', kind: 'starter', line, subject: m[0], title: `Boot ${st[1]} BOM 에서 빠진 스타터`, detail: m[0] === 'spring-boot-starter-aop' ? 'spring-boot-starter-aspectj 를 쓰세요.' : m[0] === 'spring-boot-starter-undertow' ? 'Boot 4 는 Undertow 를 지원하지 않습니다 (Servlet 6.1). Tomcat·Jetty 를 쓰세요.' : '버전을 직접 적거나 대안을 찾아야 합니다.', replacement: m[0] === 'spring-boot-starter-aop' ? 'spring-boot-starter-aspectj' : undefined, at: st[1] });
		}
	});
	// spring.factories 의 자동 설정 등록 (Boot 3 에서 없어짐)
	if (isFactories && crossed('3.0')) {
		const i = lines.findIndex((l) => /^org\.springframework\.boot\.autoconfigure\.EnableAutoConfiguration\s*=/.test(l));
		if (i >= 0) add({ level: 'error', kind: 'factories', line: i + 1, subject: 'spring.factories EnableAutoConfiguration', title: '자동 설정은 spring.factories 로 등록되지 않음 (Boot 3)', detail: 'META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports 파일에 클래스 이름을 한 줄에 하나씩 적고, 클래스에는 @AutoConfiguration 을 붙이세요.', at: '3.0' });
	}
	// 자바 버전
	if (isBuild && to >= vIndex('3.0')) {
		for (const re of JAVA_VER) {
			const m = re.exec(text);
			if (!m) continue;
			const v = parseFloat(m[1].replace(/^1[._]/, ''));
			if (v < 17) {
				const line = text.slice(0, m.index).split('\n').length;
				add({ level: 'error', kind: 'java', line, subject: m[0].trim(), title: `Java ${m[1]} → 17 이상 필요`, detail: `Boot 3·4 는 Java 17 이상에서만 돕니다. ${MINORS[to].startsWith('4') ? 'Boot 4 는 Java 17 이상(권장 21·25), Kotlin 2.2 이상.' : ''}`, replacement: '17', at: '3.0' });
			}
			break;
		}
	}
	return { name, kind: isFactories ? 'factories' : isBuild ? 'build' : 'code', issues };
}

/** 세대가 바뀔 때 꼭 볼 것 (코드로는 다 잡을 수 없는 동작 변화) */
const NOTES: Record<string, string[]> = {
	'3.0': [
		'Java 17 이상, javax.* → jakarta.* (Servlet 6, JPA 3.1, Bean Validation 3)',
		'Spring Security 6: SecurityFilterChain 빈, requestMatchers, 기본으로 모든 dispatch 타입에 인가 적용',
		'Hibernate 6: 방언·@Type 변경, ID 생성 규칙(hibernate_sequence → 엔티티별 시퀀스) 확인',
		'URL 끝 / 매칭이 꺼짐: /users 핸들러가 /users/ 요청을 받지 않음',
		'Spring Cloud Sleuth 대신 Micrometer Tracing, 액추에이터 metrics export 키 이름 변경',
		'자동 설정 등록은 AutoConfiguration.imports 파일로'
	],
	'4.0': [
		'Spring Framework 7·Spring Security 7·Jakarta EE 11 (Servlet 6.1), Java 17 이상 (권장 21+)',
		'모듈 분리: 기능별 jar 와 스타터(spring-boot-starter-webmvc, -webmvc-test 등). 테스트 슬라이스·자동 설정 클래스의 패키지가 바뀜',
		'Jackson 3 이 기본 (tools.jackson 패키지, JsonMapper). spring.jackson.read/write → spring.jackson.json.read/write',
		'@MockBean·@SpyBean 제거 → @MockitoBean·@MockitoSpyBean',
		'Undertow 미지원, spring-boot-starter-aop → spring-boot-starter-aspectj',
		'Spring Security 7: 람다 DSL 만 (and()·인자 없는 csrf() 등 제거), authorizeRequests 제거'
	]
};

export function analyze(files: { name: string; text: string }[], fromMinor: string, toMinor: string): Result {
	let from = vIndex(fromMinor);
	const to = vIndex(toMinor);
	let detected: Result['detected'];
	for (const f of files) {
		const v = detectBoot(f.text);
		if (v) {
			detected = { version: v, file: f.name };
			break;
		}
	}
	if (from < 0) from = detected?.version ? Math.max(0, vIndex(detected.version.split('.').slice(0, 2).join('.'))) : 0;
	const out: FileResult[] = files.map((f) => {
		const isConfig = /\.(ya?ml|properties)$/i.test(f.name) && !/spring\.factories|gradle|libs\.versions/.test(f.name);
		const looksConfig = !/\.(java|kt|groovy|kts|xml|gradle)$/i.test(f.name) && !/^\s*(package|import)\s/m.test(f.text) && !/<project|plugins\s*\{|dependencies\s*\{/.test(f.text) && !/EnableAutoConfiguration\s*=/.test(f.text) && (/^\s*[\w.-]+\s*[:=]/m.test(f.text));
		return isConfig || looksConfig ? configFile(f.name, f.text, from, to) : codeFile(f.name, f.text, from, to);
	});
	const order = { error: 0, warning: 1, info: 2 };
	const issues = out.flatMap((f) => f.issues).sort((a, b) => order[a.level] - order[b.level] || a.file.localeCompare(b.file) || a.line - b.line);
	const notes = Object.entries(NOTES)
		.filter(([at]) => vIndex(at) > from && vIndex(at) <= to)
		.map(([at, items]) => ({ at, items }));
	return { files: out, issues, detected, notes };
}

export function looksLikeBootProject(text: string): boolean {
	return /spring-boot-starter|org\.springframework\.boot/.test(text);
}
