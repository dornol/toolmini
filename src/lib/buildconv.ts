// Maven pom.xml ↔ Gradle build.gradle.kts 변환.
// 의존성(scope ↔ configuration), BOM(import ↔ platform·dependencyManagement), properties 변수, 자주 쓰는 플러그인, 저장소를 옮긴다.
// Spring Boot(starter-parent ↔ org.springframework.boot 플러그인)·Kotlin·Lombok·MapStruct 같은 흔한 구성을 Spring Initializr 가 만드는 모양에 맞춘다.
// 그대로 옮길 수 없는 것(프로필, 다른 플러그인 설정, 버전 카탈로그)은 notes 로 알린다.
import { parseXml, els, child, children, textIn, type El } from './xml.js';

export type ConvResult = { files: { name: string; code: string }[]; notes: string[] };
export type ConvOptions = { indent: string };
export const DEFAULT_CONV: ConvOptions = { indent: '\t' };

/** Spring Boot 플러그인과 짝인 io.spring.dependency-management 버전 */
export const DEP_MGMT_VERSION = '1.1.7';

type Dep = {
	group: string;
	artifact: string;
	version?: string;
	classifier?: string;
	type?: string;
	scope?: string;
	optional?: boolean;
	exclusions: { group: string; artifact: string }[];
};

/** 어노테이션 프로세서 (Gradle 은 annotationProcessor 에 따로 둬야 돈다) */
const PROCESSORS: [RegExp, 'only' | 'both'][] = [
	[/^org\.projectlombok:lombok$/, 'both'],
	[/^org\.projectlombok:lombok-mapstruct-binding$/, 'only'],
	[/^org\.mapstruct:mapstruct-processor$/, 'only'],
	[/^org\.springframework\.boot:spring-boot-configuration-processor$/, 'only'],
	[/^org\.springframework\.boot:spring-boot-autoconfigure-processor$/, 'only'],
	[/^org\.hibernate(\.orm)?:hibernate-jpamodelgen$/, 'only'],
	[/^com\.querydsl:querydsl-apt$/, 'only'],
	[/^com\.google\.auto\.service:auto-service$/, 'both'],
	[/^com\.google\.dagger:dagger-compiler$/, 'only'],
	[/^org\.immutables:value$/, 'both']
];
const processorKind = (g: string, a: string) => PROCESSORS.find(([re]) => re.test(`${g}:${a}`))?.[1];

// ── 공통 ──

