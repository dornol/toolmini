/**
 * 버전별 취약점 검사: "tomcat 9.0.80"·Maven 좌표·npm/PyPI 이름이나 gradle·mvn 의존성 트리, package-lock.json 을 넣으면
 * OSV(GitHub Advisory·Bitnami 등을 모은 공개 DB)에 그 버전에 걸린 취약점을 묻고, 고쳐진 버전·지원 종료(endoflife.date)·
 * 실제 공격 여부(CISA KEV)·악용 가능성(FIRST EPSS)을 붙여 "어디까지 올리면 되는지"를 정리한다.
 *
 * 바깥 요청은 모두 이 파일의 함수가 받은 fetch 로만 한다 (시험에서는 고정 응답을 넣는다).
 * - api.osv.dev: 패키지 이름·버전 (질의), 취약점 id (상세)
 * - raw.githubusercontent.com (cisagov/kev-data): KEV 목록 전체 (12시간 저장)
 * - api.first.org: CVE 번호 (EPSS)
 * - endoflife.date: 제품 이름 (지원 종료)
 */
import { parseJavaVersion } from './javaversion';
import { osPackages, osCompare, isOsEco, type OsInfo } from './vuln-os';
import { compareVersions, parse as parseTree, analyze } from './deps';
import { parseEol, type EolInfo, type Release } from './links';
import { fileKind, readFile, parsePurl, FILE_LABEL, type FileKind, type Entry } from './vuln-files';

/** 운영체제 패키지: Debian:12 · Ubuntu:22.04:LTS · Alpine:v3.19 · Rocky Linux:9 · AlmaLinux:9 (vuln-os.ts) */
export type OsEcosystem = `${'Debian' | 'Ubuntu' | 'Alpine' | 'Rocky Linux' | 'AlmaLinux'}:${string}`;
export type Ecosystem = 'Maven' | 'npm' | 'PyPI' | 'Go' | 'crates.io' | 'NuGet' | 'RubyGems' | 'Packagist' | 'Bitnami' | OsEcosystem;
/** version: 이 패키지만 다른 표기로 묻는다 (Bitnami java 의 Java 8 은 8.0.N 과 1.8.N 두 표기가 섞여 있다) */
export type Pkg = { ecosystem: Ecosystem; name: string; version?: string };

/** 이름으로 넣는 제품: 같은 코드를 담은 Maven 패키지들과 서버 배포판(Bitnami)을 함께 묻는다 */
export type Product = {
	id: string;
	label: string;
	/** 알아듣는 이름 (공백·-·_·. 은 무시) */
	names: string[];
	maven?: string[];
	npm?: string[];
	bitnami?: string;
	/** endoflife.date 제품 이름 */
	eol?: string;
	/** 결과에 붙이는 안내 */
	note?: string;
	/** 정확한 버전의 자리 수 (이보다 짧으면 계열만 적은 것: node 16, python 3.12). 기본 3, PostgreSQL 은 2 (16.1) */
	parts?: number;
};

const SPRING_NOTE = 'Spring Boot 버전만 보면 함께 들어오는 Spring Framework·Tomcat·Jackson 의 취약점은 빠집니다. 의존성 트리(gradle dependencies·mvn dependency:tree)를 넣으면 모두 봅니다';
export const PRODUCTS: Product[] = [
	{
		id: 'tomcat',
		label: 'Apache Tomcat',
		names: ['tomcat', '톰캣', 'apache tomcat', 'tomcat-embed-core'],
		maven: [
			'org.apache.tomcat.embed:tomcat-embed-core',
			'org.apache.tomcat:tomcat-catalina',
			'org.apache.tomcat:tomcat-coyote',
			'org.apache.tomcat:tomcat-util',
			'org.apache.tomcat:tomcat-websocket',
			'org.apache.tomcat:tomcat-jasper'
		],
		bitnami: 'tomcat',
		eol: 'tomcat'
	},
	{
		id: 'spring-boot',
		label: 'Spring Boot',
		names: ['spring boot', 'springboot', '스프링부트', '스프링 부트', 'boot'],
		maven: [
			'org.springframework.boot:spring-boot',
			'org.springframework.boot:spring-boot-autoconfigure',
			'org.springframework.boot:spring-boot-actuator',
			'org.springframework.boot:spring-boot-actuator-autoconfigure',
			'org.springframework.boot:spring-boot-devtools'
		],
		eol: 'spring-boot',
		note: SPRING_NOTE
	},
	{
		id: 'spring-framework',
		label: 'Spring Framework',
		names: ['spring', 'spring framework', '스프링', 'spring-core', 'spring-web', 'spring-webmvc'],
		maven: [
			'org.springframework:spring-core',
			'org.springframework:spring-beans',
			'org.springframework:spring-context',
			'org.springframework:spring-expression',
			'org.springframework:spring-web',
			'org.springframework:spring-webmvc',
			'org.springframework:spring-webflux',
			'org.springframework:spring-messaging'
		],
		eol: 'spring-framework'
	},
	{
		id: 'spring-security',
		label: 'Spring Security',
		names: ['spring security', '스프링 시큐리티', '스프링시큐리티'],
		maven: [
			'org.springframework.security:spring-security-core',
			'org.springframework.security:spring-security-web',
			'org.springframework.security:spring-security-config',
			'org.springframework.security:spring-security-crypto'
		],
		eol: 'spring-security'
	},
	{
		id: 'log4j',
		label: 'Apache Log4j',
		names: ['log4j', 'log4j2', 'log4j-core'],
		maven: ['org.apache.logging.log4j:log4j-core', 'org.apache.logging.log4j:log4j-api', 'log4j:log4j'],
		eol: 'log4j'
	},
	{
		id: 'logback',
		label: 'Logback',
		names: ['logback', 'logback-classic'],
		maven: ['ch.qos.logback:logback-classic', 'ch.qos.logback:logback-core']
	},
	{
		id: 'jackson',
		label: 'Jackson',
		names: ['jackson', 'jackson-databind', 'jackson databind'],
		maven: ['com.fasterxml.jackson.core:jackson-databind', 'com.fasterxml.jackson.core:jackson-core']
	},
	{
		id: 'netty',
		label: 'Netty',
		names: ['netty'],
		maven: ['io.netty:netty-codec-http', 'io.netty:netty-codec-http2', 'io.netty:netty-handler', 'io.netty:netty-codec', 'io.netty:netty-common', 'io.netty:netty-transport']
	},
	{
		id: 'jetty',
		label: 'Eclipse Jetty',
		names: ['jetty', 'eclipse jetty'],
		maven: ['org.eclipse.jetty:jetty-server', 'org.eclipse.jetty:jetty-http', 'org.eclipse.jetty:jetty-util', 'org.eclipse.jetty:jetty-io'],
		eol: 'eclipse-jetty'
	},
	{
		id: 'undertow',
		label: 'Undertow',
		names: ['undertow'],
		maven: ['io.undertow:undertow-core']
	},
	{
		id: 'snakeyaml',
		label: 'SnakeYAML',
		names: ['snakeyaml'],
		maven: ['org.yaml:snakeyaml']
	},
	{
		id: 'h2',
		label: 'H2 Database',
		names: ['h2', 'h2database'],
		maven: ['com.h2database:h2']
	},
	{
		id: 'commons-text',
		label: 'Apache Commons Text',
		names: ['commons-text', 'commons text'],
		maven: ['org.apache.commons:commons-text']
	},
	{
		id: 'struts',
		label: 'Apache Struts',
		names: ['struts', 'struts2'],
		maven: ['org.apache.struts:struts2-core']
	},
	{
		id: 'xstream',
		label: 'XStream',
		names: ['xstream'],
		maven: ['com.thoughtworks.xstream:xstream']
	},
	{
		id: 'guava',
		label: 'Guava',
		names: ['guava'],
		maven: ['com.google.guava:guava']
	},
	{
		id: 'hibernate',
		label: 'Hibernate ORM',
		names: ['hibernate', 'hibernate orm', 'hibernate-core'],
		maven: ['org.hibernate.orm:hibernate-core', 'org.hibernate:hibernate-core'],
		eol: 'hibernate-orm'
	},
	{
		id: 'kafka',
		label: 'Apache Kafka',
		names: ['kafka', '카프카', 'apache kafka', 'kafka-clients'],
		maven: ['org.apache.kafka:kafka-clients', 'org.apache.kafka:kafka_2.13'],
		bitnami: 'kafka',
		eol: 'apache-kafka'
	},
	{
		id: 'pgjdbc',
		label: 'PostgreSQL JDBC',
		names: ['pgjdbc', 'postgresql jdbc', 'postgres jdbc'],
		maven: ['org.postgresql:postgresql']
	},
	{
		id: 'mysql-connector',
		label: 'MySQL Connector/J',
		names: ['mysql connector', 'mysql-connector-j', 'mysql-connector-java', 'connector/j'],
		maven: ['com.mysql:mysql-connector-j', 'mysql:mysql-connector-java']
	},
	// 서버·런타임: Bitnami 배포판의 취약점 자료 (원래 제품 버전 기준)
	{
		id: 'nginx',
		label: 'nginx',
		names: ['nginx', '엔진엑스'],
		bitnami: 'nginx',
		eol: 'nginx'
	},
	{
		id: 'httpd',
		label: 'Apache HTTP Server',
		names: ['httpd', 'apache', 'apache httpd', 'apache http server', '아파치'],
		bitnami: 'apache',
		eol: 'apache-http-server'
	},
	{
		id: 'redis',
		label: 'Redis',
		names: ['redis', '레디스'],
		bitnami: 'redis',
		eol: 'redis'
	},
	{
		id: 'valkey',
		label: 'Valkey',
		names: ['valkey'],
		bitnami: 'valkey',
		eol: 'valkey'
	},
	{
		id: 'postgresql',
		label: 'PostgreSQL',
		names: ['postgresql', 'postgres', 'pg', '포스트그레스'],
		bitnami: 'postgresql',
		eol: 'postgresql',
		parts: 2
	},
	{
		id: 'mariadb',
		label: 'MariaDB',
		names: ['mariadb', '마리아db'],
		bitnami: 'mariadb',
		eol: 'mariadb'
	},
	{
		id: 'mongodb',
		label: 'MongoDB',
		names: ['mongodb', 'mongo', '몽고db'],
		bitnami: 'mongodb',
		eol: 'mongodb'
	},
	{
		id: 'elasticsearch',
		label: 'Elasticsearch',
		names: ['elasticsearch', 'elastic', '엘라스틱서치'],
		bitnami: 'elasticsearch',
		eol: 'elasticsearch'
	},
	{
		id: 'kibana',
		label: 'Kibana',
		names: ['kibana'],
		bitnami: 'kibana',
		eol: 'kibana'
	},
	{
		id: 'rabbitmq',
		label: 'RabbitMQ',
		names: ['rabbitmq', 'rabbit'],
		bitnami: 'rabbitmq',
		eol: 'rabbitmq'
	},
	{
		id: 'zookeeper',
		label: 'Apache ZooKeeper',
		names: ['zookeeper', '주키퍼'],
		bitnami: 'zookeeper',
		eol: 'zookeeper'
	},
	{
		id: 'keycloak',
		label: 'Keycloak',
		names: ['keycloak', '키클록'],
		bitnami: 'keycloak',
		eol: 'keycloak'
	},
	{
		id: 'jenkins',
		label: 'Jenkins',
		names: ['jenkins', '젠킨스'],
		bitnami: 'jenkins',
		eol: 'jenkins'
	},
	{
		id: 'grafana',
		label: 'Grafana',
		names: ['grafana', '그라파나'],
		bitnami: 'grafana',
		eol: 'grafana'
	},
	{
		id: 'haproxy',
		label: 'HAProxy',
		names: ['haproxy'],
		bitnami: 'haproxy',
		eol: 'haproxy'
	},
	{ id: 'etcd', label: 'etcd', names: ['etcd'], bitnami: 'etcd', eol: 'etcd' },
	{
		id: 'consul',
		label: 'Consul',
		names: ['consul'],
		bitnami: 'consul',
		eol: 'consul'
	},
	{
		id: 'vault',
		label: 'Vault',
		names: ['vault', 'hashicorp vault'],
		bitnami: 'vault',
		eol: 'hashicorp-vault'
	},
	{
		id: 'gitlab',
		label: 'GitLab',
		names: ['gitlab', '깃랩'],
		bitnami: 'gitlab',
		eol: 'gitlab'
	},
	{
		id: 'argo-cd',
		label: 'Argo CD',
		names: ['argocd', 'argo cd', 'argo-cd'],
		bitnami: 'argo-cd',
		eol: 'argo-cd'
	},
	{
		id: 'node',
		label: 'Node.js',
		names: ['node', 'nodejs', 'node.js', '노드'],
		bitnami: 'node',
		eol: 'nodejs'
	},
	{
		id: 'java',
		label: 'Java (OpenJDK)',
		names: ['java', 'jdk', 'openjdk', 'jre', '자바'],
		bitnami: 'java',
		eol: 'eclipse-temurin',
		note: 'OpenJDK 원본 기준입니다. Temurin·Corretto·Zulu 같은 배포판은 같은 번호에 같은 보안 수정이 들어갑니다'
	},
	{
		id: 'python',
		label: 'Python',
		names: ['python', 'python3', 'cpython', '파이썬'],
		bitnami: 'python',
		eol: 'python'
	},
	{ id: 'php', label: 'PHP', names: ['php'], bitnami: 'php', eol: 'php' },
	{
		id: 'go',
		label: 'Go',
		names: ['go', 'golang'],
		bitnami: 'golang',
		eol: 'go'
	}
];

