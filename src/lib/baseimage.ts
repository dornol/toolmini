// Dockerfile 의 FROM 이미지 → 들어 있는 런타임·서버(제품)와 그 버전, 바탕 배포판(Debian 12 등)
// 태그 읽기: eclipse-temurin:21.0.5_11-jre-alpine3.20 → Java 21.0.5 + Alpine 3.20, python:3.12-slim-bookworm → Python 3.12 + Debian 12,
// tomcat:9.0.80-jdk17-temurin-jammy → Tomcat 9.0.80 + Ubuntu 22.04, bitnami/postgresql:15.4.0-debian-11-r0 → PostgreSQL 15.4.0 + Debian 11.
// 결과는 /vuln 에 넘길 줄("java 21.0.5", "debian 12")로도 만든다. 태그에 배포판이 없으면 짐작하지 않는다 (공식 이미지의 기본 배포판은 때마다 바뀐다)
import { parseDockerfile } from './dockerfile.js';

export type Base = {
	line: number;
	/** FROM 에 적힌 그대로 (ARG 기본값을 채운 것) */
	image: string;
	/** 레지스트리·library/ 를 뗀 저장소 이름 */
	repo: string;
	tag: string | null;
	digest: boolean;
	/** 단계 이름 (AS builder) */
	stage: string | null;
	/** 마지막 단계(실제로 배포되는 이미지)인가 */
	final: boolean;
	product?: { id: string; name: string; version: string; series: boolean };
	os?: { name: string; label: string; version: string };
	notes: string[];
};

type Rule = { re: RegExp; id: string; name: string; label: string; ver?: (tag: string) => string | null };
const lead = (t: string) => /^v?(\d+(?:\.\d+)*)/.exec(t)?.[1] ?? null;
/** Java 8 태그: 8u402-b06 → 8, 21.0.5_11 → 21.0.5 */
const javaVer = (t: string) => /^(\d+)u\d+/.exec(t)?.[1] ?? lead(t);

const PRODUCT_RULES: Rule[] = [
	{
		re: /^(openjdk|eclipse-temurin|amazoncorretto|sapmachine|ibm-semeru-runtimes|ibmjava|azul\/zulu-openjdk[\w-]*|bellsoft\/liberica-[\w-]+|mcr\.microsoft\.com\/openjdk\/jdk)$/,
		id: 'java',
		name: 'java',
		label: 'Java',
		ver: javaVer
	},
	{ re: /^(node|circleci\/node|cimg\/node)$/, id: 'node', name: 'node', label: 'Node.js' },
	{ re: /^(python|cimg\/python)$/, id: 'python', name: 'python', label: 'Python' },
	{ re: /^php$/, id: 'php', name: 'php', label: 'PHP' },
	{ re: /^golang$/, id: 'go', name: 'go', label: 'Go' },
	{ re: /^(nginx|nginxinc\/nginx-unprivileged)$/, id: 'nginx', name: 'nginx', label: 'nginx' },
	{ re: /^httpd$/, id: 'httpd', name: 'httpd', label: 'Apache httpd' },
	{ re: /^tomcat$/, id: 'tomcat', name: 'tomcat', label: 'Tomcat' },
	{ re: /^redis$/, id: 'redis', name: 'redis', label: 'Redis' },
	{ re: /^valkey\/valkey$/, id: 'valkey', name: 'valkey', label: 'Valkey' },
	{ re: /^postgres$/, id: 'postgresql', name: 'postgresql', label: 'PostgreSQL' },
	{ re: /^mariadb$/, id: 'mariadb', name: 'mariadb', label: 'MariaDB' },
	{ re: /^mongo$/, id: 'mongodb', name: 'mongodb', label: 'MongoDB' },
	{ re: /^(elasticsearch|elasticsearch\/elasticsearch)$/, id: 'elasticsearch', name: 'elasticsearch', label: 'Elasticsearch' },
	{ re: /^(kibana|kibana\/kibana)$/, id: 'kibana', name: 'kibana', label: 'Kibana' },
	{ re: /^rabbitmq$/, id: 'rabbitmq', name: 'rabbitmq', label: 'RabbitMQ' },
	{ re: /^zookeeper$/, id: 'zookeeper', name: 'zookeeper', label: 'ZooKeeper' },
	{ re: /^keycloak\/keycloak$/, id: 'keycloak', name: 'keycloak', label: 'Keycloak' },
	{ re: /^jenkins\/jenkins$/, id: 'jenkins', name: 'jenkins', label: 'Jenkins' },
	{ re: /^grafana\/grafana(-oss|-enterprise)?$/, id: 'grafana', name: 'grafana', label: 'Grafana' },
	{ re: /^haproxy$/, id: 'haproxy', name: 'haproxy', label: 'HAProxy' },
	{ re: /^(consul|hashicorp\/consul)$/, id: 'consul', name: 'consul', label: 'Consul' },
	{ re: /^(vault|hashicorp\/vault)$/, id: 'vault', name: 'vault', label: 'Vault' }
];
/** /vuln 이 알아듣는 이름 (PRODUCTS 의 names) */
const PARTS: Record<string, number> = { postgresql: 2 };