/** spring-cloud.version → springCloudVersion */
export function propToVar(name: string): string {
	const parts = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
	const v = parts.map((p, i) => (i ? p[0].toUpperCase() + p.slice(1) : p[0].toLowerCase() + p.slice(1))).join('');
	return /^\d/.test(v) ? '_' + v : v || 'prop';
}
/** springCloudVersion → spring-cloud.version */
export function varToProp(name: string): string {
	const m = /^(.+?)Version$/.exec(name);
	const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
	return m ? `${kebab(m[1])}.version` : kebab(name);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ════════════════ pom.xml → build.gradle.kts ════════════════

const t = (e: El | undefined, name: string) => {
	const c = child(e, name);
	return c ? textIn(c).trim() : undefined;
};

function readDep(e: El): Dep {
	return {
		group: t(e, 'groupId') ?? '',
		artifact: t(e, 'artifactId') ?? '',
		version: t(e, 'version'),
		classifier: t(e, 'classifier'),
		type: t(e, 'type'),
		scope: t(e, 'scope'),
		optional: t(e, 'optional') === 'true',
		exclusions: children(child(e, 'exclusions'), 'exclusion').map((x) => ({ group: t(x, 'groupId') ?? '*', artifact: t(x, 'artifactId') ?? '*' }))
	};
}

export function pomToGradle(xml: string, opt: ConvOptions = DEFAULT_CONV): ConvResult {
	const root = parseXml(xml);
	const project = child(root, 'project');
	if (!project) throw new Error('<project> 요소가 없습니다. pom.xml 을 넣으세요.');
	const I = opt.indent;
	const notes: string[] = [];
	const parent = child(project, 'parent');
	const parentGa = parent ? `${t(parent, 'groupId')}:${t(parent, 'artifactId')}` : '';
	const bootParent = parentGa === 'org.springframework.boot:spring-boot-starter-parent' || parentGa === 'org.springframework.boot:spring-boot-dependencies';
	const bootVersion = bootParent ? t(parent, 'version') : undefined;
	if (parent && !bootParent) notes.push(`부모 POM(${parentGa}:${t(parent, 'version')})은 Gradle 에 없습니다. 의존성 버전만 필요하면 platform("…") 으로, 설정까지 필요하면 공통 설정을 convention 플러그인(buildSrc)으로 옮기세요.`);

	// properties
	const props = new Map<string, string>();
	for (const p of els(child(project, 'properties'))) props.set(p.name, textIn(p).trim());
	const used = new Set<string>();
	const refsIn = (s: string) => {
		for (const m of s.matchAll(/\$\{([^}]+)\}/g)) used.add(m[1]);
	};
	refsIn(xml.replace(/<properties>[\s\S]*?<\/properties>/, ''));

	/** ${x} → Kotlin 문자열 안의 $var */
	const vars = new Map<string, string>();
	const interp = (s: string | undefined): string | undefined => {
		if (s === undefined) return;
		return s.replace(/\$\{([^}]+)\}/g, (_, n: string) => {
			if (n === 'project.version' || n === 'version') return '$version';
			if (n === 'project.groupId' || n === 'groupId') return '$group';
			if (n === 'project.artifactId') return '${project.name}';
			if (props.has(n)) {
				const v = propToVar(n);
				vars.set(n, v);
				return `\${${v}}`;
			}
			notes.push(`\${${n}} 를 찾지 못해 그대로 두었습니다.`);
			return `\${${propToVar(n)}}`;
		});
	};

	// 자바·코틀린 버전
	const javaVersion = props.get('java.version') ?? props.get('maven.compiler.release') ?? props.get('maven.compiler.target') ?? props.get('maven.compiler.source');
	const kotlinVersion = props.get('kotlin.version');
	for (const k of ['java.version', 'maven.compiler.release', 'maven.compiler.target', 'maven.compiler.source', 'project.build.sourceEncoding', 'project.reporting.outputEncoding', 'kotlin.version', 'kotlin.compiler.jvmTarget']) used.delete(k);
	const encoding = props.get('project.build.sourceEncoding');

	// 플러그인
	const plugins: string[] = [];
	const post: string[] = []; // dependencies 뒤에 붙일 블록
	const extraDeps: { conf: string; coord: string }[] = [];
	let kotlinJvm = false;
	const kotlinPlugins: string[] = [];
	const kotlinArgs: string[] = [];
	const allOpen: string[] = [];
	const noArg: string[] = [];
	let compilerParams = false;
	let jacoco = false;
	const packaging = t(project, 'packaging') ?? 'jar';
	const buildPlugins = children(child(child(project, 'build'), 'plugins'), 'plugin');
	for (const p of buildPlugins) {
		const g = t(p, 'groupId') ?? 'org.apache.maven.plugins';
		const a = t(p, 'artifactId') ?? '';
		const cfg = child(p, 'configuration');
		if (a === 'spring-boot-maven-plugin') {
			if (!bootParent) notes.push('spring-boot-maven-plugin 은 있는데 starter-parent 가 아니라 Boot 버전을 플러그인 버전에서 가져왔습니다.');
			const ex = children(child(cfg, 'excludes'), 'exclude').map((x) => `${t(x, 'groupId')}:${t(x, 'artifactId')}`);
			if (ex.length && !ex.every((x) => /lombok|configuration-processor/.test(x))) notes.push(`spring-boot-maven-plugin 의 excludes(${ex.join(', ')})는 Gradle 에서 tasks.bootJar 에 직접 설정하세요. lombok·configuration-processor 는 compileOnly·annotationProcessor 라 원래 jar 에 안 들어갑니다.`);
			const mc = t(cfg, 'mainClass');
			if (mc) post.push(`springBoot {\n${I}mainClass = "${mc}"\n}`);
			continue;
		}
		if (a === 'maven-compiler-plugin') {
			for (const path of children(child(cfg, 'annotationProcessorPaths'), 'path')) {
				const d = readDep(path);
				extraDeps.push({ conf: 'annotationProcessor', coord: coord(d, interp) });
			}
			if (t(cfg, 'parameters') === 'true') compilerParams = true;
			const rel = t(cfg, 'release') ?? t(cfg, 'target') ?? t(cfg, 'source');
			if (rel && !javaVersion) props.set('java.version', rel);
			for (const arg of children(child(cfg, 'compilerArgs'), 'arg')) notes.push(`컴파일러 인자 ${textIn(arg).trim()} → tasks.withType<JavaCompile> { options.compilerArgs.add("…") }`);
			continue;
		}
		if (a === 'kotlin-maven-plugin') {
			kotlinJvm = true;
			for (const cp of children(child(cfg, 'compilerPlugins'), 'plugin')) {
				const n = textIn(cp).trim();
				if (n === 'spring') kotlinPlugins.push('spring');
				else if (n === 'jpa') kotlinPlugins.push('jpa');
				else if (n === 'all-open') kotlinPlugins.push('allopen');
				else if (n === 'no-arg') kotlinPlugins.push('noarg');
				else if (n === 'kotlinx-serialization') kotlinPlugins.push('serialization');
				else notes.push(`kotlin-maven-plugin 컴파일러 플러그인 ${n} 은 직접 옮기세요.`);
			}
			for (const arg of children(child(cfg, 'args'), 'arg')) kotlinArgs.push(textIn(arg).trim());
			for (const o of children(child(cfg, 'pluginOptions'), 'option').map((o) => textIn(o).trim())) {
				const m = /^(all-open|no-arg):annotation=(.+)$/.exec(o);
				if (m) (m[1] === 'all-open' ? allOpen : noArg).push(m[2]);
				else notes.push(`kotlin 플러그인 옵션 ${o} 는 직접 옮기세요.`);
			}
			continue;
		}
		if (a === 'jacoco-maven-plugin') {
			jacoco = true;
			continue;
		}
		if (a === 'maven-surefire-plugin' || a === 'maven-failsafe-plugin' || a === 'maven-resources-plugin' || a === 'maven-jar-plugin' || a === 'maven-install-plugin' || a === 'maven-deploy-plugin' || a === 'maven-clean-plugin') {
			if (cfg && els(cfg).length) notes.push(`${a} 설정은 옮기지 않았습니다 (Gradle 기본 동작으로 대신). 필요하면 tasks.test 등에 직접 쓰세요.`);
			continue;
		}
		if (a === 'maven-war-plugin') continue;
		if (a === 'jib-maven-plugin') {
			plugins.push(`id("com.google.cloud.tools.jib") version "${t(p, 'version') ?? '3.4.5'}"`);
			notes.push('jib 설정(이미지 이름·베이스 이미지)은 jib { from { image = "…" }; to { image = "…" } } 로 옮기세요.');
			continue;
		}
		notes.push(`플러그인 ${g}:${a} 는 옮기지 않았습니다. Gradle 에 같은 역할의 플러그인이나 태스크가 있는지 찾아보세요.`);
	}

	// 의존성
	const deps = children(child(project, 'dependencies'), 'dependency').map(readDep);
	const managed = children(child(child(project, 'dependencyManagement'), 'dependencies'), 'dependency').map(readDep);
	if (deps.some((d) => d.group === 'org.jetbrains.kotlin')) kotlinJvm = true;
	const useDepMgmt = bootParent || !!bootVersion;
	const bootPlugin = buildPlugins.find((p) => t(p, 'artifactId') === 'spring-boot-maven-plugin');
	const hasBootPlugin = bootParent || !!bootPlugin;
	const bootV = bootVersion ?? t(bootPlugin, 'version');

	// plugins 블록
	const pl: string[] = [];
	if (kotlinJvm) {
		const kv = kotlinVersion ?? '2.2.21';
		if (!kotlinVersion) notes.push(`kotlin.version 이 없어 Kotlin ${kv} 로 두었습니다.`);
		pl.push(`kotlin("jvm") version "${kv}"`);
		for (const k of kotlinPlugins) pl.push(k === 'allopen' ? `kotlin("plugin.allopen") version "${kv}"` : k === 'noarg' ? `kotlin("plugin.noarg") version "${kv}"` : `kotlin("plugin.${k}") version "${kv}"`);
	} else pl.push('java');
	if (packaging === 'war') pl.push('war');
	if (hasBootPlugin) {
		pl.push(`id("org.springframework.boot") version "${bootV ?? '3.5.6'}"`);
		pl.push(`id("io.spring.dependency-management") version "${DEP_MGMT_VERSION}"`);
	}
	if (jacoco) pl.push('jacoco');
	pl.push(...plugins);
	if (packaging === 'pom') notes.push('packaging 이 pom 입니다 (멀티 모듈 부모). 공통 설정은 루트 build.gradle.kts 의 subprojects { } 나 convention 플러그인으로 옮기세요.');

	const out: string[] = [];
	out.push(`plugins {\n${pl.map((x) => I + x).join('\n')}\n}`);
	const head: string[] = [];
	const group = t(project, 'groupId') ?? t(parent, 'groupId');
	const version = t(project, 'version') ?? t(parent, 'version');
	if (group) head.push(`group = "${group}"`);
	if (version) head.push(`version = "${interp(version)}"`);
	const desc = t(project, 'description');
	if (desc) head.push(`description = "${desc.replace(/\s+/g, ' ').replace(/"/g, '\\"')}"`);
	if (head.length) out.push(head.join('\n'));

	const jv = props.get('java.version') ?? javaVersion;
	if (jv) out.push(`java {\n${I}toolchain {\n${I}${I}languageVersion = JavaLanguageVersion.of(${jv.replace(/^1\./, '')})\n${I}}\n}`);

	// 저장소
	const repos = ['mavenCentral()'];
	for (const r of children(child(project, 'repositories'), 'repository')) {
		const url = t(r, 'url');
		if (!url || /repo1?\.maven\.(apache\.)?org\/maven2|repo\.maven\.apache\.org/.test(url)) continue;
		repos.push(`maven { url = uri("${url}") }${t(r, 'id') ? ` // ${t(r, 'id')}` : ''}`);
	}
	if (children(child(project, 'pluginRepositories'), 'pluginRepository').length) notes.push('pluginRepositories 는 settings.gradle.kts 의 pluginManagement { repositories { … } } 로 옮기세요.');

	// 의존성 줄
	const lines: string[] = [];
	const lombok = deps.some((d) => d.group === 'org.projectlombok' && d.artifact === 'lombok') || extraDeps.some((d) => /org\.projectlombok:lombok:|org\.projectlombok:lombok"/.test(d.coord));
	const addLine = (conf: string, d: Dep | string, exclusions: Dep['exclusions'] = []) => {
		const c = typeof d === 'string' ? d : coord(d, interp);
		const ex = exclusions.map((x) => (x.artifact === '*' ? `exclude(group = "${x.group}")` : x.group === '*' ? `exclude(module = "${x.artifact}")` : `exclude(group = "${x.group}", module = "${x.artifact}")`));
		const line = `${conf}(${c})${ex.length ? ` {\n${ex.map((x) => I + I + x).join('\n')}\n${I}}` : ''}`;
		if (!lines.includes(line)) lines.push(line);
	};
	for (const d of deps) {
		const ga = `${d.group}:${d.artifact}`;
		// kotlin("jvm") 플러그인이 stdlib 을 알아서 넣는다
		if (kotlinJvm && /^org\.jetbrains\.kotlin:kotlin-stdlib(-jdk[78])?$/.test(ga) && (d.scope ?? 'compile') === 'compile') continue;
		const pk = processorKind(d.group, d.artifact);
		if (d.type === 'pom' && d.scope !== 'import') {
			addLine('implementation', `platform(${coord(d, interp)})`);
			continue;
		}
		if (d.type === 'test-jar') notes.push(`${ga} 의 type=test-jar 는 Gradle 에서 testFixtures(project(…)) 나 classifier "tests" 로 바꾸세요.`);
		const scope = d.scope ?? 'compile';
		if (scope === 'system') {
			const sp = t(children(child(project, 'dependencies'), 'dependency').find((x) => t(x, 'artifactId') === d.artifact), 'systemPath');
			addLine('implementation', `files("${interp(sp ?? '')?.replace('${basedir}', '').replace(/^\//, '')}")`);
			notes.push(`${ga} 는 system scope(로컬 jar)입니다. 사내 저장소에 올리는 편이 낫습니다.`);
			continue;
		}
		const test = scope === 'test';
		if (pk) {
			if (pk === 'both') addLine(test ? 'testCompileOnly' : 'compileOnly', d, d.exclusions);
			addLine(test ? 'testAnnotationProcessor' : 'annotationProcessor', d);
			if (pk === 'both' && !test && ga === 'org.projectlombok:lombok') {
				addLine('testCompileOnly', d);
				addLine('testAnnotationProcessor', d);
			}
			continue;
		}
		if (ga === 'org.springframework.boot:spring-boot-devtools') {
			addLine('developmentOnly', d, d.exclusions);
			continue;
		}
		if (ga === 'org.springframework.boot:spring-boot-docker-compose') {
			addLine(test ? 'testAndDevelopmentOnly' : 'developmentOnly', d, d.exclusions);
			continue;
		}
		let conf = scope === 'provided' ? 'compileOnly' : scope === 'runtime' ? 'runtimeOnly' : test ? 'testImplementation' : 'implementation';
		if (scope === 'provided' && packaging === 'war' && /spring-boot-starter-tomcat|tomcat-embed/.test(d.artifact)) conf = 'providedRuntime';
		else if (scope === 'provided' && packaging === 'war') conf = 'providedCompile';
		if (d.optional && conf === 'implementation') notes.push(`${ga} 는 optional 입니다. 라이브러리라면 compileOnly(+ 쓰는 쪽에서 직접 추가)가 같은 뜻이고, 앱이라면 implementation 그대로 두면 됩니다.`);
		addLine(conf, d, d.exclusions);
	}
	for (const e of extraDeps) addLine(e.conf, e.coord);
	// JUnit 5 를 Gradle 에서 돌리려면 launcher 가 필요 (Gradle 9)
	const junit = deps.some((d) => d.scope === 'test' && /spring-boot-starter-test|junit-jupiter|kotlin-test-junit5/.test(d.artifact));
	if (junit) addLine('testRuntimeOnly', '"org.junit.platform:junit-platform-launcher"');

	// BOM·관리 버전
	const boms = managed.filter((d) => d.scope === 'import' && d.type === 'pom');
	const pinned = managed.filter((d) => !(d.scope === 'import' && d.type === 'pom'));
	const dm: string[] = [];
	if (boms.length || pinned.length) {
		if (useDepMgmt) {
			const inner: string[] = [];
			if (boms.length) inner.push(`${I}imports {\n${boms.map((b) => `${I}${I}mavenBom(${coord(b, interp)})`).join('\n')}\n${I}}`);
			if (pinned.length)
				inner.push(
					`${I}dependencies {\n${pinned
						.map((p) => {
							const ex = p.exclusions.map((x) => `${I}${I}${I}exclude("${x.group}:${x.artifact}")`);
							return `${I}${I}dependency(${coord(p, interp)})${ex.length ? ` {\n${ex.join('\n')}\n${I}${I}}` : ''}`;
						})
						.join('\n')}\n${I}}`
				);
			dm.push(`dependencyManagement {\n${inner.join('\n')}\n}`);
		} else {
			for (const b of boms) lines.unshift(`implementation(platform(${coord(b, interp)}))`);
			if (pinned.length) lines.push(`constraints {\n${pinned.map((p) => `${I}${I}implementation(${coord(p, interp)})`).join('\n')}\n${I}}`);
		}
	}

	// 변수 (참조된 properties) · BOM 이 읽는 properties (어디서도 참조 안 된 *.version: Spring Boot 가 관리하는 버전을 바꾸는 것)
	const varLines: string[] = [];
	for (const [n, v] of vars) varLines.push(`val ${v} = "${props.get(n)}"`);
	const overrides = [...props.entries()].filter(([n]) => !vars.has(n) && !used.has(n) && /\.version$|-version$/.test(n) && !['java.version', 'kotlin.version'].includes(n));
	for (const [n, v] of overrides) varLines.push(`extra["${n}"] = "${v}"`);
	if (overrides.length) notes.push(`참조되지 않은 ${overrides.map(([n]) => n).join(', ')} 는 Spring Boot BOM 이 관리하는 버전을 바꾸는 속성으로 보고 extra["…"] 로 옮겼습니다 (io.spring.dependency-management 플러그인이 읽음).${useDepMgmt ? '' : ' 이 플러그인이 없으면 효과가 없습니다.'}`);
	const others = [...props.keys()].filter((n) => !vars.has(n) && !overrides.some(([o]) => o === n) && !['java.version', 'maven.compiler.release', 'maven.compiler.target', 'maven.compiler.source', 'project.build.sourceEncoding', 'project.reporting.outputEncoding', 'kotlin.version', 'kotlin.compiler.jvmTarget'].includes(n));
	if (others.length) notes.push(`쓰이지 않은 properties(${others.join(', ')})는 옮기지 않았습니다.`);

	// Spring Initializr 순서: implementation → compileOnly → developmentOnly → runtimeOnly → annotationProcessor → test…
	const CONF_ORDER = ['implementation', 'api', 'compileOnly', 'providedCompile', 'developmentOnly', 'testAndDevelopmentOnly', 'runtimeOnly', 'providedRuntime', 'annotationProcessor', 'testImplementation', 'testCompileOnly', 'testAnnotationProcessor', 'testRuntimeOnly', 'constraints'];
	const confRank = (l: string) => {
		const i = CONF_ORDER.indexOf(/^(\w+)/.exec(l)?.[1] ?? '');
		return i < 0 ? 99 : i;
	};
	lines.sort((a, b) => confRank(a) - confRank(b));
	// "${x}" 뒤에 이름 글자가 오지 않으면 "$x"
	for (let i = 0; i < lines.length; i++) lines[i] = lines[i].replace(/\$\{(\w+)\}(?![\w])/g, '$$$1');
	for (let i = 0; i < dm.length; i++) dm[i] = dm[i].replace(/\$\{(\w+)\}(?![\w])/g, '$$$1');
	if (lombok && !kotlinJvm) out.push(`configurations {\n${I}compileOnly {\n${I}${I}extendsFrom(configurations.annotationProcessor.get())\n${I}}\n}`);
	out.push(`repositories {\n${repos.map((r) => I + r).join('\n')}\n}`);
	if (varLines.length) out.push(varLines.join('\n'));
	out.push(`dependencies {\n${lines.map((l) => I + l).join('\n')}\n}`);
	out.push(...dm);
	if (kotlinJvm) {
		const args = [...new Set(kotlinArgs)];
		out.push(`kotlin {\n${I}compilerOptions {\n${I}${I}freeCompilerArgs.addAll(${(args.length ? args : ['-Xjsr305=strict']).map((a) => `"${a}"`).join(', ')})\n${I}}\n}`);
		// Spring Initializr 는 plugin.jpa 와 함께 엔티티를 open 으로 만드는 allOpen 을 둔다
		if (!allOpen.length && kotlinPlugins.includes('jpa')) allOpen.push('jakarta.persistence.Entity', 'jakarta.persistence.MappedSuperclass', 'jakarta.persistence.Embeddable');
		if (allOpen.length) out.push(`allOpen {\n${allOpen.map((a) => `${I}annotation("${a}")`).join('\n')}\n}`);
		if (noArg.length) out.push(`noArg {\n${noArg.map((a) => `${I}annotation("${a}")`).join('\n')}\n}`);
	}
	out.push(...post);
	if (compilerParams && !hasBootPlugin) out.push(`tasks.withType<JavaCompile> {\n${I}options.compilerArgs.add("-parameters")\n}`);
	if (encoding && encoding.toUpperCase() !== 'UTF-8') out.push(`tasks.withType<JavaCompile> {\n${I}options.encoding = "${encoding}"\n}`);
	if (junit) out.push(`tasks.withType<Test> {\n${I}useJUnitPlatform()\n}`);
	if (jacoco) out.push(`tasks.jacocoTestReport {\n${I}dependsOn(tasks.test)\n}`);

	// settings.gradle.kts
	const settings: string[] = [];
	const artifactId = t(project, 'artifactId');
	if (artifactId) settings.push(`rootProject.name = "${artifactId}"`);
	const modules = children(child(project, 'modules'), 'module').map((m) => textIn(m).trim());
	if (modules.length) {
		settings.push(`include(${modules.map((m) => `"${m}"`).join(', ')})`);
		notes.push('하위 모듈의 pom.xml 도 각각 변환해 그 폴더의 build.gradle.kts 로 두세요. 모듈 사이 의존은 implementation(project(":모듈")) 입니다.');
	}
	if (child(project, 'profiles')) notes.push('<profiles> 는 옮기지 않았습니다. Gradle 에서는 -P 속성과 if (project.hasProperty("…")) 로 나누세요.');
	if (kotlinJvm && !kotlinPlugins.includes('jpa') && deps.some((d) => /data-jpa|jakarta\.persistence|hibernate-core/.test(d.artifact))) notes.push('JPA 엔티티를 Kotlin 으로 쓴다면 kotlin("plugin.jpa") 가 필요합니다.');

	return {
		files: [
			{ name: 'build.gradle.kts', code: out.join('\n\n') + '\n' },
			{ name: 'settings.gradle.kts', code: settings.join('\n') + '\n' }
		],
		notes
	};
}

function coord(d: Dep, interp: (s: string | undefined) => string | undefined): string {
	const v = interp(d.version);
	const parts = [d.group, d.artifact];
	if (v || d.classifier) parts.push(v ?? '');
	if (d.classifier) parts.push(d.classifier);
	const s = parts.join(':');
	return `"${s}"`;
}

// ════════════════ build.gradle.kts → pom.xml ════════════════

/** 문자열·주석을 건너뛰며 짝이 맞는 닫는 괄호 위치 */
function matchClose(src: string, open: number): number {
	const o = src[open];
	const c = o === '(' ? ')' : o === '{' ? '}' : ']';
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		const ch = src[i];
		if (ch === '"') {
			if (src.startsWith('"""', i)) {
				i = src.indexOf('"""', i + 3);
				if (i < 0) return -1;
				i += 2;
				continue;
			}
			for (i++; i < src.length && src[i] !== '"'; i++) if (src[i] === '\\') i++;
			continue;
		}
		if (ch === '/' && src[i + 1] === '/') {
			i = src.indexOf('\n', i);
			if (i < 0) return -1;
			continue;
		}
		if (ch === '/' && src[i + 1] === '*') {
			i = src.indexOf('*/', i + 2);
			if (i < 0) return -1;
			i++;
			continue;
		}
		if (ch === o) depth++;
		else if (ch === c && --depth === 0) return i;
	}
	return -1;
}