const norm = (s: string) => s.toLowerCase().replace(/[\s\-_./]/g, '');
const BY_NAME = new Map(PRODUCTS.flatMap((p) => p.names.map((n) => [norm(n), p] as const)));
/** Maven 좌표 → 제품 (트리에서 Tomcat 같은 것을 알아보고 지원 종료를 붙이려고). Boot 는 자기 패키지만 */
const BY_MAVEN = new Map(PRODUCTS.flatMap((p) => (p.maven ?? []).map((m) => [m, p] as const)));

export type Target = {
	/** 화면에 쓰는 이름 */
	label: string;
	version: string;
	pkgs: Pkg[];
	product?: Product;
	/** 어디서 왔나: 입력 줄 번호 (트리·lock 이면 0) */
	line: number;
	/** 운영체제 패키지 목록의 배포판 자체 (Debian 12): 묻는 패키지 없이 지원 종료만 */
	os?: true;
	/** 버전을 계열까지만 적음 (node 16, tomcat 9): x.0.0 으로 물으면 엉뚱한 취약점이 나오므로 묻지 않고 지원 종료만 */
	series?: true;
};
export type InputError = { line: number; input: string; error: string };
export type Parsed = {
	targets: Target[];
	errors: InputError[];
	kind: 'lines' | 'tree' | 'npm-lock' | 'os' | 'java' | FileKind;
	/** CVE·GHSA 번호 (그 취약점 자체를 찾아본다) */
	ids: string[];
	/** 운영체제 패키지 목록이면 그 배포판 */
	os?: OsInfo;
	/** 읽기는 했지만 알아 둘 것 (바이너리 이름이라 일부를 못 찾음 등) */
	notes?: string[];
};
export const KIND_LABEL: Record<Parsed['kind'], string> = { lines: '', tree: '의존성 트리', 'npm-lock': 'package-lock.json', os: '운영체제 패키지 목록', java: 'java -version', ...FILE_LABEL };
/** CVE-2021-44228 · GHSA-jfh8-c2jp-5v3q (대소문자 무시, 정규형으로) */
export function idOf(s: string): string | null {
	const t = s.trim();
	if (/^CVE-\d{4}-\d{4,}$/i.test(t)) return t.toUpperCase();
	if (/^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/i.test(t)) return 'GHSA' + t.slice(4).toLowerCase();
	return null;
}

const ECO: Record<string, Ecosystem> = {
	maven: 'Maven',
	npm: 'npm',
	pypi: 'PyPI',
	pip: 'PyPI',
	go: 'Go',
	golang: 'Go',
	cargo: 'crates.io',
	crates: 'crates.io',
	'crates.io': 'crates.io',
	rust: 'crates.io',
	nuget: 'NuGet',
	gem: 'RubyGems',
	rubygems: 'RubyGems',
	composer: 'Packagist',
	packagist: 'Packagist',
	bitnami: 'Bitnami'
};
const VER = /^v?\d[\w.+~-]*$/;

/** OSV 가 알아듣게 버전을 다듬는다: v 떼기, Bitnami 는 세 자리(15.1 → 15.1.0) */
export function cleanVersion(v: string, eco: Ecosystem): string {
	let s = v.trim().replace(/^v(?=\d)/, '');
	if (eco === 'Bitnami') {
		const m = /^(\d+(?:\.\d+)*)(.*)$/.exec(s);
		if (m) {
			const parts = m[1].split('.');
			while (parts.length < 3) parts.push('0');
			s = parts.join('.') + m[2];
		}
	}
	return s;
}

/**
 * Java 버전을 OSV(Bitnami java) 표기로: 1.8.0_392·8u392(-b08) → 8.0.392, 21.0.2+13(-LTS) → 21.0.2,
 * 네 자리 수정판 21.0.13.1 → 21.0.13 (수정판은 그 버전의 취약점을 모두 고친 것이라 세 자리로 물으면 놓치지 않는다)
 */
export function javaVersion(v: string): string {
	const s = v.trim().replace(/^v(?=\d)/, '');
	const j8 = /^(?:1\.8\.0_|8u)(\d+)(?:-b\d+)?$/i.exec(s);
	if (j8) return `8.0.${+j8[1]}`;
	const m = /^(\d+(?:\.\d+){0,2})(?:\.\d+)*(?:[+-][\w.+-]*)?$/.exec(s);
	return m && +m[1].split('.')[0] >= 9 ? m[1] : s;
}

function productTarget(p: Product, version: string, line: number): Target {
	const pkgs: Pkg[] = [...(p.maven ?? []).map((name) => ({ ecosystem: 'Maven' as const, name })), ...(p.npm ?? []).map((name) => ({ ecosystem: 'npm' as const, name }))];
	if (p.bitnami) pkgs.push({ ecosystem: 'Bitnami', name: p.bitnami });
	let v = version.replace(/^v(?=\d)/, '');
	let product = p;
	if (p.id === 'java') {
		const j = javaVersion(v);
		if (j !== v) product = { ...p, note: `${p.note ? p.note + '. ' : ''}물은 버전: ${j} (입력 ${v})` };
		v = j;
		const j8 = /^8\.0\.(\d+)$/.exec(v);
		if (j8) pkgs.push({ ecosystem: 'Bitnami', name: p.bitnami!, version: `1.8.${j8[1]}` });
	}
	const t: Target = { label: p.label, version: v, pkgs, product, line };
	if (/^\d+(\.\d+)*$/.test(v) && v.split('.').length < (p.parts ?? 3)) t.series = true;
	return t;
}

function pkgTarget(ecosystem: Ecosystem, name: string, version: string, line: number): Target {
	// 알려진 제품의 Maven 패키지면 지원 종료를 붙인다 (그 패키지 하나만 묻는다)
	const product = ecosystem === 'Maven' ? BY_MAVEN.get(name) : undefined;
	return {
		label: ecosystem === 'Maven' || isOsEco(ecosystem) ? name : `${name} (${ecosystem})`,
		version: cleanVersion(version, ecosystem),
		pkgs: [{ ecosystem, name }],
		product: product ? { ...product, note: undefined } : undefined,
		line
	};
}