/** 이미지 이름이 곧 배포판 */
const OS_IMAGES: Record<string, { name: string; label: string; ver: (t: string) => string | null }> = {
	debian: { name: 'debian', label: 'Debian', ver: (t) => CODENAMES[t.replace(/-slim$/, '')]?.version ?? /^(\d+)/.exec(t)?.[1] ?? null },
	ubuntu: { name: 'ubuntu', label: 'Ubuntu', ver: (t) => CODENAMES[t]?.version ?? /^(\d\d\.\d\d)/.exec(t)?.[1] ?? null },
	alpine: { name: 'alpine', label: 'Alpine', ver: (t) => /^(\d+\.\d+)/.exec(t)?.[1] ?? null },
	rockylinux: { name: 'rocky', label: 'Rocky Linux', ver: (t) => /^(\d+)/.exec(t)?.[1] ?? null },
	'rockylinux/rockylinux': { name: 'rocky', label: 'Rocky Linux', ver: (t) => /^(\d+)/.exec(t)?.[1] ?? null },
	almalinux: { name: 'almalinux', label: 'AlmaLinux', ver: (t) => /^(\d+)/.exec(t)?.[1] ?? null },
	centos: { name: 'centos', label: 'CentOS', ver: (t) => /^(?:centos)?(\d+)/.exec(t)?.[1] ?? null },
	amazonlinux: { name: 'amazonlinux', label: 'Amazon Linux', ver: (t) => /^(2023|2)\b/.exec(t)?.[1] ?? null },
	'redhat/ubi8': { name: '', label: 'RHEL 8 (UBI)', ver: () => '8' },
	'redhat/ubi9': { name: '', label: 'RHEL 9 (UBI)', ver: () => '9' }
};

/** 태그 안의 배포판 이름 → 판 */
const CODENAMES: Record<string, { name: string; label: string; version: string }> = {
	stretch: { name: 'debian', label: 'Debian', version: '9' },
	buster: { name: 'debian', label: 'Debian', version: '10' },
	bullseye: { name: 'debian', label: 'Debian', version: '11' },
	bookworm: { name: 'debian', label: 'Debian', version: '12' },
	trixie: { name: 'debian', label: 'Debian', version: '13' },
	xenial: { name: 'ubuntu', label: 'Ubuntu', version: '16.04' },
	bionic: { name: 'ubuntu', label: 'Ubuntu', version: '18.04' },
	focal: { name: 'ubuntu', label: 'Ubuntu', version: '20.04' },
	jammy: { name: 'ubuntu', label: 'Ubuntu', version: '22.04' },
	noble: { name: 'ubuntu', label: 'Ubuntu', version: '24.04' }
};

/** 태그에서 배포판: -alpine3.20, -bookworm, -slim-bullseye, -jammy, -debian-11-r0(bitnami), -ubi9, -al2023(corretto) */
function osOfTag(tag: string): Base['os'] | null {
	const parts = tag.toLowerCase().split(/[-_]/);
	for (let i = 0; i < parts.length; i++) {
		const p = parts[i];
		if (CODENAMES[p]) return { ...CODENAMES[p] };
		const a = /^alpine(\d+\.\d+)?$/.exec(p);
		if (a) return { name: 'alpine', label: 'Alpine', version: a[1] ?? '' };
		if (p === 'debian' && /^\d+$/.test(parts[i + 1] ?? '')) return { name: 'debian', label: 'Debian', version: parts[i + 1] };
		if (p === 'ubuntu' && /^\d\d\.\d\d$/.test(parts[i + 1] ?? '')) return { name: 'ubuntu', label: 'Ubuntu', version: parts[i + 1] };
		const ubi = /^ubi(\d+)$/.exec(p);
		if (ubi) return { name: '', label: `RHEL ${ubi[1]} (UBI)`, version: ubi[1] };
		const al = /^al(2023|2)$/.exec(p);
		if (al) return { name: 'amazonlinux', label: 'Amazon Linux', version: al[1] };
	}
	return null;
}

/** 레지스트리(docker.io, ghcr.io, localhost:5000)와 library/ 를 뗀다. mcr.microsoft.com/openjdk/jdk 처럼 레지스트리가 이름인 것은 남긴다 */
function repoOf(name: string): string {
	const keep = /^mcr\.microsoft\.com\/openjdk\//.test(name);
	let parts = name.split('/');
	if (!keep && parts.length > 1 && /[.:]|^localhost$/.test(parts[0])) parts = parts.slice(1);
	if (parts[0] === 'library') parts = parts.slice(1);
	// public.ecr.aws/docker/library/node
	if (parts[0] === 'docker' && parts[1] === 'library') parts = parts.slice(2);
	return parts.join('/').toLowerCase();
}

