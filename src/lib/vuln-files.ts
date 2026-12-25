import { pushTo } from './utils.js';
/**
 * 취약점 검사(vuln.ts)가 읽는 프로젝트 파일: pom.xml, build.gradle(.kts), libs.versions.toml, requirements.txt,
 * go.mod·go.sum, Cargo.lock, yarn.lock(v1·berry), pnpm-lock.yaml, poetry.lock, uv.lock, Pipfile.lock, composer.lock, Gemfile.lock,
 * NuGet packages.lock.json, CycloneDX·SPDX JSON(SBOM), purl.
 * 정규식으로만 읽는다 (빌드 도구를 돌리지 않으므로 부모 pom·BOM·플러그인이 정하는 버전은 모른다: 그런 것은 오류로 알린다).
 * 결과는 (생태계, 이름, 버전, 줄 번호) 목록. 대상 만들기·중복 제거는 vuln.ts 의 parseInput 이 한다.
 */
export type Eco = 'Maven' | 'npm' | 'PyPI' | 'Go' | 'crates.io' | 'NuGet' | 'RubyGems' | 'Packagist';
export type Entry =
	| { eco: Eco; name: string; version: string; line: number }
	/** 이름으로 묻는 제품 (Spring Boot 부모 pom·플러그인) */
	| { product: string; version: string; line: number }
	| { line: number; input: string; error: string };
export type FileKind = 'pom' | 'gradle' | 'catalog' | 'requirements' | 'go' | 'cargo' | 'yarn' | 'pnpm' | 'poetry' | 'uv' | 'pipfile' | 'composer' | 'gemfile' | 'nuget' | 'sbom';
export const FILE_LABEL: Record<FileKind, string> = {
	pom: 'pom.xml',
	gradle: 'build.gradle',
	catalog: 'libs.versions.toml',
	requirements: 'requirements.txt',
	go: 'go.mod·go.sum',
	cargo: 'Cargo.lock',
	yarn: 'yarn.lock',
	pnpm: 'pnpm-lock.yaml',
	poetry: 'poetry.lock',
	uv: 'uv.lock',
	pipfile: 'Pipfile.lock',
	composer: 'composer.lock',
	gemfile: 'Gemfile.lock',
	nuget: 'packages.lock.json',
	sbom: 'SBOM'
};

const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;
const NO_VERSION = '버전이 없습니다 (부모 pom·BOM·플러그인이 정함). 실제 버전은 의존성 트리(mvn dependency:tree·gradle dependencies)를 넣으면 봅니다';

// ── purl (pkg:maven/g/a@v) ──

const PURL_ECO: Record<string, Eco> = { maven: 'Maven', npm: 'npm', pypi: 'PyPI', golang: 'Go', cargo: 'crates.io', nuget: 'NuGet', gem: 'RubyGems', composer: 'Packagist' };
/** Package URL → 생태계·이름·버전 (모르는 종류·버전 없음은 null) */
export function parsePurl(purl: string): { eco: Eco; name: string; version: string } | null {
	const m = /^pkg:([a-z]+)\/([^@?#]+)@([^?#]+)/i.exec(purl.trim());
	if (!m) return null;
	const eco = PURL_ECO[m[1].toLowerCase()];
	if (!eco) return null;
	const parts = m[2].split('/').map(decodeURIComponent);
	const version = decodeURIComponent(m[3]);
	const name = eco === 'Maven' ? parts.join(':') : eco === 'npm' || eco === 'Go' || eco === 'Packagist' ? parts.join('/') : parts.at(-1)!;
	if (eco === 'Maven' && parts.length !== 2) return null;
	return { eco, name, version };
}

// ── pom.xml ──

const tag = (xml: string, name: string) => new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(xml)?.[1];
const stripComments = (xml: string) => xml.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));