/** 한 줄: "tomcat 9.0.80", "톰캣 버전: 9.0.80", "g:a:v", "g:a v", "npm:lodash@4.17.20", "lodash@4.17.20", "requests==2.25.0", "pypi requests 2.25.0" */
export function parseLine(raw: string, line = 1): Target | InputError | { id: string } | null {
	const s = raw
		.replace(/\s#.*$|^#.*$/, '')
		.replace(/^\s*[-*•]\s+/, '')
		.trim();
	if (!s) return null;
	const err = (error: string): InputError => ({ line, input: s, error });
	const id = idOf(s);
	if (id) return { id };
	// purl: pkg:maven/org.apache.tomcat.embed/tomcat-embed-core@9.0.80
	if (/^pkg:/i.test(s)) {
		const p = parsePurl(s);
		return p ? pkgTarget(p.eco, p.name, p.version, line) : err('읽지 못한 purl 입니다 (maven·npm·pypi·golang·cargo·nuget·gem·composer, 버전 포함)');
	}

	// 생태계를 앞에 붙인 것: npm:lodash@1.0 · pypi requests 2.0 · maven g:a:v
	const eco = /^([a-z.]+)\s*[:\s]\s*(.+)$/i.exec(s);
	// "go 1.21.0" 처럼 생태계 이름 뒤가 버전뿐이면 제품 이름이다
	if (eco && ECO[eco[1].toLowerCase()] && !VER.test(eco[2].trim())) {
		const e = ECO[eco[1].toLowerCase()];
		const rest = eco[2].trim();
		if (e === 'Maven') {
			const t = parseLine(rest, line);
			if (t && 'pkgs' in t && t.pkgs[0]?.ecosystem === 'Maven') return t;
			return err('Maven 은 group:artifact:버전 으로 적어 주세요');
		}
		const m = /^(.+?)(?:\s+|==|@(?=v?\d))(v?\d[^\s]*)$/.exec(rest);
		if (!m) return err(`버전을 찾지 못했습니다 (예: ${eco[1]}:이름@1.2.3)`);
		return pkgTarget(e, m[1].trim(), m[2], line);
	}
	// Maven 좌표: group:artifact:version (사이에 packaging·classifier 가 있어도)
	let m = /^([\w.-]+):([\w.-]+)(?::[\w.-]+)*?:(v?\d[\w.+-]*)$/.exec(s) ?? /^([\w.-]+):([\w.-]+)(?:\s+|@)(v?\d[\w.+-]*)$/.exec(s);
	if (m && m[1].includes('.')) return pkgTarget('Maven', `${m[1]}:${m[2]}`, m[3], line);
	// requirements.txt: requests==2.25.0
	m = /^([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*===?\s*(v?\d[\w.+!-]*)$/.exec(s);
	if (m) return pkgTarget('PyPI', m[1], m[2], line);
	// npm: lodash@4.17.20, @scope/pkg@1.0.0
	m = /^(@?[\w.-]+(?:\/[\w.-]+)?)@(v?\d[\w.+-]*)$/.exec(s);
	if (m) return pkgTarget('npm', m[1], m[2], line);
	// 제품 이름 + 버전: 마지막 버전 모양 낱말
	const words = s.split(/[\s:=]+/).filter(Boolean);
	const vi = words.findLastIndex((w) => VER.test(w));
	if (vi < 1) return err('버전을 찾지 못했습니다 (예: tomcat 9.0.80)');
	const name = norm(
		words
			.slice(0, vi)
			.join(' ')
			.replace(/버전|version|ver\b|v$/gi, '')
	);
	const os = osLine(name, words[vi], line);
	if (os) return os;
	const p = BY_NAME.get(name);
	if (!p) return err(`모르는 이름입니다. Maven 좌표(group:artifact:버전)나 npm:이름@버전·pypi:이름==버전처럼 적어 주세요`);
	return productTarget(p, words[vi], line);
}

/** 배포판 이름 + 판: 패키지 없이 지원 종료만 (endoflife.date 제품 이름, 판 번호 모양) */
const OS_LINES: { names: string[]; label: string; eol: string; release: RegExp }[] = [
	{ names: ['debian', '데비안'], label: 'Debian', eol: 'debian', release: /^(\d+)(?:\.\d+)*$/ },
	{ names: ['ubuntu', '우분투'], label: 'Ubuntu', eol: 'ubuntu', release: /^(\d\d\.\d\d)(?:\.\d+)?$/ },
	{ names: ['alpine', 'alpinelinux', '알파인'], label: 'Alpine', eol: 'alpine-linux', release: /^(\d+\.\d+)(?:\.\d+)?$/ },
	{ names: ['rocky', 'rockylinux'], label: 'Rocky Linux', eol: 'rocky-linux', release: /^(\d+)(?:\.\d+)*$/ },
	{ names: ['almalinux', 'alma'], label: 'AlmaLinux', eol: 'almalinux', release: /^(\d+)(?:\.\d+)*$/ },
	{ names: ['centos'], label: 'CentOS', eol: 'centos', release: /^(\d+)(?:\.\d+)*$/ },
	{ names: ['amazonlinux', 'amzn'], label: 'Amazon Linux', eol: 'amazon-linux', release: /^(2|2023)(?:\.[\d.]+)?$/ }
];
const OS_BY_NAME = new Map(OS_LINES.flatMap((o) => o.names.map((n) => [n, o] as const)));
function osLine(name: string, version: string, line: number): Target | null {
	const o = OS_BY_NAME.get(name);
	const m = o?.release.exec(version);
	if (!o || !m) return null;
	return { label: o.label, version: m[1], pkgs: [], product: { id: o.eol, label: `${o.label} ${m[1]}`, names: [], eol: o.eol }, line, os: true };
}

/** package-lock.json (v2·v3 의 packages, v1 의 dependencies) */
function npmLock(json: unknown): Target[] | null {
	const j = json as {
		lockfileVersion?: number;
		packages?: Record<string, { version?: string; link?: boolean }>;
		dependencies?: Record<string, { version?: string }>;
	};
	// lockfileVersion 이 있어야 npm 것 (composer.lock 의 packages·NuGet packages.lock.json 의 dependencies 와 구별)
	if (!j || typeof j !== 'object' || typeof j.lockfileVersion !== 'number' || (!j.packages && !j.dependencies)) return null;
	const seen = new Map<string, Target>();
	const add = (name: string, version?: string) => {
		if (!name || !version || !/^\d/.test(version)) return;
		const k = `${name}@${version}`;
		if (!seen.has(k)) seen.set(k, pkgTarget('npm', name, version, 0));
	};
	if (j.packages) for (const [p, v] of Object.entries(j.packages)) if (p.includes('node_modules/') && !v.link) add(p.slice(p.lastIndexOf('node_modules/') + 13), v.version); // 작업공간(packages/x)은 npm 패키지가 아니다
	if (!j.packages && j.dependencies) {
		const walk = (deps: Record<string, { version?: string; dependencies?: Record<string, unknown> }>) => {
			for (const [n, v] of Object.entries(deps)) {
				add(n, v.version);
				if (v.dependencies) walk(v.dependencies as typeof deps);
			}
		};
		walk(j.dependencies as Record<string, { version?: string }>);
	}
	return [...seen.values()];
}

/** 넣은 글을 검사 대상 목록으로: 의존성 트리, lock·빌드 파일·SBOM, 아니면 한 줄에 하나 (제품·패키지·purl·CVE 번호) */
export function parseInput(text: string): Parsed {
	const t = text.trim();
	const empty: Parsed = { targets: [], errors: [], kind: 'lines', ids: [] };
	if (!t) return empty;
	let json: unknown;
	if (t.startsWith('{')) {
		try {
			json = JSON.parse(t);
			const lock = npmLock(json);
			if (lock) return { ...empty, targets: lock, kind: 'npm-lock' };
		} catch {
			/* JSON 이 아니면 아래로 */
		}
	}
	if (/^[\s|]*[+\\]--- |\[INFO\] [+\\|]- |^[+\\|]- /m.test(t)) {
		const p = parseTree(t);
		if (p.trees.length) {
			// 여러 구성(compileClasspath·runtimeClasspath …)이 있으면 모두 합친다
			const seen = new Map<string, Target>();
			for (const tree of p.trees)
				for (const l of analyze(tree, p.tool).libs.values()) {
					if (!/^\d/.test(l.version) || l.group === '' || l.artifact === '') continue;
					const k = `${l.key}:${l.version}`;
					if (!seen.has(k)) seen.set(k, pkgTarget('Maven', l.key, l.version, 0));
				}
			return { ...empty, targets: [...seen.values()], kind: 'tree' };
		}
	}
	// java -version 출력: 그 JDK 하나 (배포판·VM 은 안내로)
	const jv = parseJavaVersion(t);
	if (jv) {
		const java = PRODUCTS.find((p) => p.id === 'java')!;
		const tg = productTarget(java, jv.version, 1);
		const more = [jv.vendor && `배포판 ${jv.vendor}`, jv.openj9 && 'VM 이 HotSpot 이 아니라 OpenJ9 라 HotSpot 만의 취약점은 해당하지 않을 수 있습니다'].filter(Boolean).join(', ');
		if (more) tg.product = { ...tg.product!, note: `${tg.product!.note ? tg.product!.note + '. ' : ''}java -version 에서 읽음: ${more}` };
		const built = [jv.vm, jv.date && `${jv.date} 빌드`].filter(Boolean).join(', ');
		return { ...empty, targets: [tg], kind: 'java', notes: [`${jv.vendor ?? 'OpenJDK'} ${jv.version}${jv.lts ? ' LTS' : ''} (${built}): Java ${tg.version} 의 취약점과 지원 종료를 봅니다`] };
	}
	const targets: Target[] = [];
	const errors: InputError[] = [];
	const ids: string[] = [];
	const seen = new Set<string>();
	const push = (r: Target) => {
		const k = `${r.label}@${r.version}`;
		if (!seen.has(k)) {
			seen.add(k);
			targets.push(r);
		}
	};
	// 운영체제: /etc/os-release + dpkg·apk·rpm 목록. 배포판 자체(지원 종료)도 하나로
	const os = json === undefined ? osPackages(t) : null;
	if (os) {
		if (os.unknownOs) errors.push({ line: 0, input: os.unknownOs, error: 'OSV 에 보안 공지가 없는 배포판입니다 (Debian·Ubuntu·Alpine·Rocky·AlmaLinux·RHEL 8~10 을 봅니다)' });
		else if (!os.os) errors.push({ line: 0, input: os.format ?? '패키지 목록', error: '어느 배포판인지 모릅니다: cat /etc/os-release 의 출력도 함께 넣으세요' });
		errors.push(...os.errors);
		if (os.os) {
			const o = os.os;
			targets.push({ label: o.name, version: o.release, pkgs: [], product: { id: o.eol, label: o.label, names: [], eol: o.eol }, line: 0, os: true });
			for (const e of os.entries) push(pkgTarget(o.eco as OsEcosystem, e.name, e.version, e.line));
		}
		return { targets, errors, kind: 'os', ids, os: os.os, notes: os.notes };
	}
	const kind = fileKind(t, json);
	if (kind) {
		for (const e of readFile(kind, t, json) as Entry[]) {
			if ('error' in e) errors.push(e);
			else if ('product' in e) {
				const p = PRODUCTS.find((x) => x.id === e.product);
				if (p) push(productTarget(p, e.version, e.line));
			} else push(pkgTarget(e.eco, e.name, e.version, e.line));
		}
		return { targets, errors, kind, ids };
	}
	t.split(/\r?\n/).forEach((l, i) => {
		const r = parseLine(l, i + 1);
		if (!r) return;
		if ('error' in r) return errors.push(r);
		if ('id' in r) return void (ids.includes(r.id) || ids.push(r.id));
		push(r);
	});
	return { targets, errors, kind: 'lines', ids };
}

// ── OSV 자료 ──

export type OsvEvent = {
	introduced?: string;
	fixed?: string;
	last_affected?: string;
	limit?: string;
};
export type OsvRange = { type: string; events: OsvEvent[] };
export type OsvAffected = {
	package?: { ecosystem: string; name: string };
	ranges?: OsvRange[];
	versions?: string[];
	database_specific?: Record<string, unknown>;
	ecosystem_specific?: Record<string, unknown>;
};
export type OsvVuln = {
	id: string;
	summary?: string;
	details?: string;
	aliases?: string[];
	/** 배포판 공지(DEBIAN-CVE·RLSA 등)가 가리키는 원래 번호 */
	upstream?: string[];
	published?: string;
	modified?: string;
	withdrawn?: string;
	severity?: { type: string; score: string }[];
	affected?: OsvAffected[];
	references?: { type: string; url: string }[];
	database_specific?: { severity?: string; cwe_ids?: string[] } & Record<string, unknown>;
};

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'unknown';
export const SEVERITY_LABEL: Record<Severity, string> = {
	critical: '심각',
	high: '높음',
	medium: '보통',
	low: '낮음',
	unknown: '등급 없음'
};
const SEV_ORDER: Record<Severity, number> = {
	critical: 4,
	high: 3,
	medium: 2,
	low: 1,
	unknown: 0
};

/** GitHub(MODERATE)·Bitnami(Medium) 등급 이름을 하나로. 없으면 CVSS 3 벡터로 점수를 내서 */
export function severityOf(v: OsvVuln): { level: Severity; score?: number } {
	const s = String(v.database_specific?.severity ?? '').toLowerCase();
	const map: Record<string, Severity> = {
		critical: 'critical',
		high: 'high',
		moderate: 'medium',
		medium: 'medium',
		low: 'low'
	};
	const vec = v.severity?.find((x) => x.type === 'CVSS_V3')?.score;
	const score = vec ? cvss3(vec) : undefined;
	if (map[s]) return { level: map[s], score };
	if (score == null) {
		// 배포판 자체 등급: Ubuntu 우선순위, Red Hat 계열 공지 제목(Important: …), Debian 긴급도
		const distro: Record<string, Severity> = { ...map, important: 'high', negligible: 'low', unimportant: 'low' };
		const ubuntu = v.severity?.find((x) => x.type === 'Ubuntu')?.score?.toLowerCase();
		const title = /^(Critical|Important|Moderate|Low):/.exec(v.summary ?? '')?.[1].toLowerCase();
		const urgency = v.affected
			?.map((a) =>
				String(a.ecosystem_specific?.urgency ?? a.database_specific?.urgency ?? '')
					.toLowerCase()
					.replace(/\*+$/, '')
			)
			.find((u) => distro[u]);
		const d = distro[ubuntu ?? ''] ?? distro[title ?? ''] ?? (urgency ? distro[urgency] : undefined);
		return { level: d ?? 'unknown' };
	}
	return {
		level: score >= 9 ? 'critical' : score >= 7 ? 'high' : score >= 4 ? 'medium' : score > 0 ? 'low' : 'unknown',
		score
	};
}

/** CVSS 3.x 기본 점수 (FIRST 명세의 식 그대로). 벡터가 아니면 undefined */
export function cvss3(vector: string): number | undefined {
	const m = Object.fromEntries(
		vector
			.split('/')
			.slice(1)
			.map((p) => p.split(':'))
	) as Record<string, string>;
	const W = {
		AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 },
		AC: { L: 0.77, H: 0.44 },
		UI: { N: 0.85, R: 0.62 },
		CIA: { H: 0.56, L: 0.22, N: 0 }
	} as const;
	if (
		!/^CVSS:3\.[01]\//.test(vector) ||
		!(m.AV in W.AV) ||
		!(m.AC in W.AC) ||
		!(m.UI in W.UI) ||
		!['U', 'C'].includes(m.S) ||
		![m.C, m.I, m.A].every((x) => x in W.CIA) ||
		!['N', 'L', 'H'].includes(m.PR)
	)
		return;
	const changed = m.S === 'C';
	const pr = m.PR === 'N' ? 0.85 : m.PR === 'L' ? (changed ? 0.68 : 0.62) : changed ? 0.5 : 0.27;
	const iss = 1 - (1 - W.CIA[m.C as 'H']) * (1 - W.CIA[m.I as 'H']) * (1 - W.CIA[m.A as 'H']);
	const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15) : 6.42 * iss;
	const expl = 8.22 * W.AV[m.AV as 'N'] * W.AC[m.AC as 'L'] * pr * W.UI[m.UI as 'N'];
	if (impact <= 0) return 0;
	const roundup = (x: number) => {
		const i = Math.round(x * 100000);
		return i % 10000 === 0 ? i / 100000 : (Math.floor(i / 10000) + 1) / 10;
	};
	return roundup(Math.min(changed ? 1.08 * (impact + expl) : impact + expl, 10));
}

const cmp = (a: string, b: string) => compareVersions(a.replace(/^v(?=\d)/, ''), b.replace(/^v(?=\d)/, ''));
/** 생태계에 맞는 버전 비교: 운영체제 패키지는 dpkg·rpm·apk 규칙, 나머지는 semver 비슷하게 */
/**
 * Bitnami 범위는 SEMVER: 「21.0.13-1115-0」 의 꼬리는 프리릴리스라 21.0.13 보다 작다 (OSV 가 고르는 것과 같게).
 * 그냥 숫자로 이어 보면 21.0.13 < 21.0.13-1115-0 이 되어 이미 고쳐진 21.0.13 을 걸린 것으로 본다
 */
export function bitnamiCmp(a: string, b: string): number {
	const [, ab = a, as] = /^([\d.]+)(?:-(.+))?$/.exec(a) ?? [];
	const [, bb = b, bs] = /^([\d.]+)(?:-(.+))?$/.exec(b) ?? [];
	const c = cmp(ab, bb);
	if (c || as === bs) return c;
	if (as === undefined) return 1;
	if (bs === undefined) return -1;
	return cmp(as.replace(/-/g, '.'), bs.replace(/-/g, '.'));
}
export const cmpFor = (eco?: string) => (eco === 'Bitnami' ? bitnamiCmp : (eco && osCompare(eco)) || cmp);

/**
 * 한 범위(OSV ranges[i].events)에서 그 버전이 걸리는지와, 걸리면 그 뒤로 처음 고쳐진 버전.
 * 사건을 버전 순으로 늘어놓고 그 버전 이하의 마지막 사건이 "도입"이면 걸린 것 (OSV 명세의 판정)
 */
export function rangeFix(events: OsvEvent[], version: string, cmp: (a: string, b: string) => number = cmpFor()): { affected: boolean; fixed?: string } {
	type E = {
		kind: 'introduced' | 'fixed' | 'last_affected';
		ver: string | null;
	};
	const ev: E[] = [];
	for (const e of events) {
		if (e.introduced != null)
			ev.push({
				kind: 'introduced',
				ver: e.introduced === '0' ? null : e.introduced
			});
		if (e.fixed != null) ev.push({ kind: 'fixed', ver: e.fixed });
		if (e.last_affected != null) ev.push({ kind: 'last_affected', ver: e.last_affected });
	}
	ev.sort((a, b) => (a.ver == null ? -1 : b.ver == null ? 1 : cmp(a.ver, b.ver)));
	let affected = false;
	let i = 0;
	for (; i < ev.length; i++) {
		const e = ev[i];
		const c = e.ver == null ? -1 : cmp(e.ver, version);
		if (c > 0) break;
		if (e.kind === 'introduced') affected = true;
		else if (e.kind === 'fixed') affected = false;
		else affected = c === 0;
	}
	if (!affected) return { affected: false };
	for (; i < ev.length; i++) {
		if (ev[i].kind === 'fixed') return { affected: true, fixed: ev[i].ver! };
		if (ev[i].kind === 'last_affected') return { affected: true };
	}
	return { affected: true };
}

const bitnamiBase = (x: string) => x.replace(/^(\d+(?:\.\d+)*)(?:-\d+)+$/, '$1');
const samePkg = (a: OsvAffected, p: Pkg) =>
	a.package?.ecosystem === p.ecosystem && (p.ecosystem === 'PyPI' ? a.package.name.toLowerCase().replace(/[-_.]+/g, '-') === p.name.toLowerCase().replace(/[-_.]+/g, '-') : a.package.name === p.name);

/** 이 취약점이 그 패키지·버전에서 언제 고쳐졌나. 걸리지 않으면 affected: false */
export function fixFor(v: OsvVuln, pkgs: Pkg[], version: string): { affected: boolean; fixed?: string } {
	let affected = false;
	let fixed: string | undefined;
	for (const a of v.affected ?? []) {
		const bit = a.package?.ecosystem === 'Bitnami';
		for (const p of pkgs) {
			if (!samePkg(a, p)) continue;
			const own = p.version ?? version;
			const ver = bit ? cleanVersion(own, 'Bitnami') : own;
			let here = (a.versions ?? []).includes(ver);
			for (const r of a.ranges ?? []) {
				if (r.type === 'GIT') continue;
				const f = rangeFix(r.events, ver, cmpFor(a.package?.ecosystem));
				if (!f.affected) continue;
				here = true;
				// 다른 표기로 물은 것(Java 8 의 1.8.N)은 고친 버전도 원래 표기로
				// Bitnami 는 배포판 빌드 번호를 붙인다 (17.0.21-1115-0 → 17.0.21)
				let fx = bit ? f.fixed && bitnamiBase(f.fixed) : f.fixed?.replace(/^0:/, ''); // rpm 의 epoch 0 은 보이지 않게
				if (fx && p.version && /^1\.8\.\d+$/.test(fx)) fx = `8.0.${fx.slice(4)}`;
				if (fx && (!fixed || cmpFor(a.package?.ecosystem)(fx, fixed) < 0)) fixed = fx;
			}
			if (here) affected = true;
		}
	}
	return { affected, fixed };
}

export type Finding = {
	/** CVE 번호가 있으면 그것, 없으면 OSV id */
	key: string;
	cve?: string;
	ids: string[];
	summary: string;
	severity: Severity;
	score?: number;
	published?: string;
	/** 이 버전에서 고쳐진 버전 (없으면 아직 고친 버전이 없거나 자료에 없음) */
	fixed?: string;
	/** 고친 버전이 다른 계열에만 있다 (advise 가 채운다) */
	otherLine?: boolean;
	sources: string[];
	/** 공지 하나가 여러 CVE 를 고칠 때(Rocky·Alma 공지) 그 번호들. 실제 공격·악용 가능성은 이 중 하나라도로 */
	cves?: string[];
	kev?: { added: string; due?: string; ransomware?: boolean };
	epss?: { score: number; percentile: number };
};

const SOURCE: Record<string, string> = {
	GHSA: 'GitHub',
	BIT: 'Bitnami',
	PYSEC: 'PyPA',
	GO: 'Go',
	RUSTSEC: 'RustSec',
	CVE: 'CVE',
	DEBIAN: 'Debian',
	DSA: 'Debian',
	DLA: 'Debian',
	UBUNTU: 'Ubuntu',
	USN: 'Ubuntu',
	ALPINE: 'Alpine',
	RLSA: 'Rocky',
	ALSA: 'AlmaLinux'
};
/** 이 결과에 걸린 CVE 번호들 */
export const cvesOf = (f: Finding) => f.cves ?? (f.cve ? [f.cve] : []);

/** 같은 CVE 를 여러 DB(GitHub·Bitnami)가 따로 적은 것을 하나로 합친다 */
export function findings(target: Target, vulns: OsvVuln[]): Finding[] {
	const out = new Map<string, Finding>();
	const cmp = cmpFor(target.pkgs[0]?.ecosystem);
	for (const v of vulns) {
		if (v.withdrawn) continue;
		const f = fixFor(v, target.pkgs, target.version);
		if (!f.affected) continue;
		const all = [...new Set([v.id, ...(v.aliases ?? []), ...(v.upstream ?? [])].filter((x) => /^CVE-\d+-\d+$/.test(x)))];
		const cve = all.length === 1 ? all[0] : undefined;
		const key = cve ?? v.id;
		const sev = severityOf(v);
		const src = SOURCE[v.id.split('-')[0]] ?? v.id.split('-')[0];
		const prev = out.get(key);
		if (!prev) {
			out.set(key, {
				key,
				cve,
				ids: [v.id],
				summary: (v.summary || v.details || '').split('\n')[0].trim(),
				severity: sev.level,
				score: sev.score,
				published: v.published?.slice(0, 10),
				fixed: f.fixed,
				sources: [src],
				cves: all.length > 1 ? all : undefined
			});
			continue;
		}
		prev.ids.push(v.id);
		if (!prev.sources.includes(src)) prev.sources.push(src);
		// GitHub 의 요약·등급이 더 다듬어져 있다
		if (src === 'GitHub' || !prev.summary) prev.summary = (v.summary || v.details || prev.summary).split('\n')[0].trim();
		if (SEV_ORDER[sev.level] > SEV_ORDER[prev.severity] && (src === 'GitHub' || prev.severity === 'unknown')) prev.severity = sev.level;
		if (src === 'GitHub' && sev.level !== 'unknown') prev.severity = sev.level;
		prev.score ??= sev.score;
		if (f.fixed && (!prev.fixed || cmp(f.fixed, prev.fixed) > 0)) prev.fixed = f.fixed;
		if (v.published && (!prev.published || v.published.slice(0, 10) < prev.published)) prev.published = v.published.slice(0, 10);
	}
	// 여러 CVE 를 묶은 공지(DSA·DLA)는 그 CVE 가 모두 따로 나와 있으면 겹치므로 뺀다 (Debian 은 CVE 마다 DEBIAN-CVE 기록이 있다)
	for (const [k, f] of out) if (f.cves && f.cves.every((c) => out.has(c))) out.delete(k);
	return [...out.values()];
}

export function sortFindings(list: Finding[]): Finding[] {
	return [...list].sort(
		(a, b) => +!!b.kev - +!!a.kev || SEV_ORDER[b.severity] - SEV_ORDER[a.severity] || (b.epss?.score ?? 0) - (a.epss?.score ?? 0) || (b.published ?? '').localeCompare(a.published ?? '')
	);
}

// ── 지원 종료와 권장 버전 ──

export type Advice = {
	/** 모든 취약점을 고치는 가장 낮은 버전 (같은 계열에서 고친 것만) */
	minFix?: string;
	/** 같은 계열의 최신 버전 (endoflife.date) */
	latest?: string;
	release?: Release;
	/** 지원 중인 가장 새 계열 (LTS 가 있으면 LTS) */
	supported?: Release;
	/** 다른 계열까지 포함해 모두 고치는 버전 */
	allFix?: string;
	noFix: number;
	otherLine: number;
	/** 한 줄씩 보여 줄 권고 */
	lines: { level: 'error' | 'warning' | 'info' | 'ok'; text: string }[];
};

/** 그 버전이 속한 계열 (9.0.80 → 9.0, 18.20.1 → 18): 이름이 가장 길게 맞는 것 */
export function releaseOf(info: EolInfo, version: string): Release | undefined {
	const hit = info.releases.filter((r) => version === r.name || version.startsWith(r.name + '.')).sort((a, b) => b.name.length - a.name.length)[0];
	if (hit) return hit;
	// 계열만 적었는데 계열 이름이 더 길 때 (tomcat 9 → 9.0): 그 하나뿐이면
	const under = info.releases.filter((r) => r.name.startsWith(version + '.'));
	return under.length === 1 ? under[0] : undefined;
}

const DAY = 86400000;
export function advise(target: Target, list: Finding[], eol?: EolInfo, now = Date.now()): Advice {
	// 계열: endoflife.date 의 계열 이름(9.0·18·2.7), 모르면 메이저
	const rel = eol ? releaseOf(eol, target.version) : undefined;
	const lineName = rel?.name ?? target.version.split(/[.-]/)[0];
	const eco = target.pkgs[0]?.ecosystem;
	const cmp = cmpFor(eco);
	// 배포판 패키지는 그 배포판 판이 곧 계열 (보안 업데이트가 새 업스트림 버전을 들여와도 같은 판 안의 것)
	for (const f of list) if (f.fixed) f.otherLine = eco && isOsEco(eco) ? false : !(f.fixed === lineName || f.fixed.startsWith(lineName + '.'));
	const same = list.filter((f) => f.fixed && !f.otherLine);
	const minFix = same.reduce<string | undefined>((m, f) => (!m || cmp(f.fixed!, m) > 0 ? f.fixed : m), undefined);
	const noFix = list.filter((f) => !f.fixed).length;
	const allFix = list.reduce<string | undefined>((m, f) => (f.fixed && (!m || cmp(f.fixed, m) > 0) ? f.fixed : m), undefined);
	const otherLine = list.filter((f) => f.otherLine).length;
	const release = rel;
	const maintained = eol?.releases.filter((r) => r.maintained && !r.eol) ?? [];
	const supported = maintained.find((r) => r.lts) ?? maintained[0];
	const latest = release?.latest ?? undefined;
	const lines: Advice['lines'] = [];
	const v = target.version;
	if (target.os) {
		// 배포판 자체(Debian 12 등): 패키지는 따로, 여기는 지원 종료만
		if (latest) lines.push({ level: 'info', text: `이 판의 최신 포인트 릴리스: ${latest}` });
	} else if (target.series) {
		lines.push({ level: 'info', text: `버전이 계열(${v})까지만 있어 취약점은 보지 않았습니다. 정확한 버전${latest ? `(이 계열 최신 ${latest})` : ''}을 넣으면 그 버전의 취약점을 봅니다` });
	} else if (list.length) {
		if (minFix) {
			if (latest && cmp(latest, minFix) >= 0)
				lines.push({
					level: 'error',
					text: `${latest} 로 올리세요 (${release!.name} 계열 최신. 이 계열에서 고친 취약점 ${same.length}건은 ${minFix} 부터 모두 고쳐짐)`
				});
			else
				lines.push({
					level: 'error',
					text: `${minFix} 이상으로 올리세요 (이 계열에서 고친 취약점 ${same.length}건이 모두 고쳐지는 버전)`
				});
		}
		if (otherLine)
			lines.push({
				level: 'warning',
				text: `${otherLine}건은 다른 계열에서만 고쳐졌습니다: 모두 고치려면 ${allFix} 이상(새 계열)으로 옮겨야 합니다`
			});
		if (noFix)
			lines.push({
				level: 'warning',
				text: `${noFix}건은 자료에 고친 버전이 없습니다: 아직 고쳐지지 않았거나 설정으로 막는 취약점일 수 있으니 원문을 보세요`
			});
	} else if (latest && cmp(latest, v) > 0)
		lines.push({
			level: 'ok',
			text: `알려진 취약점은 없습니다. 같은 계열 최신은 ${latest} 입니다`
		});
	else lines.push({ level: 'ok', text: '알려진 취약점은 없습니다' });
	if (release) {
		const end = release.eolFrom ? Date.parse(release.eolFrom + 'T00:00:00Z') : NaN;
		const to = supported && supported.name !== release.name ? ` 지원 중인 ${supported.name}${supported.lts ? ' (LTS)' : ''}${supported.latest ? ` · ${supported.latest}` : ''} 계열로 옮기세요.` : '';
		// endoflife.date 의 isEol 이 늦게 바뀌어도 날짜가 지났으면 끝난 것
		if (release.eol || (!Number.isNaN(end) && end <= now))
			lines.push({
				level: 'error',
				text: `${release.label} 계열은 ${release.eolFrom ?? ''} 에 지원이 끝났습니다. 새 취약점은 고쳐지지 않습니다.${to}`
			});
		else if (!Number.isNaN(end) && end - now < 183 * DAY)
			lines.push({
				level: 'warning',
				text: `${release.label} 계열은 ${release.eolFrom} 에 지원이 끝납니다 (${Math.max(0, Math.ceil((end - now) / DAY))}일 남음).${to}`
			});
		else if (release.eolFrom)
			lines.push({
				level: 'info',
				text: `${release.label} 계열 지원 종료: ${release.eolFrom}`
			});
	} else if (eol && target.product)
		lines.push({
			level: 'info',
			text: `endoflife.date 에서 ${v} 의 계열을 찾지 못했습니다`
		});
	if (target.product?.note) lines.push({ level: 'info', text: target.product.note });
	return { minFix, allFix, latest, release, supported, noFix, otherLine, lines };
}

// ── 바깥 요청 ──

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const OSV = 'https://api.osv.dev/v1/';
export const KEV_URL = 'https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json';
const EPSS = 'https://api.first.org/data/v1/epss';
const EOL = 'https://endoflife.date/api/v1/products/';

async function json<T>(f: Fetch, url: string, init: RequestInit | undefined, what: string): Promise<T> {
	let res: Response;
	try {
		res = await f(url, init);
	} catch {
		throw new Error(`네트워크 오류로 ${what} 에 연결하지 못했습니다`);
	}
	if (res.status === 429) throw new Error(`${what} 이 요청이 너무 많다고 합니다. 잠시 뒤 다시 해 보세요`);
	if (!res.ok) throw new Error(`${what} 응답 ${res.status}`);
	return (await res.json()) as T;
}

/** 여러 패키지·버전을 한 번에 물어 취약점 id 목록을 받는다 (한 번에 1000개, 결과가 많으면 다음 쪽까지) */
export async function queryIds(f: Fetch, queries: { pkg: Pkg; version: string }[], onPage?: (page: number, found: number) => void): Promise<string[][]> {
	const out: string[][] = queries.map(() => []);
	for (let start = 0; start < queries.length; start += 1000) {
		let todo = queries.slice(start, start + 1000).map((q, i) => ({
			i: start + i,
			q,
			token: undefined as string | undefined
		}));
		for (let round = 0; todo.length && round < 20; round++) {
			const body = {
				queries: todo.map(({ q, token }) => ({
					package: { ecosystem: q.pkg.ecosystem, name: q.pkg.name },
					version: cleanVersion(q.version, q.pkg.ecosystem),
					...(token ? { page_token: token } : {})
				}))
			};
			const r = await json<{
				results: { vulns?: { id: string }[]; next_page_token?: string }[];
			}>(
				f,
				OSV + 'querybatch',
				{
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(body)
				},
				'OSV'
			);
			const next: typeof todo = [];
			todo.forEach((t, k) => {
				const res = r.results?.[k];
				for (const v of res?.vulns ?? []) out[t.i].push(v.id);
				if (res?.next_page_token) next.push({ ...t, token: res.next_page_token });
			});
			todo = next;
			if (todo.length) onPage?.(round + 2, out.reduce((n, x) => n + x.length, 0));
		}
	}
	return out;
}

/**
 * 취약점이 있다고 나온 패키지만 다시 물어 상세까지 받는다 (/v1/query 는 취약점 내용을 통째로 준다: 취약점마다 따로 묻는 것보다 요청이 훨씬 적다).
 * 동시에 6개까지, 결과가 많으면 다음 쪽까지
 */
export async function fullQuery(f: Fetch, queries: { pkg: Pkg; version: string }[], onProgress?: (done: number, total: number) => void): Promise<OsvVuln[][]> {
	const out: OsvVuln[][] = queries.map(() => []);
	let done = 0;
	let next = 0;
	const worker = async () => {
		while (next < queries.length) {
			const i = next++;
			const q = queries[i];
			let token: string | undefined;
			for (let round = 0; round < 20; round++) {
				const body = { package: { ecosystem: q.pkg.ecosystem, name: q.pkg.name }, version: cleanVersion(q.version, q.pkg.ecosystem), ...(token ? { page_token: token } : {}) };
				const r = await json<{ vulns?: OsvVuln[]; next_page_token?: string }>(f, OSV + 'query', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, 'OSV');
				out[i].push(...(r.vulns ?? []));
				token = r.next_page_token;
				if (!token) break;
			}
			onProgress?.(++done, queries.length);
		}
	};
	await Promise.all(Array.from({ length: Math.min(6, queries.length) }, worker));
	return out;
}

export type KevEntry = { added: string; due?: string; ransomware?: boolean };
const KEV_KEY = 'vuln-kev';
const TTL = 12 * 60 * 60 * 1000;
export function parseKev(json: unknown): Map<string, KevEntry> {
	const list = (
		json as {
			vulnerabilities?: {
				cveID: string;
				dateAdded: string;
				dueDate?: string;
				knownRansomwareCampaignUse?: string;
			}[];
		}
	)?.vulnerabilities;
	if (!Array.isArray(list)) throw new Error('KEV 형식이 바뀌었습니다');
	return new Map(
		list.map((v) => [
			v.cveID,
			{
				added: v.dateAdded,
				due: v.dueDate,
				ransomware: v.knownRansomwareCampaignUse === 'Known'
			}
		])
	);
}
/** CISA KEV 전체 (약 2MB). 필요한 칸만 이 브라우저에 12시간 저장 */
export async function kev(f: Fetch, now = Date.now()): Promise<Map<string, KevEntry>> {
	try {
		const c = JSON.parse(localStorage.getItem(KEV_KEY) ?? 'null') as {
			at: number;
			list: [string, KevEntry][];
		} | null;
		if (c && now - c.at < TTL) return new Map(c.list);
	} catch {
		/* 저장소 없음 */
	}
	const m = parseKev(await json(f, KEV_URL, undefined, 'CISA KEV'));
	try {
		localStorage.setItem(KEV_KEY, JSON.stringify({ at: now, list: [...m] }));
	} catch {
		/* 용량 초과 */
	}
	return m;
}

/** FIRST EPSS: CVE 를 50개씩 */
export async function epss(f: Fetch, cves: string[]): Promise<Map<string, { score: number; percentile: number }>> {
	const out = new Map<string, { score: number; percentile: number }>();
	const list = [...new Set(cves)];
	for (let i = 0; i < list.length; i += 50) {
		const part = list.slice(i, i + 50);
		const r = await json<{
			data?: { cve: string; epss: string; percentile: string }[];
		}>(f, `${EPSS}?cve=${part.join(',')}&limit=100`, undefined, 'FIRST EPSS');
		for (const d of r.data ?? []) out.set(d.cve, { score: +d.epss, percentile: +d.percentile });
	}
	return out;
}

export async function eolInfo(f: Fetch, product: string): Promise<EolInfo> {
	return parseEol(product, await json(f, EOL + encodeURIComponent(product), undefined, 'endoflife.date'));
}

export type Report = {
	target: Target;
	findings: Finding[];
	advice: Advice;
	eol?: EolInfo;
	/** 알려진 취약점이 너무 많아(커널 등) 상세를 받지 않은 것의 수. findings 에는 그중 실제 공격 목록(KEV)에 오른 것만 */
	skipped?: number;
};

/** 패키지 하나에 공지가 이보다 많으면 상세를 받지 않는다 (Ubuntu linux 는 1만 건 넘고 건당 200~700KB: 다 받으면 1GB 를 넘는다) */
export const HEAVY = 200;
/** 상세를 생략한 패키지에서 실제 공격 목록(KEV)에 오른 것은 이만큼까지 따로 받는다 */
const HEAVY_KEV = 40;

/** 보고서의 취약점 수 (상세를 생략했으면 알려진 전체) */
export function total(r: Report): number {
	return r.skipped ?? r.findings.length;
}
/** OSV id 의 CVE 번호 (UBUNTU-CVE-…·DEBIAN-CVE-… 포함), 없으면 id 그대로 */
function cveOfId(id: string): string {
	return id.match(/CVE-\d+-\d+/)?.[0] ?? id;
}
export type CheckResult = { reports: Report[]; notes: string[] };

/**
 * 모두 검사한다. 취약점 질의·상세가 실패하면 throw, KEV·EPSS·지원 종료는 실패해도 알림만 남기고 계속한다
 */
export async function check(
	f: Fetch,
	targets: Target[],
	opt: {
		onProgress?: (text: string) => void;
		now?: number;
		eol?: (product: string) => Promise<EolInfo>;
	} = {}
): Promise<CheckResult> {
	const notes: string[] = [];
	const say = opt.onProgress ?? (() => {});
	const flat = targets.flatMap((t, ti) => (t.series ? [] : t.pkgs.map((pkg) => ({ ti, pkg, version: pkg.version ?? t.version }))));
	say(`OSV 에 ${targets.length}개 질의 중`);
	const ids = await queryIds(f, flat, (page, found) => say(`OSV 에 ${targets.length}개 질의 중 · 공지 ${found}건 받음, ${page}쪽째`));
	let kevP: Promise<Map<string, KevEntry>> | undefined;
	const getKev = () => (kevP ??= kev(f, opt.now));
	// 취약점이 하나라도 나온 패키지만 상세까지. 너무 많은 것(커널)은 개수만 세고 실제 공격 목록에 오른 것만
	const hit = flat.filter((_, i) => ids[i].length && ids[i].length <= HEAVY);
	const heavy = flat.map((q, i) => ({ ...q, ids: ids[i] })).filter((q) => q.ids.length > HEAVY);
	const full = hit.length ? await fullQuery(f, hit, (d, n) => say(`취약점 내용 받는 중 ${d}/${n}`)) : [];
	const perTarget = targets.map(() => new Map<string, OsvVuln>());
	hit.forEach((q, i) => full[i].forEach((v) => perTarget[q.ti].set(v.id, v)));
	const skipped = new Map<number, Set<string>>();
	if (heavy.length) {
		for (const q of heavy) {
			const s = skipped.get(q.ti) ?? new Set<string>();
			for (const id of q.ids) s.add(cveOfId(id));
			skipped.set(q.ti, s);
		}
		say('취약점이 아주 많은 패키지에서 실제 공격 중인 것 찾는 중');
		try {
			const k = await getKev();
			const want = heavy.flatMap((q) => [...new Set(q.ids)].filter((id) => k.has(cveOfId(id))).map((id) => ({ ti: q.ti, id }))).slice(0, HEAVY_KEV * heavy.length);
			let next = 0;
			const worker = async () => {
				while (next < want.length) {
					const w = want[next++];
					perTarget[w.ti].set(w.id, await json<OsvVuln>(f, OSV + 'vulns/' + encodeURIComponent(w.id), undefined, 'OSV'));
				}
			};
			await Promise.all(Array.from({ length: Math.min(6, want.length) }, worker));
		} catch (e) {
			notes.push(`취약점이 아주 많은 패키지의 실제 공격 여부를 보지 못했습니다: ${(e as Error).message}`);
		}
	}
	const reports: Report[] = targets.map((target, ti) => ({
		target,
		findings: findings(target, [...perTarget[ti].values()]),
		advice: undefined as unknown as Advice,
		...(skipped.has(ti) ? { skipped: skipped.get(ti)!.size } : {})
	}));
	const cves = reports.flatMap((r) => r.findings.flatMap(cvesOf));
	if (cves.length) {
		say('실제 공격 목록(KEV)·악용 가능성(EPSS) 받는 중');
		const [k, e] = await Promise.allSettled([getKev(), epss(f, cves)]);
		if (k.status === 'fulfilled')
			for (const r of reports)
				for (const x of r.findings)
					x.kev = cvesOf(x)
						.map((c) => k.value.get(c))
						.find(Boolean);
		else notes.push(`실제 공격 목록(CISA KEV)을 받지 못했습니다: ${(k.reason as Error).message}`);
		if (e.status === 'fulfilled')
			for (const r of reports)
				for (const x of r.findings)
					x.epss = cvesOf(x)
						.map((c) => e.value.get(c))
						.reduce<{ score: number; percentile: number } | undefined>((m, y) => (y && (!m || y.score > m.score) ? y : m), undefined);
		else notes.push(`악용 가능성(EPSS)을 받지 못했습니다: ${(e.reason as Error).message}`);
	}
	const products = [...new Set(targets.map((t) => t.product?.eol).filter((p): p is string => !!p))];
	const eols = new Map<string, EolInfo>();
	if (products.length) {
		say('지원 종료 정보 받는 중');
		const got = await Promise.allSettled(products.map((p) => (opt.eol ?? ((x: string) => eolInfo(f, x)))(p)));
		got.forEach((g, i) => {
			if (g.status === 'fulfilled') eols.set(products[i], g.value);
			else notes.push(`${products[i]} 지원 종료 정보를 받지 못했습니다: ${(g.reason as Error).message}`);
		});
	}
	for (const r of reports) {
		r.findings = sortFindings(r.findings);
		r.eol = r.target.product?.eol ? eols.get(r.target.product.eol) : undefined;
		r.advice = advise(r.target, r.findings, r.eol, opt.now);
		if (r.skipped) r.advice.lines = [...skippedLines(r), ...r.advice.lines.filter((l) => l.level !== 'ok')];
	}
	return { reports, notes };
}

/** 상세를 생략한 보고서의 안내 (커널이면 재부팅·컨테이너 안내까지) */
function skippedLines(r: Report): Advice['lines'] {
	const k = r.findings.length;
	const out: Advice['lines'] = [
		{
			level: k ? 'error' : 'warning',
			text: `알려진 취약점이 ${r.skipped}건이나 돼 하나하나의 상세(건당 수백 KB)는 받지 않았습니다. 실제 공격 목록(KEV)에 오른 것만 자세히 봤습니다: ${k}건`
		}
	];
	if (/^(linux|kernel)\b/.test(r.target.label))
		out.push({
			level: 'info',
			text: '커널은 배포판의 최신 커널 패키지로 올린 뒤 재부팅해야 적용됩니다. 컨테이너에서 받은 목록이면 헤더 패키지(linux-libc-dev·kernel-headers)일 뿐이고, 실제로 도는 커널은 호스트의 것입니다'
		});
	return out;
}

export function counts(list: Finding[]): Record<Severity, number> & { kev: number } {
	const c = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0, kev: 0 };
	for (const f of list) {
		c[f.severity]++;
		if (f.kev) c.kev++;
	}
	return c;
}

