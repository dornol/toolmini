// JAR·WAR·class 검사: class 파일 버전(필요한 Java), MANIFEST, Multi-Release·모듈, 서명,
// Spring Boot 실행 jar·war 의 라이브러리(BOOT-INF/lib·WEB-INF/lib) 목록·버전·라이브러리 사이 중복 클래스, layers.idx.

import { listEntries, readEntry, readText, isZip, type ZipEntry } from './zip';
import { pushTo } from './utils.js';
import { javaOfMajor, minJavaForBoot } from './javaver';
import { knownVuln, compareVersions } from './deps';

// ── class 파일 ──

export type ClassHead = { major: number; minor: number; preview: boolean };

export function classHead(b: Uint8Array): ClassHead | undefined {
	if (b.length < 8 || b[0] !== 0xca || b[1] !== 0xfe || b[2] !== 0xba || b[3] !== 0xbe) return;
	const minor = (b[4] << 8) | b[5];
	const major = (b[6] << 8) | b[7];
	return { major, minor, preview: minor === 0xffff };
}

export type ClassDetail = ClassHead & {
	name: string;
	superName?: string;
	interfaces: string[];
	access: string[];
	source?: string;
	kind: 'class' | 'interface' | 'enum' | 'record' | 'annotation' | 'module';
};