/** 맨 바깥(또는 주어진 글 안) 의 `name { … }` 블록 내용들 */
function blocksOf(src: string, name: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`(^|[\\s;{}])${name.replace(/\./g, '\\.')}\\s*\\{`, 'g');
	let m: RegExpExecArray | null;
	while ((m = re.exec(src))) {
		const open = m.index + m[0].length - 1;
		if (depthAt(src, m.index) !== 0) continue;
		const close = matchClose(src, open);
		if (close < 0) break;
		out.push(src.slice(open + 1, close));
		re.lastIndex = close;
	}
	return out;
}

/** pos 앞의 중괄호 깊이 (문자열·주석 무시) */
function depthAt(src: string, pos: number): number {
	let d = 0;
	for (let i = 0; i < pos; i++) {
		const ch = src[i];
		if (ch === '"') {
			for (i++; i < pos && src[i] !== '"'; i++) if (src[i] === '\\') i++;
		} else if (ch === '/' && src[i + 1] === '/') {
			const n = src.indexOf('\n', i);
			i = n < 0 ? pos : n;
		} else if (ch === '/' && src[i + 1] === '*') {
			const n = src.indexOf('*/', i + 2);
			i = n < 0 ? pos : n + 1;
		} else if (ch === '{') d++;
		else if (ch === '}') d--;
	}
	return d;
}