export const SAMPLE = [
	'tomcat 9.0.80',
	'spring-boot 2.7.18',
	'org.springframework:spring-web:5.3.20',
	'com.fasterxml.jackson.core:jackson-databind:2.13.0',
	'nginx 1.24.0',
	'npm:lodash@4.17.20',
	'pypi:requests==2.25.0',
	'CVE-2021-44228'
].join('\n');

/** 「올리기 전후 비교」 예시: 지금 → 올린 뒤 */
export const COMPARE_SAMPLE = [
	['tomcat 9.0.80', 'com.fasterxml.jackson.core:jackson-databind:2.13.0', 'npm:lodash@4.17.20', 'npm:minimist@1.2.5'].join('\n'),
	['tomcat 9.0.113', 'com.fasterxml.jackson.core:jackson-databind:2.13.4', 'npm:lodash@4.17.21'].join('\n')
] as const;

/** 요약 표의 「올릴 버전」: 같은 계열 최신(고칠 것이 있을 때) → 같은 계열에서 고친 버전 → 새 계열에서만 고친 버전 */
export function upgradeTo(a: Advice): string {
	if (a.minFix) return a.latest && cmp(a.latest, a.minFix) >= 0 ? a.latest : a.minFix;
	return a.allFix ? `${a.allFix} (새 계열)` : '—';
}