export function pom(text: string): Entry[] {
	const xml = stripComments(text);
	const out: Entry[] = [];
	const props = new Map<string, string>();
	const pr = /<properties>([\s\S]*?)<\/properties>/.exec(xml)?.[1] ?? '';
	for (const m of pr.matchAll(/<([\w.-]+)>\s*([^<]*?)\s*<\/\1>/g)) props.set(m[1], m[2]);
	// 부모: <parent> 안의 version, 프로젝트 자체 version (<dependencies> 앞쪽)
	const parent = /<parent>([\s\S]*?)<\/parent>/.exec(xml);
	const head = xml.replace(/<parent>[\s\S]*?<\/parent>/, '').replace(/<(dependencies|dependencyManagement|build|profiles|properties)>[\s\S]*?<\/\1>/g, '');
	if (parent) {
		const pv = tag(parent[1], 'version');
		if (pv) props.set('project.parent.version', pv);
		if (tag(parent[1], 'groupId') === 'org.springframework.boot' && tag(parent[1], 'artifactId') === 'spring-boot-starter-parent' && pv)
			out.push({ product: 'spring-boot', version: pv, line: lineAt(xml, parent.index) });
	}
	const own = tag(head, 'version') ?? props.get('project.parent.version');
	if (own) props.set('project.version', own);
	const resolve = (v: string) => {
		for (let i = 0; i < 10 && /\$\{/.test(v); i++) v = v.replace(/\$\{([\w.-]+)\}/g, (all, k) => props.get(k) ?? all);
		return v;
	};
	// 플러그인 안의 의존성은 빌드 도구라 뺀다
	const body = xml.replace(/<(plugins|pluginManagement)>[\s\S]*?<\/\1>/g, (s) => s.replace(/[^\n]/g, ' '));
	for (const m of body.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
		const d = m[1];
		const g = tag(d, 'groupId'),
			a = tag(d, 'artifactId'),
			raw = tag(d, 'version');
		if (!g || !a) continue;
		const line = lineAt(xml, m.index);
		const input = `${g}:${a}${raw ? ':' + raw : ''}`;
		if (!raw) {
			out.push({ line, input, error: NO_VERSION });
			continue;
		}
		const v = resolve(raw);
		if (/\$\{/.test(v)) out.push({ line, input, error: `${v} 를 풀지 못했습니다 (부모 pom·settings 에 있는 속성)` });
		else if (/^[[(]/.test(v)) out.push({ line, input, error: '버전 범위라 실제 버전을 모릅니다' });
		else out.push({ eco: 'Maven', name: `${resolve(g)}:${a}`, version: v, line });
	}
	return out;
}

// ── Gradle ──

const CONF =
	'(?:implementation|api|compile|runtime|compileOnly|runtimeOnly|testImplementation|testRuntimeOnly|testCompileOnly|annotationProcessor|kapt|ksp|developmentOnly|classpath|providedCompile|providedRuntime|compileOnlyApi|\\w+Implementation)';
export function gradle(text: string): Entry[] {
	const src = text
		.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
		.replace(/\/\/[^\n]*/g, '')
		// 문자열 안의 ${extra["x"]}·${project.extra["x"]} 는 안쪽 따옴표 때문에 문자열이 끊기므로 ${x} 로
		.replace(/\$\{(?:project\.)?extra\["([\w.]+)"\]\}/g, '$${$1}');
	const out: Entry[] = [];
	// 변수: val x = "1", def x = '1', ext { x = '1' }, ext.x = '1', extra["x"] = "1", set("x", "1")
	// (?<!\w): 낱말 중간에서 시작하지 않는다 이름은 100자까지 (아니면 긴 한 줄에서 자리마다 끝까지 읽어 제곱으로 느려진다)
	const vars = new Map<string, string>();
	for (const m of src.matchAll(/(?:\b(?:val|var|def)\s+|ext\.|extra\[")?(?<!\w)([A-Za-z_][\w.]{0,99})"?\]?\s*=\s*["']([\w.+-]+)["']/g)) vars.set(m[1], m[2]);
	for (const m of src.matchAll(/set\(\s*["']([\w.]+)["']\s*,\s*["']([\w.+-]+)["']\s*\)/g)) vars.set(m[1], m[2]);
	const resolve = (s: string) => s.replace(/\$\{?(?:project\.|rootProject\.|extra\[")?([A-Za-z_][\w.]*)"?\]?\}?/g, (all, k) => vars.get(k) ?? all);
	// 플러그인: id("org.springframework.boot") version "3.5.0"
	const boot = /id\s*\(?\s*["']org\.springframework\.boot["']\s*\)?\s*version\s*\(?\s*["']([^"']+)["']/.exec(src);
	if (boot) out.push({ product: 'spring-boot', version: resolve(boot[1]), line: lineAt(src, boot.index) });
	const add = (index: number, g: string, a: string, v: string | undefined, input: string) => {
		const line = lineAt(src, index);
		if (!v) return out.push({ line, input, error: NO_VERSION });
		const r = resolve(v);
		if (/\$/.test(r)) return out.push({ line, input, error: `${v} 를 풀지 못했습니다 (gradle.properties·다른 파일의 값)` });
		if (/[+[\]()]|latest\./.test(r)) return out.push({ line, input, error: '동적 버전(+·범위·latest)이라 실제 버전을 모릅니다' });
		out.push({ eco: 'Maven', name: `${g}:${a}`, version: r, line });
	};
	// "g:a:v" / 'g:a' / "g:a:$v" (platform(...)·enforcedPlatform(...) 안도)
	for (const m of src.matchAll(new RegExp(`\\b${CONF}\\s*\\(?\\s*(?:(?:enforced)?[pP]latform\\s*\\(\\s*)?["']([\\w.-]+):([\\w.-]+)(?::([^"':@]+))?(?::[^"']*)?(?:@\\w+)?["']`, 'g')))
		add(m.index, m[1], m[2], m[3], `${m[1]}:${m[2]}${m[3] ? ':' + m[3] : ''}`);
	// group: 'g', name: 'a', version: 'v' / group = "g", name = "a", version = "v"
	for (const m of src.matchAll(new RegExp(`\\b${CONF}\\s*\\(?\\s*group\\s*[:=]\\s*["']([^"']+)["']\\s*,\\s*name\\s*[:=]\\s*["']([^"']+)["'](?:\\s*,\\s*version\\s*[:=]\\s*["']([^"']+)["'])?`, 'g')))
		add(m.index, m[1], m[2], m[3], `${m[1]}:${m[2]}${m[3] ? ':' + m[3] : ''}`);
	return out.sort((a, b) => a.line - b.line);
}

// ── libs.versions.toml (Gradle 버전 카탈로그) ──

function tomlSections(text: string): Map<string, { line: number; key: string; value: string }[]> {
	const out = new Map<string, { line: number; key: string; value: string }[]>();
	let sec = '';
	text.split(/\r?\n/).forEach((raw, i) => {
		const l = raw.replace(/(?<!\s)\s+#.*$|^#.*$/, '').trim();
		const s = /^\[([\w.-]+)\]$/.exec(l);
		if (s) return void (sec = s[1]);
		const kv = /^([\w.-]+|"[^"]+")\s*=\s*(.+)$/.exec(l);
		if (kv && sec) pushTo(out, sec, { line: i + 1, key: kv[1].replace(/"/g, ''), value: kv[2].trim() });
	});
	return out;
}
const str = (v: string, k: string) => new RegExp(`\\b${k.replace('.', '\\.')}\\s*=\\s*"([^"]*)"`).exec(v)?.[1];
export function catalog(text: string): Entry[] {
	const s = tomlSections(text);
	const versions = new Map((s.get('versions') ?? []).map((x) => [x.key, /^"([^"]*)"$/.exec(x.value)?.[1] ?? str(x.value, 'strictly') ?? str(x.value, 'require') ?? str(x.value, 'prefer') ?? '']));
	const out: Entry[] = [];
	for (const { line, value } of s.get('libraries') ?? []) {
		let g: string | undefined, a: string | undefined, v: string | undefined;
		const plain = /^"([\w.-]+):([\w.-]+)(?::([^"]+))?"$/.exec(value);
		if (plain) [, g, a, v] = plain;
		else {
			const mod = str(value, 'module');
			if (mod) [g, a] = mod.split(':');
			else {
				g = str(value, 'group');
				a = str(value, 'name');
			}
			const ref = str(value, 'version.ref') ?? /version\s*=\s*\{\s*ref\s*=\s*"([^"]+)"/.exec(value)?.[1];
			v = ref ? versions.get(ref) : (str(value, 'version') ?? /version\s*=\s*\{[^}]*\b(?:strictly|require|prefer)\s*=\s*"([^"]+)"/.exec(value)?.[1]);
		}
		if (!g || !a) continue;
		if (!v) out.push({ line, input: `${g}:${a}`, error: NO_VERSION });
		else out.push({ eco: 'Maven', name: `${g}:${a}`, version: v, line });
	}
	for (const { line, value } of s.get('plugins') ?? []) {
		if (str(value, 'id') !== 'org.springframework.boot') continue;
		const ref = str(value, 'version.ref') ?? /version\s*=\s*\{\s*ref\s*=\s*"([^"]+)"/.exec(value)?.[1];
		const v = ref ? versions.get(ref) : str(value, 'version');
		if (v) out.push({ product: 'spring-boot', version: v, line });
	}
	return out;
}

// ── requirements.txt ──

export function requirements(text: string): Entry[] {
	const out: Entry[] = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		const line = i + 1;
		const l = raw
			// (?<!\s): 공백 덩어리의 첫 자리에서만 시작 (아니면 긴 공백 뒤 글자에서 제곱으로 느려진다)
			.replace(/(?<!\s)\s+#.*$|^#.*$/, '')
			.replace(/(?<!\s)\s*\\$/, '')
			.replace(/(?<!\s)\s+--hash=\S+/g, '')
			.replace(/(?<!\s)\s*;.*$/, '')
			.trim();
		if (!l || l.startsWith('-') || l.startsWith('--')) return;
		const m = /^([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*===?\s*([\w.+!-]+)$/.exec(l);
		if (m) return void out.push({ eco: 'PyPI', name: m[1], version: m[2], line });
		if (/^[A-Za-z0-9][\w.-]*(\[[^\]]*\])?\s*(>=|<=|~=|!=|>|<|$)/.test(l)) out.push({ line, input: l, error: '고정 버전(==)이 아니라 실제 버전을 모릅니다 (pip freeze 결과를 넣어 주세요)' });
		else out.push({ line, input: l, error: '읽지 못한 줄' });
	});
	return out;
}

// ── go.mod · go.sum ──

export function goMod(text: string): Entry[] {
	const out: Entry[] = [];
	const seen = new Set<string>();
	let inRequire = false;
	text.split(/\r?\n/).forEach((raw, i) => {
		const l = raw.replace(/\/\/.*$/, '').trim();
		if (/^require\s*\($/.test(l)) return void (inRequire = true);
		if (inRequire && l === ')') return void (inRequire = false);
		// go.sum: 모듈 v1.2.3[/go.mod] h1:…  ·  go.mod: require 모듈 v1.2.3
		const m = /^(?:require\s+)?((?=[\w~/-]*\.)[\w.~/-]*[\w~/-])\s+(v[\w.+-]+?)(?:\/go\.mod)?(?:\s+h1:\S+)?$/.exec(l);
		if (!m || (!inRequire && !/^require\s/.test(l) && !/\sh1:/.test(raw))) return;
		const k = `${m[1]}@${m[2]}`;
		if (seen.has(k)) return;
		seen.add(k);
		out.push({ eco: 'Go', name: m[1], version: m[2], line: i + 1 });
	});
	return out;
}

// ── Cargo.lock ──

export function cargo(text: string): Entry[] {
	const out: Entry[] = [];
	for (const m of text.matchAll(/^\[\[package\]\]\s*\nname\s*=\s*"([^"]+)"\s*\nversion\s*=\s*"([^"]+)"(?:\s*\nsource\s*=\s*"([^"]*)")?/gm)) {
		// source 가 없으면 작업공간 안의 크레이트 (crates.io 것이 아님)
		if (m[3] === undefined || !m[3].startsWith('registry+')) continue;
		out.push({ eco: 'crates.io', name: m[1], version: m[2], line: lineAt(text, m.index) });
	}
	return out;
}

// ── yarn.lock (v1 · berry) ──

const specName = (spec: string) => {
	const s = spec.trim().replace(/^"|"$/g, '');
	const at = s.indexOf('@', 1);
	return at > 0 ? s.slice(0, at) : s;
};
export function yarn(text: string): Entry[] {
	const out: Entry[] = [];
	const seen = new Set<string>();
	for (const m of text.matchAll(/^("?[^\s#][^\n]*?"?):\n((?:[ \t]+[^\n]*\n?)+)/gm)) {
		if (m[1].startsWith('__metadata')) continue;
		const v = /^\s+version:?\s+"?([^"\s]+)"?/m.exec(m[2])?.[1];
		if (!v) continue;
		const first = m[1].split(',')[0];
		// berry 의 작업공간·패치는 레지스트리 패키지가 아니다
		if (/@(workspace|patch|link|portal|file):/.test(first)) continue;
		const name = specName(first);
		const k = `${name}@${v}`;
		if (seen.has(k)) continue;
		seen.add(k);
		out.push({ eco: 'npm', name, version: v, line: lineAt(text, m.index) });
	}
	return out;
}

// ── pnpm-lock.yaml (v5 /a/1.0.0, v6 /a@1.0.0, v9 a@1.0.0) ──

export function pnpm(text: string): Entry[] {
	const out: Entry[] = [];
	const seen = new Set<string>();
	const sec = /^packages:[ \t]*\n([\s\S]*?)(?=^\S|$(?![\s\S]))/m.exec(text);
	if (!sec) return out;
	const start = lineAt(text, sec.index);
	sec[1].split('\n').forEach((raw, i) => {
		const m = /^ {2}'?(\/?(?:@[^/@\s]+\/)?[^/@\s(]+)[@/](\d[^():'\s]*)(?:\([^:]*\))?'?:\s*$/.exec(raw);
		if (!m) return;
		const name = m[1].replace(/^\//, '');
		const k = `${name}@${m[2]}`;
		if (seen.has(k)) return;
		seen.add(k);
		out.push({ eco: 'npm', name, version: m[2], line: start + i + 1 });
	});
	return out;
}

// ── poetry.lock · uv.lock: [[package]] 마다 name·version. 레지스트리(PyPI)가 아닌 것(git·경로·작업공간)은 뺀다 ──

function pyLock(text: string, kind: 'poetry' | 'uv'): Entry[] {
	const out: Entry[] = [];
	const seen = new Set<string>();
	const starts = [...text.matchAll(/^\[\[package\]\][ \t]*$/gm)].map((m) => m.index);
	starts.forEach((start, i) => {
		const block = text.slice(start, starts[i + 1] ?? text.length);
		const name = /^name\s*=\s*"([^"]+)"/m.exec(block)?.[1];
		const version = /^version\s*=\s*"([^"]+)"/m.exec(block)?.[1];
		if (!name || !version) return;
		if (kind === 'uv') {
			// source = { registry = "…" } 만 (virtual·editable·directory·git·path·url 은 내 프로젝트이거나 레지스트리 밖)
			const src = /^source\s*=\s*\{\s*(\w+)/m.exec(block)?.[1];
			if (src !== 'registry') return;
		} else {
			// [package.source] type = "git" | "directory" | "file" | "url" (legacy 는 사설 PyPI 저장소: 묻는다)
			const type = /^\[package\.source\][^[]*?^type\s*=\s*"([^"]+)"/ms.exec(block)?.[1];
			if (type && type !== 'legacy') return;
		}
		const k = `${name}@${version}`;
		if (seen.has(k)) return;
		seen.add(k);
		out.push({ eco: 'PyPI', name, version, line: lineAt(text, start) });
	});
	return out;
}

// ── Pipfile.lock: default·develop 의 "version": "==1.2.3" (git·경로로 받은 것은 version 이 없다) ──

function pipfile(json: unknown): Entry[] {
	const j = json as Record<string, Record<string, { version?: string; git?: string; path?: string; file?: string }>>;
	const out: Entry[] = [];
	const seen = new Set<string>();
	for (const sec of ['default', 'develop'])
		for (const [name, v] of Object.entries(j[sec] ?? {})) {
			const version = v?.version?.replace(/^==/, '');
			if (!version) {
				out.push({ line: 0, input: name, error: v?.git || v?.path || v?.file ? 'PyPI 가 아닌 곳(git·경로)에서 받은 패키지라 묻지 않습니다' : '버전이 없습니다' });
				continue;
			}
			const k = `${name}@${version}`;
			if (seen.has(k)) continue;
			seen.add(k);
			out.push({ eco: 'PyPI', name, version, line: 0 });
		}
	return out;
}

// ── composer.lock: packages·packages-dev 의 name·version (v 접두사는 떼고, dev-브랜치는 버전이 아니다) ──

function composer(json: unknown): Entry[] {
	const j = json as Record<string, { name?: string; version?: string }[]>;
	const out: Entry[] = [];
	for (const sec of ['packages', 'packages-dev'])
		for (const p of j[sec] ?? []) {
			if (!p?.name || !p.version) continue;
			if (/^dev-|-dev$/.test(p.version)) {
				out.push({ line: 0, input: `${p.name} ${p.version}`, error: '브랜치(dev-…)라 버전을 모릅니다' });
				continue;
			}
			out.push({ eco: 'Packagist', name: p.name, version: p.version.replace(/^v(?=\d)/, ''), line: 0 });
		}
	return out;
}

// ── Gemfile.lock: GEM 절의 specs (4칸 들여쓴 「이름 (버전[-플랫폼])」). GIT·PATH 절은 rubygems.org 것이 아니다 ──

function gemfile(text: string): Entry[] {
	const out: Entry[] = [];
	const seen = new Set<string>();
	let sec = '';
	let specs = false;
	text.split(/\r?\n/).forEach((raw, i) => {
		if (/^\S/.test(raw)) {
			sec = raw.trim();
			specs = false;
			return;
		}
		if (/^ {2}specs:\s*$/.test(raw)) return void (specs = true);
		if (/^ {2}\S/.test(raw)) return void (specs = false);
		const m = /^ {4}([\w.-]+) \(([^)\s]+)\)\s*$/.exec(raw);
		if (!m || !specs) return;
		if (sec !== 'GEM') {
			if (sec === 'GIT' || sec === 'PATH') out.push({ line: i + 1, input: `${m[1]} ${m[2]}`, error: `${sec} 로 받은 gem 이라 묻지 않습니다 (rubygems.org 것이 아님)` });
			return;
		}
		// 플랫폼 gem: nokogiri (1.16.0-x86_64-linux) · (1.16.0-x86_64-linux-gnu) · (1.16.0-java)
		const version = m[2].replace(/-(?:x86|x64|arm|aarch|universal|java|mswin|mingw|darwin|i[3-6]86)[\w.-]*$/, '');
		const k = `${m[1]}@${version}`;
		if (seen.has(k)) return;
		seen.add(k);
		out.push({ eco: 'RubyGems', name: m[1], version, line: i + 1 });
	});
	return out;
}

// ── NuGet packages.lock.json: 대상 프레임워크마다 패키지의 resolved (Project 는 같은 솔루션의 프로젝트) ──

function nuget(json: unknown): Entry[] {
	const j = json as { dependencies?: Record<string, Record<string, { type?: string; resolved?: string }>> };
	const out: Entry[] = [];
	const seen = new Set<string>();
	for (const deps of Object.values(j.dependencies ?? {}))
		for (const [name, v] of Object.entries(deps ?? {})) {
			if (!v?.resolved || v.type === 'Project') continue;
			const k = `${name.toLowerCase()}@${v.resolved}`;
			if (seen.has(k)) continue;
			seen.add(k);
			out.push({ eco: 'NuGet', name, version: v.resolved, line: 0 });
		}
	return out;
}

// ── SBOM: CycloneDX JSON (components, 안쪽 components) · SPDX JSON (packages 의 purl) ──

export function sbom(json: unknown): Entry[] | null {
	const j = json as {
		bomFormat?: string;
		components?: unknown[];
		spdxVersion?: string;
		packages?: { externalRefs?: { referenceType?: string; referenceLocator?: string }[]; name?: string; versionInfo?: string }[];
	};
	if (!j || typeof j !== 'object') return null;
	const purls: string[] = [];
	const names: string[] = [];
	if (j.bomFormat === 'CycloneDX') {
		const walk = (list: unknown[] | undefined) => {
			for (const c of (list ?? []) as { purl?: string; name?: string; version?: string; components?: unknown[] }[]) {
				if (c.purl) purls.push(c.purl);
				else if (c.name) names.push(`${c.name}${c.version ? ' ' + c.version : ''}`);
				walk(c.components);
			}
		};
		walk(j.components);
	} else if (typeof j.spdxVersion === 'string') {
		for (const p of j.packages ?? []) {
			const ref = p.externalRefs?.find((r) => r.referenceType === 'purl')?.referenceLocator;
			if (ref) purls.push(ref);
			else if (p.name) names.push(`${p.name}${p.versionInfo ? ' ' + p.versionInfo : ''}`);
		}
	} else return null;
	const out: Entry[] = [];
	for (const p of purls) {
		const r = parsePurl(p);
		if (r) out.push({ ...r, line: 0 });
		else if (!/^pkg:(generic|github|docker|oci|deb|rpm|apk)\//.test(p)) out.push({ line: 0, input: p, error: '이 purl 종류는 묻지 않습니다' });
	}
	if (names.length) out.push({ line: 0, input: `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` 외 ${names.length - 3}개` : ''}`, error: `purl 이 없는 항목 ${names.length}개는 건너뜁니다` });
	return out;
}

/** 글이 어떤 프로젝트 파일인지 (아니면 null: 한 줄씩 읽는다) */
export function fileKind(text: string, json: unknown): FileKind | null {
	if (json && typeof json === 'object' && ((json as { bomFormat?: string }).bomFormat === 'CycloneDX' || typeof (json as { spdxVersion?: unknown }).spdxVersion === 'string')) return 'sbom';
	if (json && typeof json === 'object') {
		const j = json as Record<string, unknown>;
		if (j._meta && typeof j._meta === 'object' && ('default' in j || 'develop' in j)) return 'pipfile';
		if (Array.isArray(j.packages) && ('content-hash' in j || 'packages-dev' in j)) return 'composer';
		if (typeof j.version === 'number' && j.dependencies && typeof j.dependencies === 'object' && Object.values(j.dependencies).some((d) => d && typeof d === 'object' && Object.values(d).some((p) => p && typeof p === 'object' && 'resolved' in p))) return 'nuget';
	}
	const t = text.trimStart();
	if (/^GEM\s*$/m.test(t) && /^ {2}specs:\s*$/m.test(t)) return 'gemfile';
	if (/^\[\[package\]\]\s*$/m.test(t) && /^name\s*=\s*"/m.test(t)) {
		if (/^# This file is automatically @generated by Poetry/m.test(t) || /^python-versions\s*=/m.test(t)) return 'poetry';
		if (/^source\s*=\s*\{\s*(registry|virtual|editable|directory|git|path|url)\s*=/m.test(t) || /^requires-python\s*=/m.test(t)) return 'uv';
	}
	if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<project[\s>]/.test(t) && /<artifactId>/.test(t)) return 'pom';
	if (/^\[\[package\]\]\s*$/m.test(t) && /^name\s*=\s*"/m.test(t)) return 'cargo';
	if (/^# yarn lockfile v1/m.test(t) || (/^__metadata:/m.test(t) && /^\s+version:/m.test(t))) return 'yarn';
	if (/^lockfileVersion:/m.test(t) && /^packages:/m.test(t)) return 'pnpm';
	if (/^\[(libraries|versions|plugins)\]\s*$/m.test(t)) return 'catalog';
	if (/^module\s+\S+\s*$/m.test(t) || /^(?=[\w~/-]*\.)[\w.~/-]+ v\S+ h1:\S+=\s*$/m.test(t)) return 'go';
	if (new RegExp(`(^|\\n)\\s*(dependencies|plugins|buildscript)\\s*\\{`).test(t) && new RegExp(`\\b${CONF}\\s*\\(?\\s*["'(]|\\bid\\s*\\(?\\s*["']`).test(t)) return 'gradle';
	const ls = t.split(/\r?\n/).filter((l) => l.trim() && !/^\s*#/.test(l));
	if (ls.length && ls.some((l) => /^[A-Za-z0-9][\w.-]*(\[[^\]]*\])?\s*(==|>=|~=)/.test(l)) && ls.every((l) => /^\s*(-|[A-Za-z0-9][\w.-]*(\[[^\]]*\])?\s*([=<>!~]=?|;|$|\\))/.test(l)))
		return 'requirements';
	return null;
}

export function readFile(kind: FileKind, text: string, json: unknown): Entry[] {
	switch (kind) {
		case 'pom':
			return pom(text);
		case 'gradle':
			return gradle(text);
		case 'catalog':
			return catalog(text);
		case 'requirements':
			return requirements(text);
		case 'go':
			return goMod(text);
		case 'cargo':
			return cargo(text);
		case 'yarn':
			return yarn(text);
		case 'pnpm':
			return pnpm(text);
		case 'poetry':
		case 'uv':
			return pyLock(text, kind);
		case 'pipfile':
			return pipfile(json);
		case 'composer':
			return composer(json);
		case 'gemfile':
			return gemfile(text);
		case 'nuget':
			return nuget(json);
		case 'sbom':
			return sbom(json) ?? [];
	}
}