/** 상수 풀을 따라가 클래스 이름·상위 클래스·소스 파일을 읽는다 */
export function classDetail(b: Uint8Array): ClassDetail | undefined {
	const head = classHead(b);
	if (!head) return;
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	let p = 8;
	const n = dv.getUint16(p);
	p += 2;
	const utf8: (string | undefined)[] = [];
	const cls: (number | undefined)[] = [];
	const dec = new TextDecoder();
	for (let i = 1; i < n; i++) {
		const tag = b[p++];
		switch (tag) {
			case 1: {
				const len = dv.getUint16(p);
				utf8[i] = dec.decode(b.subarray(p + 2, p + 2 + len));
				p += 2 + len;
				break;
			}
			case 7:
			case 19:
			case 20:
				cls[i] = dv.getUint16(p);
				p += 2;
				break;
			case 8:
			case 16:
				p += 2;
				break;
			case 15:
				p += 3;
				break;
			case 3:
			case 4:
			case 9:
			case 10:
			case 11:
			case 12:
			case 17:
			case 18:
				p += 4;
				break;
			case 5:
			case 6:
				p += 8;
				i++;
				break;
			default:
				return { ...head, name: '?', interfaces: [], access: [], kind: 'class' };
		}
	}
	const nameOf = (idx: number) => (idx ? (utf8[cls[idx] ?? 0] ?? '?').replace(/\//g, '.') : undefined);
	const acc = dv.getUint16(p);
	const self = dv.getUint16(p + 2);
	const sup = dv.getUint16(p + 4);
	const ic = dv.getUint16(p + 6);
	p += 8;
	const interfaces: string[] = [];
	for (let i = 0; i < ic; i++, p += 2) interfaces.push(nameOf(dv.getUint16(p))!);
	// 필드·메서드를 건너뛰고 클래스 속성에서 SourceFile 찾기
	const skipMembers = () => {
		const c = dv.getUint16(p);
		p += 2;
		for (let i = 0; i < c; i++) {
			p += 6;
			const ac = dv.getUint16(p);
			p += 2;
			for (let j = 0; j < ac; j++) p += 6 + dv.getUint32(p + 2);
		}
	};
	let source: string | undefined;
	let record = false;
	try {
		skipMembers();
		skipMembers();
		const ac = dv.getUint16(p);
		p += 2;
		for (let j = 0; j < ac; j++) {
			const an = utf8[dv.getUint16(p)];
			const len = dv.getUint32(p + 2);
			if (an === 'SourceFile') source = utf8[dv.getUint16(p + 6)];
			if (an === 'Record') record = true;
			p += 6 + len;
		}
	} catch {
		/* 잘린 class (앞부분만 받은 경우) */
	}
	const access: string[] = [];
	if (acc & 0x0001) access.push('public');
	if (acc & 0x0010) access.push('final');
	if (acc & 0x0400 && !(acc & 0x0200)) access.push('abstract');
	if (acc & 0x1000) access.push('synthetic');
	const kind = acc & 0x8000 ? 'module' : acc & 0x2000 ? 'annotation' : acc & 0x0200 ? 'interface' : acc & 0x4000 ? 'enum' : record ? 'record' : 'class';
	return { ...head, name: nameOf(self) ?? '?', superName: nameOf(sup), interfaces, access, source, kind };
}

// ── 오류 메시지 풀이 ──

export type VersionError = { need: number; have?: number; cls?: string; tool: string };

/** UnsupportedClassVersionError·"Unsupported class file major version" 같은 메시지 풀이 */
export function explainVersionError(text: string): VersionError | undefined {
	// (?<!\S): 낱말 중간에서 시작하지 않는다 (긴 한 줄에서 자리마다 끝까지 읽으면 제곱으로 느려진다)
	let m = /(?<!\S)(\S+) has been compiled by a more recent version of the Java Runtime \(class file version ([\d.]+)\), this version of the Java Runtime only recognizes class file versions up to ([\d.]+)/.exec(text);
	if (m) return { need: parseInt(m[2]), have: parseInt(m[3]), cls: m[1].replace(/\//g, '.'), tool: 'java (실행)' };
	m = /Unsupported class file major version (\d+)/.exec(text);
	if (m) return { need: +m[1], tool: 'Gradle·Groovy·ASM 등 바이트코드를 읽는 도구' };
	m = /(?:invalid target release|release version|source release): ?(\d+)/.exec(text);
	if (m) return { need: +m[1] + 44, tool: 'javac (컴파일러가 그 버전을 모름)' };
	m = /class file has wrong version ([\d.]+), should be ([\d.]+)/.exec(text);
	if (m) return { need: parseInt(m[1]), have: parseInt(m[2]), tool: 'javac (클래스패스의 라이브러리가 더 높은 버전)' };
	m = /bad class file:[^\n]*\n?[^\n]*class file has wrong version ([\d.]+)/.exec(text);
	if (m) return { need: parseInt(m[1]), tool: 'javac' };
}

// ── jar 분석 ──

export type Lib = {
	path: string;
	file: string;
	size: number;
	/** pom.properties 나 파일 이름에서 */
	group?: string;
	artifact?: string;
	version?: string;
	classes: string[];
	majors: Record<number, number>;
	maxMajor?: number;
	sampled: boolean;
	multiRelease?: number[];
	module?: string;
	automaticModule?: string;
	manifest: Record<string, string>;
	services: string[];
	signed: boolean;
	error?: string;
};

export type Finding = { level: 'error' | 'warning' | 'info' | 'success'; title: string; facts: string[]; advice: string[] };

export type Report = {
	kind: 'boot-jar' | 'boot-war' | 'war' | 'ear' | 'jar';
	size: number;
	entries: number;
	manifest: Record<string, string>;
	appClasses: string[];
	appMajors: Record<number, number>;
	appMax?: number;
	multiRelease: number[];
	module?: string;
	signed: boolean;
	boot?: { version?: string; startClass?: string; classes: string; lib: string; classpathIdx?: string[]; layers?: { name: string; entries: string[] }[] };
	libs: Lib[];
	duplicates: { cls: string; libs: string[] }[];
	/** 실행에 필요한 Java (major) */
	needMajor?: number;
	needBy: string[];
	findings: Finding[];
};

export function parseManifest(s: string): Record<string, string> {
	const out: Record<string, string> = {};
	let last = '';
	for (const line of s.replace(/\r\n?/g, '\n').split('\n')) {
		if (line.startsWith(' ') && last) out[last] += line.slice(1);
		else {
			const i = line.indexOf(':');
			if (i > 0) {
				last = line.slice(0, i).trim();
				out[last] = line.slice(i + 1).trim();
			}
		}
	}
	return out;
}

/** commons-lang3-3.17.0.jar → artifact·version */
export function nameVersion(file: string): { artifact: string; version?: string } {
	const base = file.replace(/\.jar$/, '');
	const m = /^(.+?)-(\d[\w.+-]*)$/.exec(base);
	return m ? { artifact: m[1], version: m[2] } : { artifact: base };
}

const SAMPLE = 200;
/** 서명 = 서명 파일(.SF)과 서명 블록(.RSA·.DSA·.EC) 둘 다. Spring Boot 3.2+ 의 META-INF/BOOT.SF 는 서명이 아니다 */
const signedIn = (es: ZipEntry[]) => es.some((x) => /^META-INF\/[^/]+\.SF$/.test(x.name) && x.name !== 'META-INF/BOOT.SF') && es.some((x) => /^META-INF\/[^/]+\.(RSA|DSA|EC)$/.test(x.name));
const isClass = (n: string) => n.endsWith('.class') && !n.endsWith('module-info.class') && !n.endsWith('package-info.class');

async function majorsOf(bytes: Uint8Array, es: ZipEntry[], limit = Infinity): Promise<{ majors: Record<number, number>; sampled: boolean }> {
	const majors: Record<number, number> = {};
	let pick = es;
	if (es.length > limit) {
		const step = es.length / limit;
		pick = Array.from({ length: limit }, (_, i) => es[Math.floor(i * step)]);
	}
	for (const e of pick) {
		try {
			const h = classHead(await readEntry(bytes, e, 8));
			if (h) majors[h.major] = (majors[h.major] ?? 0) + 1;
		} catch {
			/* 깨진 항목은 건너뜀 */
		}
	}
	return { majors, sampled: pick.length < es.length };
}
const maxOf = (m: Record<number, number>) => {
	const ks = Object.keys(m).map(Number);
	return ks.length ? Math.max(...ks) : undefined;
};

async function readLib(path: string, outer: Uint8Array, e: ZipEntry): Promise<Lib> {
	const file = path.slice(path.lastIndexOf('/') + 1);
	const nv = nameVersion(file);
	const lib: Lib = { path, file, size: e.size, artifact: nv.artifact, version: nv.version, classes: [], majors: {}, sampled: false, manifest: {}, services: [], signed: false };
	try {
		const b = await readEntry(outer, e);
		if (!isZip(b)) throw new Error('jar 가 아닙니다');
		const es = listEntries(b);
		const classes = es.filter((x) => isClass(x.name) && !x.name.startsWith('META-INF/versions/'));
		lib.classes = classes.map((x) => x.name);
		const mf = es.find((x) => x.name === 'META-INF/MANIFEST.MF');
		if (mf) lib.manifest = parseManifest(await readText(b, mf));
		lib.automaticModule = lib.manifest['Automatic-Module-Name'];
		const pom = es.filter((x) => /^META-INF\/maven\/[^/]+\/[^/]+\/pom\.properties$/.test(x.name));
		// 여러 개면(셰이딩) 파일 이름과 맞는 것
		for (const p of pom) {
			const props = Object.fromEntries((await readText(b, p)).split('\n').map((l) => l.split('=')).filter((x) => x.length >= 2).map(([k, ...v]) => [k.trim(), v.join('=').trim()]));
			if (pom.length === 1 || props.artifactId === nv.artifact) {
				lib.group = props.groupId;
				lib.artifact = props.artifactId ?? lib.artifact;
				lib.version = props.version ?? lib.version;
				break;
			}
		}
		lib.services = es.filter((x) => x.name.startsWith('META-INF/services/') && !x.dir).map((x) => x.name.slice(18));
		lib.signed = signedIn(es);
		const mr = [...new Set(es.map((x) => /^META-INF\/versions\/(\d+)\//.exec(x.name)?.[1]).filter(Boolean).map(Number))].sort((p, q) => p - q);
		if (mr.length) lib.multiRelease = mr;
		if (es.some((x) => x.name === 'module-info.class' || /^META-INF\/versions\/\d+\/module-info\.class$/.test(x.name))) lib.module = lib.automaticModule ?? '(module-info)';
		const r = await majorsOf(b, classes, SAMPLE);
		lib.majors = r.majors;
		lib.sampled = r.sampled;
		lib.maxMajor = maxOf(r.majors);
	} catch (err) {
		lib.error = (err as Error).message;
	}
	return lib;
}

export async function analyzeArchive(bytes: Uint8Array, onProgress?: (done: number, total: number) => void): Promise<Report> {
	const es = listEntries(bytes);
	const names = new Set(es.map((e) => e.name));
	const mfE = es.find((e) => e.name === 'META-INF/MANIFEST.MF');
	const manifest = mfE ? parseManifest(await readText(bytes, mfE)) : {};
	const isBoot = !!manifest['Spring-Boot-Version'] || names.has('BOOT-INF/') || es.some((e) => e.name.startsWith('BOOT-INF/'));
	const isWar = es.some((e) => e.name.startsWith('WEB-INF/'));
	const isEar = es.some((e) => e.name === 'META-INF/application.xml') || es.some((e) => /^[^/]+\.(war|jar)$/.test(e.name) && e.name.endsWith('.war'));
	const kind: Report['kind'] = isBoot ? (isWar ? 'boot-war' : 'boot-jar') : isWar ? 'war' : isEar ? 'ear' : 'jar';
	const classesDir = isBoot && !isWar ? (manifest['Spring-Boot-Classes'] ?? 'BOOT-INF/classes/') : isWar ? 'WEB-INF/classes/' : '';
	const libDirs = isBoot && !isWar ? [manifest['Spring-Boot-Lib'] ?? 'BOOT-INF/lib/'] : isWar ? ['WEB-INF/lib/', 'WEB-INF/lib-provided/'] : isEar ? ['lib/', ''] : [];
	const libEntries = es.filter((e) => !e.dir && e.name.endsWith('.jar') && libDirs.some((d) => (d ? e.name.startsWith(d) && !e.name.slice(d.length).includes('/') : !e.name.includes('/'))));
	const appClassE = es.filter((e) => isClass(e.name) && e.name.startsWith(classesDir) && !e.name.startsWith('META-INF/versions/') && !(isBoot && !isWar && e.name.startsWith('org/springframework/boot/loader/')) && !(isWar && !e.name.startsWith('WEB-INF/classes/')));
	const appR = await majorsOf(bytes, appClassE);
	const multiRelease = [...new Set(es.map((e) => /^META-INF\/versions\/(\d+)\//.exec(e.name)?.[1]).filter(Boolean).map(Number))].sort((a, b) => a - b);
	const libs: Lib[] = [];
	let done = 0;
	for (const e of libEntries) {
		libs.push(await readLib(e.name, bytes, e));
		onProgress?.(++done, libEntries.length);
	}
	const report: Report = {
		kind,
		size: bytes.length,
		entries: es.length,
		manifest,
		appClasses: appClassE.map((e) => e.name.slice(classesDir.length)),
		appMajors: appR.majors,
		appMax: maxOf(appR.majors),
		multiRelease,
		module: names.has('module-info.class') ? (manifest['Automatic-Module-Name'] ?? '(module-info)') : undefined,
		signed: signedIn(es),
		libs,
		duplicates: [],
		needBy: [],
		findings: []
	};
	if (isBoot) {
		const idx = es.find((e) => e.name === (manifest['Spring-Boot-Classpath-Index'] ?? 'BOOT-INF/classpath.idx'));
		const lay = es.find((e) => e.name === (manifest['Spring-Boot-Layers-Index'] ?? 'BOOT-INF/layers.idx'));
		report.boot = { version: manifest['Spring-Boot-Version'], startClass: manifest['Start-Class'], classes: classesDir, lib: libDirs[0] };
		if (idx) report.boot.classpathIdx = (await readText(bytes, idx)).split('\n').map((l) => l.replace(/^- "?|"$/g, '').trim()).filter(Boolean);
		if (lay) {
			const layers: { name: string; entries: string[] }[] = [];
			for (const l of (await readText(bytes, lay)).split('\n')) {
				let m = /^- "([^"]+)":\s*$/.exec(l);
				if (m) layers.push({ name: m[1], entries: [] });
				else if ((m = /^\s+- "([^"]+)"/.exec(l)) && layers.length) layers.at(-1)!.entries.push(m[1]);
			}
			report.boot.layers = layers;
		}
	}
	report.duplicates = duplicates(libs, report.appClasses);
	finish(report);
	return report;
}

/** 라이브러리 사이 중복 클래스 (같은 클래스 이름이 둘 이상의 jar 에) */
function duplicates(libs: Lib[], app: string[]): { cls: string; libs: string[] }[] {
	const where = new Map<string, string[]>();
	for (const c of app) where.set(c, ['(앱 클래스)']);
	for (const l of libs) for (const c of l.classes) pushTo(where, c, l.file);
	return [...where.entries()].filter(([, ls]) => ls.length > 1).map(([cls, ls]) => ({ cls: cls.replace(/\.class$/, '').replace(/\//g, '.'), libs: ls }));
}

const SLF4J_PROVIDER = 'org.slf4j.spi.SLF4JServiceProvider';

function finish(r: Report) {
	const f = r.findings;
	// 필요한 Java
	let need = r.appMax;
	const by: string[] = [];
	for (const l of r.libs) if (l.maxMajor && (!need || l.maxMajor > need)) need = l.maxMajor;
	if (need) {
		if (r.appMax === need) by.push('앱 클래스');
		for (const l of r.libs) if (l.maxMajor === need) by.push(l.file);
	}
	r.needMajor = need;
	r.needBy = by;
	const bootMin = r.boot?.version ? minJavaForBoot(r.boot.version) : undefined;
	if (need) {
		const facts = [`가장 높은 class 버전: ${need} (${javaOfMajor(need)})${by.length ? ` — ${by.slice(0, 5).join(', ')}${by.length > 5 ? ` 외 ${by.length - 5}개` : ''}` : ''}`];
		if (r.appMax) facts.push(`앱 클래스: ${javaOfMajor(r.appMax)}`);
		if (r.manifest['Build-Jdk-Spec']) facts.push(`빌드한 JDK: ${r.manifest['Build-Jdk-Spec']} (Build-Jdk-Spec)`);
		if (r.boot?.version) facts.push(`Spring Boot ${r.boot.version}${bootMin ? `: Java ${bootMin} 이상 필요` : ''}`);
		f.push({ level: 'success', title: `${javaOfMajor(need)} 이상에서 실행됩니다`, facts, advice: r.libs.some((l) => l.sampled) ? ['클래스가 많은 라이브러리는 200개씩 표본으로 읽었습니다'] : [] });
	}
	if (r.multiRelease.length) f.push({ level: 'info', title: `Multi-Release jar: Java ${r.multiRelease.join(', ')} 용 클래스가 따로 있습니다`, facts: [`META-INF/versions/${r.multiRelease.join(', ')}`, `Multi-Release: ${r.manifest['Multi-Release'] ?? '(MANIFEST 에 없음)'}`], advice: [r.manifest['Multi-Release'] === 'true' ? '실행하는 Java 가 그 버전 이상이면 그 클래스가 대신 쓰입니다' : 'MANIFEST 에 Multi-Release: true 가 없으면 META-INF/versions 는 무시됩니다'] });
	// 같은 artifact 두 버전
	const byArt = new Map<string, Lib[]>();
	for (const l of r.libs) {
		const k = `${l.group ?? ''}:${l.artifact}`;
		pushTo(byArt, k, l);
	}
	for (const ls of byArt.values()) if (ls.length > 1) f.push({ level: 'error', title: `같은 라이브러리가 두 버전 들어 있습니다: ${ls[0].artifact}`, facts: ls.map((l) => l.path), advice: ['어느 쪽 클래스가 먼저 읽힐지 클래스패스 순서에 달려 NoSuchMethodError 등이 납니다', '빌드에서 한 버전으로 맞추세요 (의존성 트리 분석 도구에서 원인 찾기)'] });
	// SLF4J 구현 여럿
	const prov = r.libs.filter((l) => l.services.includes(SLF4J_PROVIDER) || l.classes.includes('org/slf4j/impl/StaticLoggerBinder.class'));
	if (prov.length > 1) f.push({ level: 'error', title: `SLF4J 구현이 ${prov.length}개 들어 있습니다`, facts: prov.map((l) => l.file), advice: ['로그 구현은 하나만 있어야 합니다. Spring Boot 는 Logback 과 다른 구현이 함께 있으면 시작하지 못합니다', '원치 않는 구현을 빌드에서 exclude 하세요'] });
	// javax ↔ jakarta
	const bootMajor = r.boot?.version ? parseInt(r.boot.version) : undefined;
	const javax = r.libs.filter((l) => l.classes.some((c) => /^javax\/(servlet|persistence|validation)\//.test(c)));
	if (javax.length && bootMajor && bootMajor >= 3) f.push({ level: 'warning', title: `javax.* 클래스를 담은 라이브러리 (Spring Boot ${r.boot!.version} 은 jakarta.*)`, facts: javax.map((l) => l.file), advice: ['javax.servlet·javax.persistence 를 쓰는 라이브러리는 Spring Boot 3 이상에서 동작하지 않습니다. jakarta 지원 버전으로 바꾸세요'] });
	// 중복 클래스
	if (r.duplicates.length) {
		const pairs = new Map<string, number>();
		for (const d of r.duplicates) pairs.set(d.libs.join(' + '), (pairs.get(d.libs.join(' + ')) ?? 0) + 1);
		const top = [...pairs.entries()].sort((a, b) => b[1] - a[1]);
		f.push({ level: 'warning', title: `여러 jar 에 같은 클래스가 ${r.duplicates.length}개 있습니다`, facts: top.slice(0, 8).map(([p, n]) => `${p}: ${n}개`), advice: ['클래스패스 순서에 따라 어느 쪽이 쓰일지 정해집니다. 버전이 다르면 실행 중 오류가 납니다', '같은 역할의 라이브러리 둘(commons-logging 과 spring-jcl 등) 중 하나를 빌드에서 빼세요'] });
	}
	// 취약 버전
	for (const l of r.libs) {
		if (!l.group || !l.version) continue;
		const v = knownVuln(`${l.group}:${l.artifact}`, l.version);
		if (v) f.push({ level: 'error', title: `알려진 취약 버전: ${l.artifact} ${l.version}`, facts: [l.path, v.name], advice: [`${v.fix} 로 올리세요`] });
	}
	if (r.kind === 'boot-jar' && !r.boot?.layers) f.push({ level: 'info', title: 'layers.idx 가 없습니다', facts: ['Spring Boot 2.3 이전이거나 layered jar 를 끈 빌드'], advice: ['Docker 이미지를 만들 때 java -Djarmode=tools -jar app.jar extract --layers 로 층을 나누면 이미지 캐시가 잘 됩니다 (2.3+ 는 기본 켜짐)'] });
	if (r.signed) f.push({ level: 'info', title: '서명된 jar 입니다', facts: ['META-INF 에 서명 파일(.SF·.RSA 등)이 있음'], advice: ['이 jar 를 풀어 다시 묶으면(셰이딩·fat jar) 서명이 맞지 않아 SecurityException: Invalid signature file digest 가 납니다. 다시 묶을 때 META-INF/*.SF·*.RSA 를 빼세요'] });
}

/** 클래스 하나 (.class 파일) */
export function analyzeClass(b: Uint8Array): ClassDetail | undefined {
	return classDetail(b);
}

export { compareVersions };