/** 결과를 글로 (이슈·메신저에 붙여 넣기) */
export function reportText(reports: Report[]): string {
	const out: string[] = [];
	for (const r of reports) {
		const c = counts(r.findings);
		out.push(
			`## ${r.target.label} ${r.target.version}: 취약점 ${total(r)}건${r.skipped ? ` (상세는 실제 공격 중인 ${r.findings.length}건만)` : r.findings.length ? ` (심각 ${c.critical} · 높음 ${c.high} · 보통 ${c.medium} · 낮음 ${c.low}${c.kev ? ` · 실제 공격 중 ${c.kev}` : ''})` : ''}`
		);
		for (const l of r.advice.lines) out.push(`- ${l.text}`);
		for (const f of r.findings) out.push(`  - ${f.key} [${SEVERITY_LABEL[f.severity]}${f.kev ? ' · KEV' : ''}] ${f.summary}${f.fixed ? ` → ${f.fixed}` : ''}`);
		out.push('');
	}
	return out.join('\n').trim() + '\n';
}

// ── 올리기 전후 비교 ──

/** 두 목록을 한 번에 묻는다 (같은 대상·버전은 한 번만) */
export async function checkPair(f: Fetch, before: Target[], after: Target[], opt: Parameters<typeof check>[2] = {}): Promise<{ before: Report[]; after: Report[]; notes: string[] }> {
	const key = (t: Target) => `${t.label}@${t.version}`;
	const uniq = new Map<string, Target>();
	for (const t of [...before, ...after]) if (!uniq.has(key(t))) uniq.set(key(t), t);
	const r = await check(f, [...uniq.values()], opt);
	const by = new Map(r.reports.map((x) => [key(x.target), x]));
	return { before: before.map((t) => by.get(key(t))!), after: after.map((t) => by.get(key(t))!), notes: r.notes };
}