/** ARG 기본값으로 ${X}·$X 를 채운다 (FROM 앞의 ARG 만 FROM 에 쓰인다) */
function fill(s: string, args: Map<string, string>): string {
	return s.replace(/\$\{(\w+)(?::?-([^}]*))?\}|\$(\w+)/g, (m, a, def, b) => args.get(a ?? b) ?? def ?? m);
}

export function baseImages(src: string): Base[] {
	const p = parseDockerfile(src);
	const args = new Map<string, string>();
	for (const m of p.meta)
		if (m.name === 'arg')
			for (const kv of m.args.trim().split(/\s+/)) {
				const [k, ...v] = kv.split('=');
				if (v.length) args.set(k, v.join('=').replace(/^["']|["']$/g, ''));
			}
	const names = new Set<string>();
	const out: Base[] = [];
	p.stages.forEach((s, i) => {
		const image = fill(s.base, args);
		const isRef = names.has(image.toLowerCase());
		if (s.name) names.add(s.name.toLowerCase());
		if (!image || isRef || image === 'scratch') return;
		const notes: string[] = [];
		const digest = image.includes('@');
		const noDigest = image.split('@')[0];
		const m = /^(.*?)(?::([^/:]+))?$/.exec(noDigest)!;
		const repo = repoOf(m[1]);
		const tag = m[2] ?? null;
		const b: Base = { line: s.from.line, image, repo, tag, digest, stage: s.name, final: i === p.stages.length - 1, notes };
		if (image.includes('$')) {
			notes.push('변수로 적은 이미지라 기본값이 없으면 알 수 없습니다');
			out.push(b);
			return;
		}
		const t = tag ?? 'latest';
		const osImg = OS_IMAGES[repo];
		if (osImg) {
			const v = osImg.ver(t);
			if (v) b.os = { name: osImg.name, label: osImg.label, version: v };
			else notes.push(`${osImg.label} 판을 태그(${t})로 알 수 없습니다`);
			out.push(b);
			return;
		}
		let rule = PRODUCT_RULES.find((r) => r.re.test(repo));
		let ver = rule ? (rule.ver ?? lead)(t) : null;
		// bitnami/postgresql:15.4.0-debian-11-r0
		const bn = /^bitnami\/([\w-]+)$/.exec(repo);
		if (!rule && bn) {
			const name = bn[1] === 'apache' ? 'httpd' : bn[1] === 'java' ? 'java' : bn[1];
			rule = PRODUCT_RULES.find((r) => r.id === name);
			ver = lead(t);
		}
		if (rule && ver) {
			const series = ver.split('.').length < (PARTS[rule.id] ?? 3);
			b.product = { id: rule.id, name: rule.label, version: ver, series };
			if (series) notes.push(`태그(${t})에 계열만 있어 빌드한 때의 최신 ${ver}.x 가 들어갑니다. 정확한 버전은 이미지 안에서 확인하세요`);
		} else if (rule) notes.push(`태그(${t})에서 ${rule.label} 버전을 찾지 못했습니다`);
		else notes.push('알아보는 이미지가 아닙니다 (공식 런타임·서버·배포판 이미지만 읽습니다)');
		const os = osOfTag(t);
		if (os) b.os = os;
		else if (rule && !/(^|[-_])(windowsservercore|nanoserver)/.test(t))
			notes.push('태그에 바탕 배포판이 없어 이미지의 기본값(때마다 바뀜)이 쓰입니다. 배포판까지 고정하려면 -bookworm·-alpine3.20 같은 태그를 쓰세요');
		out.push(b);
	});
	return out;
}

/** /vuln 에 넘길 줄: 제품·배포판마다 한 줄 (같은 것은 한 번), 판을 모르는 배포판은 뺀다 */
export function vulnLines(bases: Base[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	const add = (l: string) => {
		if (!seen.has(l)) {
			seen.add(l);
			out.push(l);
		}
	};
	for (const b of bases) {
		if (b.product) add(`${b.product.id} ${b.product.version}`);
		if (b.os && b.os.name && b.os.version) add(`${b.os.name} ${b.os.version}`);
	}
	return out;
}

/** 정확한 버전을 이미지 안에서 보는 명령 */
export function versionCommand(b: Base): string | null {
	const cmd: Record<string, string> = {
		java: 'java -version',
		node: 'node --version',
		python: 'python --version',
		php: 'php --version',
		go: 'go version',
		nginx: 'nginx -v',
		httpd: 'httpd -v',
		redis: 'redis-server --version',
		postgresql: 'postgres --version'
	};
	const c = b.product && cmd[b.product.id];
	return c ? `docker run --rm --entrypoint sh ${b.image} -c '${c}; cat /etc/os-release | head -3'` : null;
}
