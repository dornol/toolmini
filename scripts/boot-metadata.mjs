// Spring Boot 업그레이드 검사 데이터(src/lib/boot-meta.ts) 만들기.
// Maven Central 에서 버전마다 Boot 모듈 jar 를 받아 META-INF/spring-configuration-metadata.json 과
// additional-spring-configuration-metadata.json 을 읽고, 키가 있던 버전 범위·deprecation(대체 키, error/warning)·Map 형 속성을 모은다.
// spring-boot-properties-migrator 가 쓰는 것과 같은 자료다. 사용: node scripts/boot-metadata.mjs (unzip 필요, jar 는 ~/.cache/boot-meta 에 둠)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';

const VERSIONS = ['2.7.18', '3.0.13', '3.1.12', '3.2.12', '3.3.13', '3.4.13', '3.5.16', '4.0.10', '4.1.3', '4.2.0'];
const REPO = 'https://repo1.maven.org/maven2/org/springframework/boot';
const CACHE = homedir() + '/.cache/boot-meta';
mkdirSync(CACHE, { recursive: true });

async function text(url) {
	const r = await fetch(url);
	return r.ok ? r.text() : undefined;
}
async function jar(a, v) {
	const f = `${CACHE}/${a}-${v}.jar`;
	if (existsSync(f)) return f;
	const r = await fetch(`${REPO}/${a}/${v}/${a}-${v}.jar`);
	if (!r.ok) return undefined;
	writeFileSync(f, Buffer.from(await r.arrayBuffer()));
	return f;
}
function entry(f, name) {
	try {
		return execFileSync('unzip', ['-p', f, name], { maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
	} catch {
		return undefined;
	}
}
/** 이 버전 BOM 에 있는 org.springframework.boot 모듈 (스타터·빌드 도구 제외) */
async function modules(v) {
	const pom = await text(`${REPO}/spring-boot-dependencies/${v}/spring-boot-dependencies-${v}.pom`);
	const names = [...pom.matchAll(/<groupId>org\.springframework\.boot<\/groupId>\s*<artifactId>([^<]+)<\/artifactId>/g)].map((m) => m[1]);
	return [...new Set(names)].filter((a) => !/starter|maven-plugin|gradle|loader|buildpack|tools|properties-migrator|configuration-processor|autoconfigure-processor|jarmode|antlib|docs/.test(a));
}

const keys = new Map(); // name → { first, last, type, dep }
const maps = new Map(); // Map 형 속성 → 마지막 버전
for (const [vi, v] of VERSIONS.entries()) {
	const mods = await modules(v);
	let n = 0;
	for (const a of mods) {
		const f = await jar(a, v);
		if (!f) continue;
		for (const name of ['META-INF/spring-configuration-metadata.json', 'META-INF/additional-spring-configuration-metadata.json']) {
			const raw = entry(f, name);
			if (!raw) continue;
			const j = JSON.parse(raw);
			for (const p of j.properties ?? []) {
				if (!p.name) continue;
				n++;
				const cur = keys.get(p.name) ?? { first: vi, last: vi };
				cur.first = Math.min(cur.first, vi);
				cur.last = Math.max(cur.last, vi);
				if (p.type) cur.type = p.type;
				if (p.deprecated || p.deprecation) {
					const d = p.deprecation ?? {};
					// 같은 키는 가장 새 버전의 정보로
					const errorAt = cur.dep?.errorAt ?? ((d.level ?? 'warning') === 'error' ? vi : undefined);
					cur.dep = { level: d.level ?? 'warning', replacement: d.replacement, reason: d.reason, since: d.since, at: cur.dep?.at ?? vi, errorAt };
				}
				keys.set(p.name, cur);
				if (/^java\.util\.(Map<|Properties$)/.test(p.type ?? '')) maps.set(p.name, vi);
			}
		}
	}
	console.error(v, mods.length, 'modules', n, 'properties');
}

// 키마다: [처음 버전, 마지막 버전, deprecation 수준(0 없음, 1 warning, 2 error), 대체 키, 이유, since, deprecated 표시를 처음 단 버전]
const out = {};
for (const [k, x] of [...keys].sort((a, b) => a[0].localeCompare(b[0]))) {
	const row = [x.first, x.last];
	if (x.dep) row.push(x.dep.level === 'error' ? 2 : 1, x.dep.replacement ?? '', (x.dep.reason ?? '').replace(/\s+/g, ' ').slice(0, 200), x.dep.since ?? '', x.dep.at, x.dep.errorAt ?? -1);
	out[k] = row;
}
// ── 클래스 패키지 이동: 앞 버전에 있던 클래스가 다음 세대에서 다른 패키지로 갔는지 (jar 의 클래스 목록으로) ──
const moduleOf = new Map(); // 4.x 패키지 → 그 패키지가 든 모듈 jar
function classes(v, mods) {
	const set = new Set();
	for (const a of mods) {
		const f = `${CACHE}/${a}-${v}.jar`;
		if (!existsSync(f)) continue;
		for (const e of execFileSync('unzip', ['-Z1', f], { maxBuffer: 64 << 20 }).toString().split('\n'))
			if (/\.class$/.test(e) && !e.includes('$') && !/package-info|module-info/.test(e)) {
				const c = e.replace(/\.class$/, '').replaceAll('/', '.');
				set.add(c);
				if (v.startsWith('4.')) moduleOf.set(c.slice(0, c.lastIndexOf('.')), a);
			}
	}
	return set;
}
const split = (c) => [c.slice(0, c.lastIndexOf('.')), c.slice(c.lastIndexOf('.') + 1)];
const CLASSES = {};
for (const [a, b] of [['2.7.18', '3.0.13'], ['3.5.16', '4.0.10']]) {
	const A = classes(a, await modules(a));
	const B = classes(b, await modules(b));
	const bySimple = new Map();
	for (const c of B) bySimple.set(split(c)[1], [...(bySimple.get(split(c)[1]) ?? []), c]);
	// "옛 패키지|새 패키지(여럿이면 ,)|클래스,클래스" 줄, 새 패키지가 비면 없어진 클래스
	const groups = new Map();
	for (const c of [...A].sort()) {
		if (B.has(c)) continue;
		const [pkg, name] = split(c);
		const to = (bySimple.get(name) ?? []).map((x) => split(x)[0]).join(',');
		const k = `${pkg}|${to}`;
		groups.set(k, [...(groups.get(k) ?? []), name]);
	}
	CLASSES[b.split('.').slice(0, 2).join('.')] = [...groups].map(([k, ns]) => `${k}|${ns.join(',')}`);
	console.error(a, '→', b, groups.size, 'groups');
}

// ── 스타터: 4.x 스타터 POM 설명의 "deprecated in favor of X", 3.5 에 있고 4.0 BOM 에 없는 것 ──
async function starters(v) {
	const pom = await text(`${REPO}/spring-boot-dependencies/${v}/spring-boot-dependencies-${v}.pom`);
	return [...new Set([...pom.matchAll(/<artifactId>(spring-boot-starter[^<]*)<\/artifactId>/g)].map((m) => m[1]))].sort();
}
const STARTERS = {};
const s35 = await starters('3.5.16');
const s40 = await starters('4.0.10');
for (const a of s35) if (!s40.includes(a)) STARTERS[a] = ['', '4.0'];
for (const a of s40) {
	const pom = (await text(`${REPO}/${a}/4.0.10/${a}-4.0.10.pom`)) ?? '';
	const m = /deprecated in favor of ([\w-]+)/.exec(/<description>([^<]*)<\/description>/.exec(pom)?.[1] ?? '');
	if (m) STARTERS[a] = [m[1], '4.0', 'deprecated'];
}
console.error('starters', JSON.stringify(STARTERS));

// ── Boot 4 에서 옮겨 간 클래스가 든 모듈과 그 모듈을 가져오는 스타터 (spring-boot-X → spring-boot-starter-X 가 BOM 에 있을 때) ──
const MODULES = {};
for (const row of CLASSES['4.0'])
	for (const p of row.split('|')[1].split(',').filter(Boolean)) {
		const mod = moduleOf.get(p);
		if (!mod || MODULES[p]) continue;
		const st = mod.replace(/^spring-boot-/, 'spring-boot-starter-');
		MODULES[p] = s40.includes(st) ? [mod, st] : [mod];
	}

const src = `// scripts/boot-metadata.mjs 가 Maven Central 의 Spring Boot jar 메타데이터로 만든 파일. 직접 고치지 마세요.
// KEYS[키] = [처음 있던 버전, 마지막으로 있던 버전, (deprecation 수준 1 warning·2 error, 대체 키, 이유, since, 표시를 처음 단 버전, error 가 된 버전 또는 -1)]
// 버전은 VERSIONS 의 번호. error 수준 키는 메타데이터에 계속 남지만 값이 더는 쓰이지 않는다.
export const VERSIONS = ${JSON.stringify(VERSIONS)};
export const MAPS: Record<string, number> = ${JSON.stringify(Object.fromEntries([...maps].sort()))};
export const KEYS: Record<string, (string | number)[]> = ${JSON.stringify(out)};
// 세대가 바뀔 때 Boot 클래스가 옮겨 간 곳: "옛 패키지|새 패키지(후보가 여럿이면 ,; 비면 없어짐)|클래스,…"
export const CLASSES: Record<string, string[]> = ${JSON.stringify(CLASSES)};
// 4.0 에서 바뀐 스타터: [대신 쓸 스타터('' 면 BOM 에서 빠짐), 버전, 'deprecated' 면 아직 있음]
export const STARTERS: Record<string, string[]> = ${JSON.stringify(STARTERS)};
// Boot 4 패키지 → [모듈 jar, 그 모듈을 가져오는 스타터(있을 때)]
export const MODULES: Record<string, string[]> = ${JSON.stringify(Object.fromEntries(Object.entries(MODULES).sort()))};
`;
writeFileSync(new URL('../src/lib/boot-meta.ts', import.meta.url), src);
console.error('keys', keys.size, 'maps', maps.size, 'deprecated', [...keys.values()].filter((x) => x.dep).length, 'bytes', src.length);