export type ChangeRow = {
	label: string;
	/** 그 대상의 버전 (같은 이름이 여러 버전이면 쉼표로). 없으면 그쪽 목록에 없음 */
	from?: string;
	to?: string;
	resolved: Finding[];
	added: Finding[];
	kept: Finding[];
};
export type Comparison = { rows: ChangeRow[]; resolved: number; added: number; kept: number };

/** 대상(이름)별로 지금·올린 뒤의 취약점을 맞춰 본다: 해결됨 · 새로 생김 · 그대로 남음 */
export function compareReports(before: Report[], after: Report[]): Comparison {
	type Side = { versions: string[]; found: Map<string, Finding> };
	const group = (list: Report[]) => {
		const m = new Map<string, Side>();
		for (const r of list) {
			const g: Side = m.get(r.target.label) ?? { versions: [], found: new Map() };
			if (!g.versions.includes(r.target.version)) g.versions.push(r.target.version);
			for (const x of r.findings) if (!g.found.has(x.key)) g.found.set(x.key, x);
			m.set(r.target.label, g);
		}
		return m;
	};
	const b = group(before);
	const a = group(after);
	const rows: ChangeRow[] = [];
	for (const label of new Set([...b.keys(), ...a.keys()])) {
		const x = b.get(label);
		const y = a.get(label);
		const resolved = [...(x?.found.values() ?? [])].filter((f) => !y?.found.has(f.key));
		const added = [...(y?.found.values() ?? [])].filter((f) => !x?.found.has(f.key));
		const kept = [...(y?.found.values() ?? [])].filter((f) => x?.found.has(f.key));
		const from = x?.versions.join(', ');
		const to = y?.versions.join(', ');
		if (from === to && !resolved.length && !added.length && !kept.length) continue;
		rows.push({ label, from, to, resolved: sortFindings(resolved), added: sortFindings(added), kept: sortFindings(kept) });
	}
	// 새로 생긴 것 → 남은 것 → 해결된 것 순으로 눈에 띄게
	rows.sort((p, q) => q.added.length - p.added.length || q.kept.length - p.kept.length || q.resolved.length - p.resolved.length || p.label.localeCompare(q.label));
	const sum = (k: 'resolved' | 'added' | 'kept') => rows.reduce((n, r) => n + r[k].length, 0);
	return { rows, resolved: sum('resolved'), added: sum('added'), kept: sum('kept') };
}