/** `name(args) { body }` 꼴 호출들 (블록 안 맨 바깥 것만) */
function callsIn(src: string): { name: string; args: string; body?: string }[] {
	const out: { name: string; args: string; body?: string }[] = [];
	const re = /(^|[\s;{}])([A-Za-z_][\w.]*|`[^`]+`)\s*\(/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(src))) {
		const nameStart = m.index + m[1].length;
		if (depthAt(src, nameStart) !== 0) continue;
		const open = m.index + m[0].length - 1;
		const close = matchClose(src, open);
		if (close < 0) break;
		let body: string | undefined;
		let end = close;
		const after = /^\s*\{/.exec(src.slice(close + 1));
		if (after) {
			const bo = close + 1 + after[0].length - 1;
			const bc = matchClose(src, bo);
			if (bc > 0) {
				body = src.slice(bo + 1, bc);
				end = bc;
			}
		}
		out.push({ name: m[2].replace(/`/g, ''), args: src.slice(open + 1, close).trim(), body });
		re.lastIndex = end + 1;
	}
	return out;
}

const str1 = (s: string) => /^"((?:[^"\\]|\\.)*)"$/.exec(s.trim())?.[1];

export function gradleToPom(src0: string, opt: ConvOptions = DEFAULT_CONV): ConvResult {
	const I = opt.indent;
	const notes: string[] = [];
	const src = src0.replace(/\r\n?/g, '\n');
	if (/^\s*(apply plugin:|compile ['"]|implementation ['"])/m.test(src) && !/\(\s*"/.test(src)) throw new Error('Groovy DSL(build.gradle)로 보입니다. Kotlin DSL(build.gradle.kts) 문법만 읽습니다: implementation("g:a:v") 꼴로 바꿔 넣으세요.');

	// 변수: val x = "…" · extra["x"] = "…" · val x by extra("…")
	const vars = new Map<string, string>();
	for (const m of src.matchAll(/^\s*val\s+(\w+)\s*(?::\s*String\s*)?=\s*"([^"$]*)"/gm)) vars.set(m[1], m[2]);
	for (const m of src.matchAll(/^\s*val\s+(\w+)\s+by\s+extra\(\s*"([^"$]*)"\s*\)/gm)) vars.set(m[1], m[2]);
	const extras = new Map<string, string>();
	for (const m of src.matchAll(/extra\[\s*"([^"]+)"\s*\]\s*=\s*"([^"]*)"/g)) extras.set(m[1], m[2]);
	for (const m of src.matchAll(/extra\.set\(\s*"([^"]+)"\s*,\s*"([^"]*)"\s*\)/g)) extras.set(m[1], m[2]);
	const usedProps = new Map<string, string>(); // maven 속성 이름 → 값

	/** "…$x…${x}…${property("x")}" → ${maven.prop} */
	const unq = (raw: string): string | undefined => {
		const s = str1(raw);
		if (s === undefined) return;
		return s.replace(/\$\{property\("([^"]+)"\)\}|\$\{extra\["([^"]+)"\]\}|\$\{(\w+)\}|\$(\w+)/g, (all, p1, p2, p3, p4) => {
			const n = p1 ?? p2 ?? p3 ?? p4;
			if (n === 'version') return '${project.version}';
			if (n === 'group') return '${project.groupId}';
			const val = vars.get(n) ?? extras.get(n);
			if (val === undefined) {
				notes.push(`${all} 의 값을 찾지 못했습니다 (gradle.properties 에 있다면 <properties> 에 직접 넣으세요).`);
			}
			const prop = extras.has(n) && /\./.test(n) ? n : varToProp(n);
			usedProps.set(prop, val ?? '');
			return `\${${prop}}`;
		});
	};

	// plugins
	const pluginsSrc = blocksOf(src, 'plugins')[0] ?? '';
	const pluginIds: Map<string, string | undefined> = new Map();
	for (const m of pluginsSrc.matchAll(/id\(\s*"([^"]+)"\s*\)(?:\s*version\s*"([^"]+)")?/g)) pluginIds.set(m[1], m[2]);
	for (const m of pluginsSrc.matchAll(/kotlin\(\s*"([^"]+)"\s*\)(?:\s*version\s*"([^"]+)")?/g)) pluginIds.set(`org.jetbrains.kotlin.${m[1]}`, m[2]);
	for (const m of pluginsSrc.matchAll(/^\s*(java|`java-library`|war|jacoco|application|idea|eclipse|`maven-publish`|signing)\s*$/gm)) pluginIds.set(m[1].replace(/`/g, ''), undefined);
	const bootVersion = pluginIds.get('org.springframework.boot');
	const boot = pluginIds.has('org.springframework.boot');
	const kotlinVersion = pluginIds.get('org.jetbrains.kotlin.jvm');
	const kotlin = pluginIds.has('org.jetbrains.kotlin.jvm');
	if (boot && !bootVersion) notes.push('Spring Boot 플러그인 버전이 plugins 블록에 없습니다 (settings·buildSrc 에서 정한 것). <parent> 의 버전을 채우세요.');
	if (kotlin && !kotlinVersion) notes.push('Kotlin 버전을 찾지 못했습니다. <kotlin.version> 을 채우세요.');

	const get1 = (re: RegExp) => re.exec(src)?.[1];
	const group = get1(/^\s*group\s*=\s*"([^"]+)"/m) ?? 'com.example';
	const version = get1(/^\s*version\s*=\s*"([^"]+)"/m) ?? '0.0.1-SNAPSHOT';
	const description = get1(/^\s*description\s*=\s*"([^"]+)"/m);
	const javaV = get1(/JavaLanguageVersion\.of\(\s*(\d+)\s*\)/) ?? get1(/jvmToolchain\(\s*(\d+)\s*\)/) ?? get1(/(?:source|target)Compatibility\s*=\s*JavaVersion\.VERSION_(?:1_)?(\d+)/) ?? get1(/(?:source|target)Compatibility\s*=\s*"(?:1\.)?(\d+)"/);

	// 저장소
	const repos: { id: string; url: string }[] = [];
	for (const r of blocksOf(src, 'repositories')) {
		for (const m of r.matchAll(/maven\s*\{[^}]*url\s*=\s*uri\(\s*"([^"]+)"\s*\)[^}]*\}|maven\(\s*"([^"]+)"\s*\)|maven\(\s*url\s*=\s*"([^"]+)"\s*\)/g)) {
			const url = m[1] ?? m[2] ?? m[3];
			repos.push({ id: new URL(url, 'https://x').hostname.replace(/\W+/g, '-') || 'repo', url });
		}
		if (/google\(\)/.test(r)) repos.push({ id: 'google', url: 'https://maven.google.com' });
		if (/gradlePluginPortal\(\)/.test(r)) notes.push('gradlePluginPortal() 은 Maven 에서 필요 없어 뺐습니다.');
		if (/mavenLocal\(\)/.test(r)) notes.push('mavenLocal() 은 Maven 에서 기본입니다.');
	}

	// 의존성
	type PDep = Dep & { conf: string };
	const deps: PDep[] = [];
	const boms: Dep[] = [];
	const pinned: Dep[] = [];
	const processors: Dep[] = [];
	const parseCoord = (raw: string): Dep | undefined => {
		const r = raw.trim();
		let m: RegExpExecArray | null;
		if ((m = /^kotlin\(\s*"([^"]+)"\s*(?:,\s*"([^"]+)")?\s*\)$/.exec(r))) return { group: 'org.jetbrains.kotlin', artifact: `kotlin-${m[1]}`, version: m[2], exclusions: [] };
		if (/^group\s*=/.test(r)) {
			const kv = Object.fromEntries([...r.matchAll(/(\w+)\s*=\s*("(?:[^"\\]|\\.)*")/g)].map((x) => [x[1], unq(x[2])]));
			return { group: kv.group ?? '', artifact: kv.name ?? '', version: kv.version, classifier: kv.classifier, exclusions: [] };
		}
		const s = unq(r);
		if (s === undefined) return;
		const [g, a, v, c] = s.split(':');
		const [v2, ext] = (v ?? '').split('@');
		return { group: g, artifact: a, version: v2 || undefined, classifier: c, type: ext && ext !== 'jar' ? ext : undefined, exclusions: [] };
	};
	const SCOPES: Record<string, { scope?: string; optional?: boolean }> = {
		implementation: {},
		api: {},
		compile: {},
		compileOnly: { scope: 'provided' },
		compileOnlyApi: { scope: 'provided' },
		providedCompile: { scope: 'provided' },
		providedRuntime: { scope: 'provided' },
		runtimeOnly: { scope: 'runtime' },
		runtime: { scope: 'runtime' },
		developmentOnly: { scope: 'runtime', optional: true },
		testAndDevelopmentOnly: { scope: 'test' },
		testImplementation: { scope: 'test' },
		testCompileOnly: { scope: 'test' },
		testRuntimeOnly: { scope: 'test' },
		testCompile: { scope: 'test' }
	};
	for (const block of blocksOf(src, 'dependencies')) {
		for (const call of callsIn(block)) {
			if (call.name === 'constraints' || call.name === 'components') continue;
			const conf = call.name;
			let arg = call.args;
			let platform = false;
			const pm = /^(?:enforcedPlatform|platform)\(([\s\S]*)\)$/.exec(arg);
			if (pm) {
				platform = true;
				arg = pm[1];
			}
			if (/^project\(/.test(arg)) {
				const p = /project\(\s*"([^"]+)"/.exec(arg)?.[1] ?? '';
				deps.push({ conf, group: '${project.groupId}', artifact: p.split(':').pop() ?? p, version: '${project.version}', exclusions: [] });
				continue;
			}
			if (/^libs\./.test(arg)) {
				notes.push(`${conf}(${arg}): 버전 카탈로그(libs.versions.toml)는 읽지 못합니다. 좌표를 직접 넣으세요.`);
				continue;
			}
			if (/^files\(|^fileTree\(/.test(arg)) {
				notes.push(`${conf}(${arg}): 로컬 파일 의존성은 Maven 에서 system scope 나 사내 저장소로 옮기세요.`);
				continue;
			}
			const d = parseCoord(arg);
			if (!d) {
				notes.push(`${conf}(${arg.slice(0, 60)}) 를 읽지 못했습니다.`);
				continue;
			}
			for (const ex of (call.body ?? '').matchAll(/exclude\(([^)]*)\)/g)) {
				const g = /group\s*=\s*"([^"]+)"/.exec(ex[1])?.[1];
				const mo = /module\s*=\s*"([^"]+)"/.exec(ex[1])?.[1];
				const pos = /^\s*"([^":]+):([^"]+)"\s*$/.exec(ex[1]);
				d.exclusions.push({ group: g ?? pos?.[1] ?? '*', artifact: mo ?? pos?.[2] ?? '*' });
			}
			if (/^(kapt|ksp)/.test(conf)) {
				notes.push(`${conf}(${d.group}:${d.artifact}): kapt·ksp 는 kotlin-maven-plugin 의 <execution><id>kapt</id> 설정으로 옮겨야 합니다.`);
				continue;
			}
			if (platform) {
				boms.push(d);
				continue;
			}
			if (/AnnotationProcessor$|^annotationProcessor$/.test(conf)) {
				if (!processors.some((p) => p.group === d.group && p.artifact === d.artifact)) processors.push(d);
				continue;
			}
			if (!(conf in SCOPES)) {
				notes.push(`${conf}(${d.group}:${d.artifact}) 는 알 수 없는 configuration 이라 compile 로 두었습니다.`);
			}
			// Kotlin Multiplatform 라이브러리 중 루트 POM 이 JVM 아티팩트를 가리키지 않는 것: Maven 에선 -jvm 을 직접
			if (d.group === 'io.mockk' && d.artifact === 'mockk') {
				d.artifact = 'mockk-jvm';
				notes.push('io.mockk:mockk 는 Maven 에서 JVM 클래스를 못 가져와 mockk-jvm 으로 바꿨습니다 (Gradle 은 모듈 메타데이터로 알아서 고름).');
			}
			deps.push({ ...d, conf });
		}
		for (const cb of blocksOf(block, 'constraints')) for (const call of callsIn(cb)) {
			const d = parseCoord(call.args);
			if (d) pinned.push(d);
		}
	}
	for (const dm of blocksOf(src, 'dependencyManagement')) {
		for (const im of blocksOf(dm, 'imports')) for (const m of im.matchAll(/mavenBom\(\s*("(?:[^"\\]|\\.)*")\s*\)/g)) {
			const d = parseCoord(m[1]);
			if (d) boms.push(d);
		}
		for (const dd of blocksOf(dm, 'dependencies'))
			for (const call of callsIn(dd)) {
				if (call.name !== 'dependency') continue;
				const d = parseCoord(call.args);
				if (d) pinned.push(d);
			}
	}

	// 같은 좌표가 여러 configuration 에 있으면 하나로 (Maven 은 좌표 하나에 scope 하나)
	type Out = Dep & { confs: string[] };
	const merged = new Map<string, Out>();
	const rank = (s?: string) => (s === undefined ? 0 : s === 'provided' ? 1 : s === 'runtime' ? 2 : 3);
	for (const d of deps) {
		const k = `${d.group}:${d.artifact}:${d.classifier ?? ''}`;
		const sc = SCOPES[d.conf] ?? {};
		const prev = merged.get(k);
		// compile+runtime → compile, provided+test → provided …: 더 넓은 쪽
		if (!prev) merged.set(k, { ...d, scope: sc.scope, optional: sc.optional, confs: [d.conf] });
		else {
			prev.confs.push(d.conf);
			if (rank(sc.scope) < rank(prev.scope)) prev.scope = sc.scope;
			prev.version ??= d.version;
			if (!sc.optional) prev.optional = prev.optional && sc.optional;
		}
	}
	// Spring Initializr 모양: lombok·configuration-processor 는 optional 의존성 + annotationProcessorPaths
	for (const p of processors) {
		const k = `${p.group}:${p.artifact}:`;
		const m = merged.get(k);
		if (m && m.scope === 'provided' && m.group === 'org.projectlombok') {
			m.scope = undefined;
			m.optional = true;
		} else if (!m && p.artifact === 'spring-boot-configuration-processor') merged.set(k, { ...p, optional: true, confs: ['annotationProcessor'] });
	}
	if (kotlin && ![...merged.values()].some((d) => d.group === 'org.jetbrains.kotlin' && /^kotlin-stdlib/.test(d.artifact))) {
		// Gradle 의 kotlin("jvm") 은 stdlib 을 알아서 넣지만 Maven 은 적어야 한다
		merged.set('org.jetbrains.kotlin:kotlin-stdlib:', { group: 'org.jetbrains.kotlin', artifact: 'kotlin-stdlib', version: boot ? undefined : '${kotlin.version}', exclusions: [], confs: ['implementation'] });
	}
	const junitLauncher = [...merged.values()].find((d) => d.artifact === 'junit-platform-launcher' && d.scope === 'test' && !d.version);
	if (junitLauncher && boot) merged.delete(`${junitLauncher.group}:${junitLauncher.artifact}:`);

	// ── pom 쓰기 ──
	const x: string[] = [];
	const ind = (n: number) => I.repeat(n);
	const tag = (n: number, name: string, v: string | undefined) => (v === undefined ? [] : [`${ind(n)}<${name}>${esc(v)}</${name}>`]);
	const depXml = (d: Dep, n: number, opts: { scope?: boolean } = { scope: true }) => [
		`${ind(n)}<dependency>`,
		...tag(n + 1, 'groupId', d.group),
		...tag(n + 1, 'artifactId', d.artifact),
		...tag(n + 1, 'version', d.version),
		...tag(n + 1, 'classifier', d.classifier),
		...tag(n + 1, 'type', d.type),
		...(opts.scope ? tag(n + 1, 'scope', d.scope) : []),
		...(d.optional ? tag(n + 1, 'optional', 'true') : []),
		...(d.exclusions.length ? [`${ind(n + 1)}<exclusions>`, ...d.exclusions.flatMap((e) => [`${ind(n + 2)}<exclusion>`, ...tag(n + 3, 'groupId', e.group), ...tag(n + 3, 'artifactId', e.artifact), `${ind(n + 2)}</exclusion>`]), `${ind(n + 1)}</exclusions>`] : []),
		`${ind(n)}</dependency>`
	];

	x.push('<?xml version="1.0" encoding="UTF-8"?>');
	x.push('<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"');
	x.push(`${ind(1)}xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">`);
	x.push(`${ind(1)}<modelVersion>4.0.0</modelVersion>`);
	if (boot) x.push(`${ind(1)}<parent>`, ...tag(2, 'groupId', 'org.springframework.boot'), ...tag(2, 'artifactId', 'spring-boot-starter-parent'), ...tag(2, 'version', bootVersion ?? 'BOOT-VERSION'), `${ind(2)}<relativePath/>`, `${ind(1)}</parent>`);
	const artifactId = get1(/rootProject\.name\s*=\s*"([^"]+)"/) ?? 'app';
	x.push(...tag(1, 'groupId', group), ...tag(1, 'artifactId', artifactId), ...tag(1, 'version', version.replace(/\$\{?version\}?/, '')));
	if (pluginIds.has('war')) x.push(...tag(1, 'packaging', 'war'));
	if (description) x.push(...tag(1, 'description', description));
	if (!/rootProject\.name/.test(src)) notes.push('artifactId 는 settings.gradle.kts 의 rootProject.name 입니다. 같이 붙여 넣거나 <artifactId> 를 고치세요.');

	// properties
	const props: [string, string][] = [];
	if (javaV) props.push(boot ? ['java.version', javaV] : ['maven.compiler.release', javaV]);
	if (!boot) props.push(['project.build.sourceEncoding', 'UTF-8']);
	if (kotlin && kotlinVersion) props.push(['kotlin.version', kotlinVersion]);
	for (const [k, v] of usedProps) props.push([k, v]);
	for (const [k, v] of extras) if (!usedProps.has(k) && /\./.test(k)) props.push([k, v]);
	if (props.length) x.push(`${ind(1)}<properties>`, ...props.flatMap(([k, v]) => tag(2, k, v)), `${ind(1)}</properties>`);

	if (boms.length || pinned.length) {
		x.push(`${ind(1)}<dependencyManagement>`, `${ind(2)}<dependencies>`);
		for (const b of boms) x.push(...depXml({ ...b, type: 'pom', scope: 'import' }, 3));
		for (const p of pinned) x.push(...depXml(p, 3));
		x.push(`${ind(2)}</dependencies>`, `${ind(1)}</dependencyManagement>`);
	}

	const all = [...merged.values()];
	if (all.length) {
		x.push(`${ind(1)}<dependencies>`);
		// 순서: compile → runtime → provided·optional → test
		const order = (d: Dep) => (d.scope === 'test' ? 3 : d.scope === 'provided' || d.optional ? 2 : d.scope === 'runtime' ? 1 : 0);
		for (const d of all.sort((a, b) => order(a) - order(b))) x.push(...depXml(d, 2));
		x.push(`${ind(1)}</dependencies>`);
	}

	if (repos.length) {
		x.push(`${ind(1)}<repositories>`);
		for (const r of repos) x.push(`${ind(2)}<repository>`, ...tag(3, 'id', r.id), ...tag(3, 'url', r.url), `${ind(2)}</repository>`);
		x.push(`${ind(1)}</repositories>`);
	}

	// build
	const bp: string[] = [];
	if (kotlin) {
		const cps = [...pluginIds.keys()].filter((k) => /^org\.jetbrains\.kotlin\.plugin\./.test(k)).map((k) => k.replace('org.jetbrains.kotlin.plugin.', ''));
		const map: Record<string, string> = { spring: 'spring', jpa: 'jpa', allopen: 'all-open', noarg: 'no-arg', serialization: 'kotlinx-serialization' };
		const args = [...src.matchAll(/freeCompilerArgs\.(?:addAll|add)\(([^)]*)\)/g)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((a) => a[1]));
		const kpDeps = cps.filter((c) => map[c]).map((c) => (c === 'serialization' ? 'kotlin-maven-serialization' : c === 'spring' || c === 'allopen' ? 'kotlin-maven-allopen' : 'kotlin-maven-noarg'));
		bp.push(
			`${ind(2)}<plugin>`,
			...tag(3, 'groupId', 'org.jetbrains.kotlin'),
			...tag(3, 'artifactId', 'kotlin-maven-plugin'),
			...(boot ? [] : tag(3, 'version', '${kotlin.version}')),
			`${ind(3)}<configuration>`,
			...(args.length ? [`${ind(4)}<args>`, ...args.flatMap((a) => tag(5, 'arg', a)), `${ind(4)}</args>`] : []),
			...(cps.length ? [`${ind(4)}<compilerPlugins>`, ...cps.filter((c) => map[c]).flatMap((c) => tag(5, 'plugin', map[c])), `${ind(4)}</compilerPlugins>`] : []),
			...(cps.includes('jpa') && /allOpen\s*\{/.test(src) ? [`${ind(4)}<pluginOptions>`, ...[...(blocksOf(src, 'allOpen')[0] ?? '').matchAll(/annotation\(\s*"([^"]+)"\s*\)/g)].flatMap((m) => tag(5, 'option', `all-open:annotation=${m[1]}`)), `${ind(4)}</pluginOptions>`] : []),
			`${ind(3)}</configuration>`,
			...(kpDeps.length ? [`${ind(3)}<dependencies>`, ...[...new Set(kpDeps)].flatMap((a) => [`${ind(4)}<dependency>`, ...tag(5, 'groupId', 'org.jetbrains.kotlin'), ...tag(5, 'artifactId', a), ...tag(5, 'version', '${kotlin.version}'), `${ind(4)}</dependency>`]), `${ind(3)}</dependencies>`] : []),
			`${ind(2)}</plugin>`
		);
	}
	if (processors.length && !kotlin) {
		bp.push(
			`${ind(2)}<plugin>`,
			...tag(3, 'groupId', 'org.apache.maven.plugins'),
			...tag(3, 'artifactId', 'maven-compiler-plugin'),
			...(boot ? [] : tag(3, 'version', '3.14.0')),
			`${ind(3)}<configuration>`,
			`${ind(4)}<annotationProcessorPaths>`,
			...processors.flatMap((p) => [`${ind(5)}<path>`, ...tag(6, 'groupId', p.group), ...tag(6, 'artifactId', p.artifact), ...tag(6, 'version', p.version ?? (p.group === 'org.projectlombok' && boot ? '${lombok.version}' : undefined)), `${ind(5)}</path>`]),
			`${ind(4)}</annotationProcessorPaths>`,
			`${ind(3)}</configuration>`,
			`${ind(2)}</plugin>`
		);
		const noVer = processors.filter((p) => !p.version && !(p.group === 'org.projectlombok' && boot) && p.group !== 'org.springframework.boot');
		if (noVer.length) notes.push(`annotationProcessorPaths 의 ${noVer.map((p) => p.artifact).join(', ')} 는 버전이 필요할 수 있습니다 (Maven 3.9 이전·BOM 밖이면 필수).`);
		if (processors.some((p) => p.group === 'org.springframework.boot' && !p.version) && boot) {
			// Boot parent 는 configuration-processor 의 버전을 pluginManagement 에서 채우지 않는다
			const i = bp.findIndex((l) => l.includes('<artifactId>spring-boot-configuration-processor</artifactId>'));
			if (i > 0) bp.splice(i + 1, 0, `${ind(6)}<version>\${project.parent.version}</version>`);
		}
	} else if (processors.length && kotlin) notes.push(`Kotlin 에서 어노테이션 프로세서(${processors.map((p) => p.artifact).join(', ')})는 kotlin-maven-plugin 의 kapt 실행으로 옮겨야 합니다.`);
	if (boot) {
		const lombokDep = all.some((d) => d.group === 'org.projectlombok');
		bp.push(
			`${ind(2)}<plugin>`,
			...tag(3, 'groupId', 'org.springframework.boot'),
			...tag(3, 'artifactId', 'spring-boot-maven-plugin'),
			...(lombokDep ? [`${ind(3)}<configuration>`, `${ind(4)}<excludes>`, `${ind(5)}<exclude>`, ...tag(6, 'groupId', 'org.projectlombok'), ...tag(6, 'artifactId', 'lombok'), `${ind(5)}</exclude>`, `${ind(4)}</excludes>`, `${ind(3)}</configuration>`] : []),
			`${ind(2)}</plugin>`
		);
	}
	if (pluginIds.has('jacoco')) {
		bp.push(
			`${ind(2)}<plugin>`,
			...tag(3, 'groupId', 'org.jacoco'),
			...tag(3, 'artifactId', 'jacoco-maven-plugin'),
			...tag(3, 'version', '0.8.13'),
			`${ind(3)}<executions>`,
			`${ind(4)}<execution>`,
			`${ind(5)}<goals><goal>prepare-agent</goal></goals>`,
			`${ind(4)}</execution>`,
			`${ind(4)}<execution>`,
			...tag(5, 'id', 'report'),
			...tag(5, 'phase', 'test'),
			`${ind(5)}<goals><goal>report</goal></goals>`,
			`${ind(4)}</execution>`,
			`${ind(3)}</executions>`,
			`${ind(2)}</plugin>`
		);
	}
	if (!boot && all.some((d) => /junit-jupiter|kotlin-test-junit5/.test(d.artifact))) bp.push(`${ind(2)}<plugin>`, ...tag(3, 'groupId', 'org.apache.maven.plugins'), ...tag(3, 'artifactId', 'maven-surefire-plugin'), ...tag(3, 'version', '3.5.4'), `${ind(2)}</plugin>`);
	if (bp.length || kotlin) {
		x.push(`${ind(1)}<build>`);
		if (kotlin) x.push(...tag(2, 'sourceDirectory', '${project.basedir}/src/main/kotlin'), ...tag(2, 'testSourceDirectory', '${project.basedir}/src/test/kotlin'));
		x.push(`${ind(2)}<plugins>`, ...bp.map((l) => I + l), `${ind(2)}</plugins>`, `${ind(1)}</build>`);
	}
	x.push('</project>');

	for (const id of pluginIds.keys()) {
		if (/^(java|java-library|war|jacoco|idea|eclipse)$|^org\.springframework\.boot$|^io\.spring\.dependency-management$|^org\.jetbrains\.kotlin\.(jvm|plugin\.\w+)$/.test(id)) continue;
		notes.push(`플러그인 ${id} 는 옮기지 않았습니다. 같은 역할의 Maven 플러그인을 찾아 <build> 에 넣으세요.`);
	}
	if (/tasks\.(named|register|withType<(?!Test>|JavaCompile>|KotlinCompile>))/.test(src)) notes.push('직접 만든 태스크·태스크 설정은 옮기지 않았습니다.');
	if (/^\s*include\(/m.test(src)) notes.push('include(…) 는 settings.gradle.kts 내용입니다. 부모 pom 의 <modules> 로 옮기세요.');

	return { files: [{ name: 'pom.xml', code: x.join('\n') + '\n' }], notes };
}

/** 붙여 넣은 글이 어느 쪽인지 */
export function detectBuildKind(text: string): 'pom' | 'gradle' | undefined {
	const s = text.trimStart();
	if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<project[\s>]/.test(s) && /<artifactId>/.test(s)) return 'pom';
	if (/(^|\n)\s*(plugins|dependencies)\s*\{/.test(s) && /\b(implementation|testImplementation|id|kotlin)\s*\(\s*"/.test(s)) return 'gradle';
}