export function compareText(c: Comparison): string {
	const out = [`## 올리기 전후: 해결 ${c.resolved} · 새로 생김 ${c.added} · 남음 ${c.kept}`];
	for (const r of c.rows) {
		out.push(`- ${r.label}: ${r.from ?? '(없음)'} → ${r.to ?? '(뺌)'} — 해결 ${r.resolved.length} · 새로 ${r.added.length} · 남음 ${r.kept.length}`);
		for (const f of r.added) out.push(`  - 새로: ${f.key} [${SEVERITY_LABEL[f.severity]}${f.kev ? ' · KEV' : ''}] ${f.summary}`);
		for (const f of r.kept.filter((f) => f.kev || f.severity === 'critical' || f.severity === 'high')) out.push(`  - 남음: ${f.key} [${SEVERITY_LABEL[f.severity]}${f.kev ? ' · KEV' : ''}] ${f.summary}`);
	}
	return out.join('\n') + '\n';
}

/** 의존성 분석 결과의 라이브러리 → 이 도구에 넘길 줄 (group:artifact:version) */
export function libLines(libs: Iterable<{ key: string; version: string }>): string {
	return [...libs]
		.filter((l) => /^\d/.test(l.version))
		.map((l) => `${l.key}:${l.version}`)
		.join('\n');
}

export const osvLink = (id: string) => `https://osv.dev/vulnerability/${encodeURIComponent(id)}`;

// ── CVE·GHSA 번호로 찾아보기 ──

export type AffectedPkg = {
	ecosystem: string;
	name: string;
	/** 사람이 읽는 범위: "2.0-beta9 이상 2.15.0 미만" */
	ranges: { text: string; fixed?: string }[];
};
export type IdReport = {
	id: string;
	cve?: string;
	/** 찾은 기록들 (CVE·GHSA·BIT …) */
	ids: string[];
	found: boolean;
	summary: string;
	details: string;
	severity: Severity;
	score?: number;
	published?: string;
	cwe: string[];
	packages: AffectedPkg[];
	/** 배포판 공지 (SUSE·Alma·Ubuntu …) 수 */
	related: number;
	refs: { label: string; url: string }[];
	kev?: KevEntry;
	epss?: { score: number; percentile: number };
};

/** OSV 범위 사건 → 읽는 글 (계열마다 하나) */
export function rangeText(events: OsvEvent[]): { text: string; fixed?: string }[] {
	const out: { text: string; fixed?: string }[] = [];
	let from: string | null = null;
	for (const e of events) {
		if (e.introduced != null) from = e.introduced;
		else if (e.fixed != null) {
			out.push({ text: `${from == null || from === '0' ? '' : `${from} 이상 `}${e.fixed} 미만`, fixed: e.fixed });
			from = null;
		} else if (e.last_affected != null) {
			out.push({ text: `${from == null || from === '0' ? '' : `${from} 이상 `}${e.last_affected} 까지 (고친 버전 없음)` });
			from = null;
		}
	}
	if (from != null) out.push({ text: from === '0' ? '모든 버전 (고친 버전 없음)' : `${from} 이상 (고친 버전 없음)` });
	return out;
}

const firstPara = (s: string) =>
	s
		.replace(/^#+\s.*$/gm, '')
		.replace(/[*_`]/g, '')
		.split(/\n\s*\n/)
		.map((x) => x.replace(/\s+/g, ' ').trim())
		.find((x) => x.length > 20) ?? '';

/** 여러 기록(CVE 원본·GitHub·Bitnami)을 하나로: 패키지·범위는 모두 모으고, 요약·등급은 GitHub 것을 먼저 */
export function mergeRecords(id: string, records: OsvVuln[]): IdReport {
	const gh = records.find((r) => r.id.startsWith('GHSA-'));
	const cveRec = records.find((r) => r.id.startsWith('CVE-'));
	const cve = [id, ...records.flatMap((r) => [r.id, ...(r.aliases ?? [])])].find((x) => /^CVE-\d+-\d+$/.test(x));
	const sev = [gh, cveRec, ...records]
		.filter(Boolean)
		.map((r) => severityOf(r!))
		.find((x) => x.level !== 'unknown') ?? { level: 'unknown' as Severity };
	const score = records.map((r) => severityOf(r).score).find((x) => x != null);
	const pkgs = new Map<string, AffectedPkg>();
	for (const r of records)
		for (const a of r.affected ?? []) {
			if (!a.package) continue;
			const k = `${a.package.ecosystem}:${a.package.name}`;
			const p = pkgs.get(k) ?? { ecosystem: a.package.ecosystem, name: a.package.name, ranges: [] };
			for (const rg of a.ranges ?? []) {
				if (rg.type === 'GIT') continue;
				for (const x of rangeText(rg.events)) if (!p.ranges.some((y) => y.text === x.text)) p.ranges.push(x);
			}
			if (!p.ranges.length && a.versions?.length) p.ranges.push({ text: `${a.versions.length}개 버전 (${a.versions.slice(0, 3).join(', ')}${a.versions.length > 3 ? ' …' : ''})` });
			pkgs.set(k, p);
		}
	const refs: IdReport['refs'] = [];
	for (const r of [gh, cveRec].filter(Boolean)) refs.push({ label: r!.id, url: osvLink(r!.id) });
	const adv = records.flatMap((r) => r.references ?? []).find((x) => x.type === 'ADVISORY' && !/osv\.dev|github\.com\/advisories/.test(x.url));
	if (adv) refs.push({ label: '공지', url: adv.url });
	const published = records
		.map((r) => r.published?.slice(0, 10))
		.filter(Boolean)
		.sort()[0];
	return {
		id,
		cve,
		ids: records.map((r) => r.id),
		found: records.length > 0,
		summary: (gh?.summary || cveRec?.summary || records.find((r) => r.summary)?.summary || '').trim(),
		details: firstPara(cveRec?.details || gh?.details || records.find((r) => r.details)?.details || ''),
		severity: sev.level,
		score,
		published,
		cwe: [...new Set(records.flatMap((r) => r.database_specific?.cwe_ids ?? []))],
		// Maven·npm 같은 패키지 먼저, Bitnami(서버 배포판)는 뒤로
		packages: [...pkgs.values()]
			.map((p) => ({ ...p, ranges: [...p.ranges].sort((x, y) => (x.fixed && y.fixed ? cmp(x.fixed, y.fixed) : +!x.fixed - +!y.fixed)) }))
			.sort(
				(a, b) =>
					+(a.ecosystem === 'Bitnami') - +(b.ecosystem === 'Bitnami') || +!BY_MAVEN.has(a.name) - +!BY_MAVEN.has(b.name) || a.ecosystem.localeCompare(b.ecosystem) || a.name.localeCompare(b.name)
			),
		related: new Set(records.flatMap((r) => (r as OsvVuln & { related?: string[] }).related ?? [])).size,
		refs
	};
}

/** 번호마다: 그 기록과 별칭(GHSA·BIT …) 기록을 받아 합치고 KEV·EPSS 를 붙인다. 없는 번호는 found: false */
export async function lookup(f: Fetch, ids: string[], opt: { onProgress?: (text: string) => void; now?: number } = {}): Promise<{ reports: IdReport[]; notes: string[] }> {
	const notes: string[] = [];
	const say = opt.onProgress ?? (() => {});
	const get = async (id: string): Promise<OsvVuln | null> => {
		let res: Response;
		try {
			res = await f(OSV + 'vulns/' + encodeURIComponent(id));
		} catch {
			throw new Error('네트워크 오류로 OSV 에 연결하지 못했습니다');
		}
		if (res.status === 404) return null;
		if (!res.ok) throw new Error(`OSV 응답 ${res.status}`);
		return (await res.json()) as OsvVuln;
	};
	const reports: IdReport[] = [];
	for (const [i, id] of ids.entries()) {
		say(`취약점 찾는 중 ${i + 1}/${ids.length}`);
		const main = await get(id);
		const records: OsvVuln[] = main ? [main] : [];
		// 별칭 중 패키지 자료가 있는 것(GitHub·Bitnami·PyPA·Go·RustSec)만 더 받는다
		const more = (main?.aliases ?? []).filter((a) => /^(GHSA|BIT|PYSEC|GO|RUSTSEC|CVE)-/.test(a) && a !== id).slice(0, 6);
		for (const r of await Promise.all(more.map(get))) if (r) records.push(r);
		reports.push(mergeRecords(id, records));
	}
	const cves = reports.map((r) => r.cve).filter((c): c is string => !!c);
	if (cves.length) {
		say('실제 공격 목록(KEV)·악용 가능성(EPSS) 받는 중');
		const [k, e] = await Promise.allSettled([kev(f, opt.now), epss(f, cves)]);
		if (k.status === 'fulfilled') for (const r of reports) r.kev = r.cve ? k.value.get(r.cve) : undefined;
		else notes.push(`실제 공격 목록(CISA KEV)을 받지 못했습니다: ${(k.reason as Error).message}`);
		if (e.status === 'fulfilled') for (const r of reports) r.epss = r.cve ? e.value.get(r.cve) : undefined;
		else notes.push(`악용 가능성(EPSS)을 받지 못했습니다: ${(e.reason as Error).message}`);
	}
	return { reports, notes };
}

export function idText(reports: IdReport[]): string {
	const out: string[] = [];
	for (const r of reports) {
		if (!r.found) {
			out.push(`## ${r.id}: 찾지 못함`, '');
			continue;
		}
		out.push(`## ${r.cve ?? r.id} [${SEVERITY_LABEL[r.severity]}${r.score != null ? ' ' + r.score : ''}${r.kev ? ' · KEV' : ''}] ${r.summary}`);
		for (const p of r.packages) out.push(`- ${p.ecosystem} ${p.name}: ${p.ranges.map((x) => x.text).join(' / ') || '범위 정보 없음'}`);
		out.push('');
	}
	return out.join('\n').trim() + '\n';
}
