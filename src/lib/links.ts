/**
 * 개발 링크 모음: 기본 목록, 이 브라우저에만 저장하는 내 링크·숨김, endoflife.date 버전 정보.
 *
 * 링크는 버전 번호가 들어간 다운로드 주소 대신 공식 첫 페이지·문서·저장소 위주로 넣는다 (덜 깨진다).
 */

export type SubLink = { label: string; url: string };
export type LinkItem = {
	id: string;
	name: string;
	desc: string;
	url: string;
	/** 다운로드·문서·GitHub·Docker Hub 같은 딸린 링크 */
	more?: SubLink[];
	/** endoflife.date 제품 이름 (버전·지원 종료일을 가져올 때) */
	eol?: string;
	keywords?: string;
	/** 내 링크면 true */
	custom?: boolean;
};
export type LinkGroup = { id: string; name: string; items: LinkItem[] };

const hub = (image: string): SubLink => ({ label: 'Docker Hub', url: image.includes('/') ? `https://hub.docker.com/r/${image}` : `https://hub.docker.com/_/${image}` });
const gh = (repo: string): SubLink => ({ label: 'GitHub', url: `https://github.com/${repo}` });

export const GROUPS: LinkGroup[] = [
	{
		id: 'jdk',
		name: 'JDK 배포판',
		items: [
			{ id: 'temurin', name: 'Eclipse Temurin', desc: 'Adoptium 의 무료 OpenJDK 빌드. 컨테이너 기본 이미지로 가장 흔함', url: 'https://adoptium.net/', more: [{ label: '다운로드', url: 'https://adoptium.net/temurin/releases/' }, gh('adoptium'), hub('eclipse-temurin')], eol: 'eclipse-temurin', keywords: 'adoptium openjdk java jdk jre 테무린' },
			{ id: 'corretto', name: 'Amazon Corretto', desc: 'AWS 가 장기 지원하는 무료 OpenJDK 빌드', url: 'https://aws.amazon.com/corretto/', more: [{ label: '문서', url: 'https://docs.aws.amazon.com/corretto/' }, gh('corretto'), hub('amazoncorretto')], eol: 'amazon-corretto', keywords: 'aws amazon openjdk java jdk 코레토 코레또' },
			{ id: 'zulu', name: 'Azul Zulu', desc: 'Azul 의 OpenJDK 빌드. 오래된 버전(8 등)·다양한 플랫폼 지원', url: 'https://www.azul.com/downloads/', more: [hub('azul/zulu-openjdk')], eol: 'azul-zulu', keywords: 'azul openjdk java jdk 줄루' },
			{ id: 'liberica', name: 'BellSoft Liberica', desc: 'Spring Boot 빌드팩(Paketo)의 기본 JDK', url: 'https://bell-sw.com/libericajdk/', more: [hub('bellsoft/liberica-openjdk-debian')], eol: 'bellsoft-liberica', keywords: 'bellsoft paketo buildpacks openjdk java jdk 리베리카' },
			{ id: 'ms-openjdk', name: 'Microsoft Build of OpenJDK', desc: 'Azure 에서 기본으로 쓰는 OpenJDK 빌드', url: 'https://learn.microsoft.com/java/openjdk/', more: [{ label: '다운로드', url: 'https://learn.microsoft.com/java/openjdk/download' }], eol: 'microsoft-build-of-openjdk', keywords: 'microsoft azure openjdk java jdk' },
			{ id: 'graalvm', name: 'GraalVM', desc: '네이티브 이미지(AOT) 빌드. Spring Boot native', url: 'https://www.graalvm.org/', more: [{ label: '다운로드', url: 'https://www.graalvm.org/downloads/' }, gh('oracle/graal')], eol: 'oracle-graalvm', keywords: 'graal native image aot java jdk 그랄' },
			{ id: 'oracle-jdk', name: 'Oracle JDK', desc: 'Oracle 의 JDK. 라이선스(NFTC·OTN) 조건을 확인하고 쓸 것', url: 'https://www.oracle.com/java/technologies/downloads/', eol: 'oracle-jdk', keywords: 'oracle java jdk 오라클' },
			{ id: 'openjdk', name: 'OpenJDK', desc: 'JDK 프로젝트 본가. JEP·버전별 기능 목록', url: 'https://openjdk.org/', more: [{ label: 'JEP 목록', url: 'https://openjdk.org/jeps/0' }, { label: 'Java API 문서', url: 'https://docs.oracle.com/en/java/javase/' }], keywords: 'openjdk jep java api javadoc 자바' },
			{ id: 'sdkman', name: 'SDKMAN!', desc: '여러 JDK·Gradle·Maven 버전을 설치하고 바꿔 쓰기', url: 'https://sdkman.io/', keywords: 'sdkman sdk jdk 버전 관리 설치' },
			{ id: 'whichjdk', name: 'whichjdk.com', desc: '어떤 JDK 배포판을 고를지 정리한 안내', url: 'https://whichjdk.com/', keywords: 'which jdk 고르기 비교 배포판' }
		]
	},
	{
		id: 'spring',
		name: 'Spring · 빌드',
		items: [
			{ id: 'spring-boot', name: 'Spring Boot', desc: '레퍼런스 문서·릴리스 노트·지원 일정', url: 'https://spring.io/projects/spring-boot', more: [{ label: '문서', url: 'https://docs.spring.io/spring-boot/' }, { label: '릴리스 노트', url: 'https://github.com/spring-projects/spring-boot/wiki' }, gh('spring-projects/spring-boot')], eol: 'spring-boot', keywords: 'spring boot 스프링 부트' },
			{ id: 'spring-framework', name: 'Spring Framework', desc: 'Core·Web MVC·WebFlux·Data Access 레퍼런스', url: 'https://spring.io/projects/spring-framework', more: [{ label: '문서', url: 'https://docs.spring.io/spring-framework/reference/' }, gh('spring-projects/spring-framework')], eol: 'spring-framework', keywords: 'spring framework mvc webflux 스프링' },
			{ id: 'initializr', name: 'Spring Initializr', desc: '새 Spring Boot 프로젝트 뼈대 만들기', url: 'https://start.spring.io/', keywords: 'start.spring.io initializr 프로젝트 생성' },
			{ id: 'hibernate', name: 'Hibernate ORM', desc: 'JPA 구현체. 사용자 가이드', url: 'https://hibernate.org/orm/', more: [{ label: '문서', url: 'https://hibernate.org/orm/documentation/' }, gh('hibernate/hibernate-orm')], eol: 'hibernate-orm', keywords: 'hibernate jpa orm 하이버네이트' },
			{ id: 'gradle', name: 'Gradle', desc: '빌드 도구. 사용자 가이드·릴리스', url: 'https://gradle.org/', more: [{ label: '문서', url: 'https://docs.gradle.org/current/userguide/userguide.html' }, { label: '릴리스', url: 'https://gradle.org/releases/' }, gh('gradle/gradle')], eol: 'gradle', keywords: 'gradle kotlin dsl build 그래들' },
			{ id: 'maven', name: 'Apache Maven', desc: '빌드 도구. 플러그인·POM 레퍼런스', url: 'https://maven.apache.org/', more: [{ label: '다운로드', url: 'https://maven.apache.org/download.cgi' }, gh('apache/maven')], eol: 'apache-maven', keywords: 'maven mvn pom build 메이븐' },
			{ id: 'central', name: 'Maven Central', desc: '라이브러리 검색·최신 버전 확인', url: 'https://central.sonatype.com/', more: [{ label: 'MVN Repository', url: 'https://mvnrepository.com/' }], keywords: 'maven central sonatype mvnrepository 의존성 dependency 라이브러리' },
			{ id: 'kotlin', name: 'Kotlin', desc: '언어 문서·릴리스', url: 'https://kotlinlang.org/', more: [{ label: '문서', url: 'https://kotlinlang.org/docs/home.html' }, gh('JetBrains/kotlin')], eol: 'kotlin', keywords: 'kotlin 코틀린' }
		]
	},
	{
		id: 'server',
		name: '서버 · 미들웨어',
		items: [
			{ id: 'tomcat', name: 'Apache Tomcat', desc: '서블릿 컨테이너. 버전별 Servlet·Jakarta EE·Java 대응표', url: 'https://tomcat.apache.org/', more: [{ label: '버전 대응표', url: 'https://tomcat.apache.org/whichversion.html' }, gh('apache/tomcat'), hub('tomcat')], eol: 'tomcat', keywords: 'tomcat servlet jakarta was 톰캣' },
			{ id: 'nginx', name: 'nginx', desc: '웹 서버·리버스 프록시. 디렉티브 레퍼런스', url: 'https://nginx.org/', more: [{ label: '문서', url: 'https://nginx.org/en/docs/' }, hub('nginx')], eol: 'nginx', keywords: 'nginx reverse proxy web server 엔진엑스' },
			{ id: 'httpd', name: 'Apache HTTP Server', desc: '웹 서버(httpd). 모듈·설정 문서', url: 'https://httpd.apache.org/', more: [{ label: '문서', url: 'https://httpd.apache.org/docs/current/' }, hub('httpd')], eol: 'apache-http-server', keywords: 'apache httpd web server 아파치' },
			{ id: 'traefik', name: 'Traefik', desc: '리버스 프록시·로드 밸런서. Docker 라벨·Kubernetes Ingress 로 라우팅 자동 설정', url: 'https://traefik.io/traefik/', more: [{ label: '문서', url: 'https://doc.traefik.io/traefik/' }, gh('traefik/traefik'), hub('traefik')], eol: 'traefik', keywords: 'traefik reverse proxy ingress load balancer 리버스 프록시 로드밸런서' },
			{ id: 'postgresql', name: 'PostgreSQL', desc: '관계형 DB. 최신 버전 문서', url: 'https://www.postgresql.org/', more: [{ label: '문서', url: 'https://www.postgresql.org/docs/current/' }, hub('postgres')], eol: 'postgresql', keywords: 'postgres postgresql db database 포스트그레스' },
			{ id: 'mysql', name: 'MySQL', desc: '관계형 DB. 레퍼런스 매뉴얼', url: 'https://www.mysql.com/', more: [{ label: '문서', url: 'https://dev.mysql.com/doc/' }, hub('mysql')], eol: 'mysql', keywords: 'mysql db database 마이에스큐엘' },
			{ id: 'mariadb', name: 'MariaDB', desc: 'MySQL 호환 관계형 DB', url: 'https://mariadb.org/', more: [{ label: '문서', url: 'https://mariadb.com/docs/' }, hub('mariadb')], eol: 'mariadb', keywords: 'mariadb mysql db database 마리아' },
			{ id: 'redis', name: 'Redis', desc: '인메모리 저장소. 명령어 레퍼런스', url: 'https://redis.io/', more: [{ label: '명령어', url: 'https://redis.io/docs/latest/commands/' }, gh('redis/redis'), hub('redis')], eol: 'redis', keywords: 'redis cache 캐시 레디스' },
			{ id: 'valkey', name: 'Valkey', desc: 'Redis 라이선스 변경 뒤 갈라져 나온 오픈소스(BSD) 포크', url: 'https://valkey.io/', more: [gh('valkey-io/valkey'), hub('valkey/valkey')], eol: 'valkey', keywords: 'valkey redis fork cache 캐시' },
			{ id: 'kafka', name: 'Apache Kafka', desc: '이벤트 스트리밍. 설정·운영 문서', url: 'https://kafka.apache.org/', more: [{ label: '문서', url: 'https://kafka.apache.org/documentation/' }, hub('apache/kafka')], eol: 'apache-kafka', keywords: 'kafka streaming message queue mq 카프카' },
			{ id: 'rabbitmq', name: 'RabbitMQ', desc: '메시지 브로커(AMQP)', url: 'https://www.rabbitmq.com/', more: [{ label: '문서', url: 'https://www.rabbitmq.com/docs' }, hub('rabbitmq')], eol: 'rabbitmq', keywords: 'rabbitmq amqp message queue mq 래빗' },
			{ id: 'mongodb', name: 'MongoDB', desc: '문서형 DB', url: 'https://www.mongodb.com/', more: [{ label: '문서', url: 'https://www.mongodb.com/docs/' }, hub('mongo')], eol: 'mongodb', keywords: 'mongo mongodb nosql db 몽고' },
			{ id: 'elasticsearch', name: 'Elasticsearch', desc: '검색 엔진. 레퍼런스', url: 'https://www.elastic.co/elasticsearch', more: [{ label: '문서', url: 'https://www.elastic.co/docs' }, gh('elastic/elasticsearch')], eol: 'elasticsearch', keywords: 'elasticsearch elastic search 검색 엘라스틱' }
		]
	},
	{
		id: 'container',
		name: '컨테이너 · 운영',
		items: [
			{ id: 'dockerhub', name: 'Docker Hub', desc: '공식 이미지·태그 검색', url: 'https://hub.docker.com/', keywords: 'docker hub image registry 이미지 레지스트리 도커' },
			{ id: 'docker', name: 'Docker', desc: 'Dockerfile·Compose 레퍼런스, Docker Engine 릴리스', url: 'https://docs.docker.com/', more: [{ label: 'Dockerfile', url: 'https://docs.docker.com/reference/dockerfile/' }, { label: 'Compose', url: 'https://docs.docker.com/reference/compose-file/' }, gh('moby/moby')], eol: 'docker-engine', keywords: 'docker dockerfile compose engine 도커' },
			{ id: 'ghcr', name: 'GitHub Container Registry', desc: 'ghcr.io 에 이미지 올리고 받기', url: 'https://docs.github.com/packages/working-with-a-github-packages-registry/working-with-the-container-registry', keywords: 'ghcr github container registry packages 레지스트리' },
			{ id: 'quay', name: 'Quay.io', desc: 'Red Hat 의 컨테이너 레지스트리', url: 'https://quay.io/', keywords: 'quay red hat registry 레지스트리' },
			{ id: 'distroless', name: 'distroless', desc: '셸·패키지 관리자가 없는 최소 런타임 이미지', url: 'https://github.com/GoogleContainerTools/distroless', keywords: 'distroless google base image 이미지 최소' },
			{ id: 'kubernetes', name: 'Kubernetes', desc: '개념·API 레퍼런스·kubectl 치트시트', url: 'https://kubernetes.io/', more: [{ label: '문서', url: 'https://kubernetes.io/docs/home/' }, { label: 'kubectl', url: 'https://kubernetes.io/docs/reference/kubectl/quick-reference/' }, gh('kubernetes/kubernetes')], eol: 'kubernetes', keywords: 'kubernetes k8s kubectl 쿠버네티스' },
			{ id: 'helm', name: 'Helm · Artifact Hub', desc: 'K8s 패키지 관리자와 차트 검색', url: 'https://helm.sh/', more: [{ label: 'Artifact Hub', url: 'https://artifacthub.io/' }], keywords: 'helm chart artifact hub 헬름 차트' },
			{ id: 'alpine', name: 'Alpine Linux', desc: '작은 컨테이너 기본 OS(musl). 패키지 검색', url: 'https://alpinelinux.org/', more: [{ label: '패키지', url: 'https://pkgs.alpinelinux.org/packages' }, hub('alpine')], eol: 'alpine-linux', keywords: 'alpine linux musl apk 알파인' },
			{ id: 'ubuntu', name: 'Ubuntu', desc: 'LTS 릴리스 일정', url: 'https://ubuntu.com/', more: [{ label: '릴리스 주기', url: 'https://ubuntu.com/about/release-cycle' }, hub('ubuntu')], eol: 'ubuntu', keywords: 'ubuntu linux lts 우분투' },
			{ id: 'debian', name: 'Debian', desc: '릴리스(bookworm·trixie 등)와 패키지 검색', url: 'https://www.debian.org/', more: [{ label: '패키지', url: 'https://packages.debian.org/' }, hub('debian')], eol: 'debian', keywords: 'debian linux bookworm trixie 데비안' },
			{ id: 'jenkins', name: 'Jenkins', desc: 'CI 서버. 파이프라인 문법', url: 'https://www.jenkins.io/', more: [{ label: 'Pipeline', url: 'https://www.jenkins.io/doc/book/pipeline/syntax/' }, hub('jenkins/jenkins')], eol: 'jenkins', keywords: 'jenkins ci cd pipeline 젠킨스' },
			{ id: 'gh-actions', name: 'GitHub Actions', desc: '워크플로 문법·Marketplace', url: 'https://docs.github.com/actions', more: [{ label: '워크플로 문법', url: 'https://docs.github.com/actions/reference/workflows-and-actions/workflow-syntax' }, { label: 'Marketplace', url: 'https://github.com/marketplace?type=actions' }], keywords: 'github actions ci cd workflow 워크플로' }
		]
	},
	{
		id: 'runtime',
		name: '언어 · 런타임',
		items: [
			{ id: 'nodejs', name: 'Node.js', desc: '다운로드·API 문서·릴리스 일정', url: 'https://nodejs.org/', more: [{ label: '문서', url: 'https://nodejs.org/docs/latest/api/' }, gh('nodejs/node'), hub('node')], eol: 'nodejs', keywords: 'node nodejs javascript npm 노드' },
			{ id: 'npm', name: 'npm', desc: '패키지 검색', url: 'https://www.npmjs.com/', keywords: 'npm package registry 패키지' },
			{ id: 'python', name: 'Python', desc: '다운로드·문서', url: 'https://www.python.org/', more: [{ label: '문서', url: 'https://docs.python.org/ko/3/' }, { label: 'PyPI', url: 'https://pypi.org/' }, hub('python')], eol: 'python', keywords: 'python pypi pip 파이썬' },
			{ id: 'typescript', name: 'TypeScript', desc: '핸드북·tsconfig 옵션 레퍼런스', url: 'https://www.typescriptlang.org/', more: [{ label: '문서', url: 'https://www.typescriptlang.org/docs/' }, { label: 'tsconfig', url: 'https://www.typescriptlang.org/tsconfig/' }, gh('microsoft/TypeScript')], keywords: 'typescript ts tsc tsconfig 타입스크립트' },
			{ id: 'go', name: 'Go', desc: '다운로드·문서·패키지 검색(pkg.go.dev)', url: 'https://go.dev/', more: [{ label: '문서', url: 'https://go.dev/doc/' }, { label: '패키지', url: 'https://pkg.go.dev/' }, gh('golang/go'), hub('golang')], eol: 'go', keywords: 'go golang 고랭' },
			{ id: 'rust', name: 'Rust', desc: '설치(rustup)·표준 라이브러리 문서·크레이트 검색', url: 'https://www.rust-lang.org/', more: [{ label: '표준 라이브러리', url: 'https://doc.rust-lang.org/std/' }, { label: 'crates.io', url: 'https://crates.io/' }, gh('rust-lang/rust'), hub('rust')], eol: 'rust', keywords: 'rust cargo rustup crates 러스트' }
		]
	},
	{
		id: 'frontend',
		name: '프론트엔드',
		items: [
			{ id: 'react', name: 'React', desc: '학습·API 레퍼런스', url: 'https://react.dev/', more: [{ label: 'API', url: 'https://react.dev/reference/react' }, gh('facebook/react')], eol: 'react', keywords: 'react reactjs jsx hooks 리액트' },
			{ id: 'svelte', name: 'Svelte', desc: 'Svelte·SvelteKit 문서 (이 사이트도 SvelteKit)', url: 'https://svelte.dev/', more: [{ label: '문서', url: 'https://svelte.dev/docs' }, gh('sveltejs/svelte')], eol: 'svelte', keywords: 'svelte sveltekit runes 스벨트' },
			{ id: 'vite', name: 'Vite', desc: '프론트엔드 빌드 도구·개발 서버. 설정 레퍼런스', url: 'https://vite.dev/', more: [{ label: '문서', url: 'https://vite.dev/guide/' }, gh('vitejs/vite')], keywords: 'vite build dev server bundler 빌드 번들러' }
		]
	},
	{
		id: 'reference',
		name: '레퍼런스 · 보안',
		items: [
			{ id: 'mdn', name: 'MDN Web Docs', desc: 'HTML·CSS·JavaScript·Web API 레퍼런스', url: 'https://developer.mozilla.org/ko/', keywords: 'mdn mozilla html css javascript web api 웹' },
			{ id: 'caniuse', name: 'Can I use', desc: '브라우저별 기능 지원 여부', url: 'https://caniuse.com/', keywords: 'caniuse browser support 브라우저 호환' },
			{ id: 'endoflife', name: 'endoflife.date', desc: '제품별 버전·지원 종료일 (이 페이지의 버전 정보 출처)', url: 'https://endoflife.date/', keywords: 'eol end of life 지원 종료 버전' },
			{ id: 'owasp', name: 'OWASP Cheat Sheets', desc: '인증·세션·입력 검증 등 보안 구현 체크리스트', url: 'https://cheatsheetseries.owasp.org/', more: [{ label: 'Top 10', url: 'https://owasp.org/www-project-top-ten/' }], keywords: 'owasp security 보안 cheat sheet top 10' },
			{ id: 'cve', name: 'CVE · 취약점 검색', desc: 'CVE 번호 조회, 패키지별 취약점', url: 'https://www.cve.org/', more: [{ label: 'NVD', url: 'https://nvd.nist.gov/' }, { label: 'GitHub Advisory', url: 'https://github.com/advisories' }, { label: 'OSV', url: 'https://osv.dev/' }], keywords: 'cve nvd vulnerability advisory osv 취약점 보안' },
			{ id: 'ssllabs', name: 'SSL Labs', desc: '서버 TLS 설정 점검', url: 'https://www.ssllabs.com/ssltest/', more: [{ label: 'Mozilla SSL 설정 생성기', url: 'https://ssl-config.mozilla.org/' }], keywords: 'ssl tls https certificate 인증서 점검 nginx 설정' },
			{ id: 'letsencrypt', name: "Let's Encrypt", desc: '무료 TLS 인증서. 발급 한도·문서', url: 'https://letsencrypt.org/', more: [{ label: '문서', url: 'https://letsencrypt.org/docs/' }], keywords: 'letsencrypt certbot acme ssl tls 인증서' },
			{ id: 'semver', name: 'Semantic Versioning', desc: 'MAJOR.MINOR.PATCH 규칙', url: 'https://semver.org/lang/ko/', more: [{ label: 'Conventional Commits', url: 'https://www.conventionalcommits.org/ko/' }], keywords: 'semver version 버전 conventional commits 커밋' },
			{ id: 'github-status', name: '서비스 상태', desc: 'GitHub·Docker Hub·npm 장애 확인', url: 'https://www.githubstatus.com/', more: [{ label: 'Docker', url: 'https://www.dockerstatus.com/' }, { label: 'npm', url: 'https://status.npmjs.org/' }], keywords: 'status 장애 github docker npm outage' }
		]
	}
];

// ── 내 링크 · 숨김 (이 브라우저에만 저장) ──

const CUSTOM_KEY = 'links-custom';
const HIDDEN_KEY = 'links-hidden';
export const CUSTOM_GROUP = '내 링크';

function load<T>(key: string, fallback: T): T {
	try {
		return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
	} catch {
		return fallback;
	}
}
function save(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		/* 저장소를 못 쓰면 이번 방문 동안만 유지 */
	}
}

export const getCustom = (): LinkItem[] => load<LinkItem[]>(CUSTOM_KEY, []).filter(isLink).map((l) => ({ ...l, custom: true }));
export const setCustom = (list: LinkItem[]) => save(CUSTOM_KEY, list.map(({ custom: _, ...l }) => l));
export const getHidden = (): string[] => load<string[]>(HIDDEN_KEY, []).filter((s) => typeof s === 'string');
export const setHidden = (ids: string[]) => save(HIDDEN_KEY, ids);

function isLink(x: unknown): x is LinkItem {
	const l = x as LinkItem;
	return !!l && typeof l.id === 'string' && typeof l.name === 'string' && typeof l.url === 'string';
}

/** http(s) 주소만 받는다. 스킴을 빼먹으면 https:// 를 붙인다 */
export function normalizeUrl(input: string): string {
	const s = input.trim();
	if (!s) throw new Error('주소를 입력하세요');
	const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(s) ? s : `https://${s}`);
	if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('http·https 주소만 넣을 수 있습니다');
	return url.href;
}

export type Backup = { version: 1; custom: Omit<LinkItem, 'custom'>[]; hidden: string[] };

export function exportBackup(): string {
	const backup: Backup = { version: 1, custom: getCustom().map(({ custom: _, ...l }) => l), hidden: getHidden() };
	return JSON.stringify(backup, null, 2);
}

/** 백업 JSON 을 읽어 내 링크(같은 id 는 덮어씀)와 숨김을 합친다 */
export function importBackup(text: string): { added: number; hidden: number } {
	let data: Partial<Backup>;
	try {
		data = JSON.parse(text);
	} catch {
		throw new Error('JSON 형식이 아닙니다');
	}
	if (!data || !Array.isArray(data.custom)) throw new Error('toolmini 링크 백업 형식이 아닙니다 (custom 배열이 없음)');
	const incoming = data.custom.filter(isLink).map((l) => ({ id: l.id, name: String(l.name), url: normalizeUrl(l.url), desc: String(l.desc ?? ''), ...(l.more ? { more: l.more.filter((m) => m && typeof m.url === 'string').map((m) => ({ label: String(m.label), url: normalizeUrl(m.url) })) } : {}) }));
	const byId = new Map(getCustom().map((l) => [l.id, l]));
	for (const l of incoming) byId.set(l.id, { ...l, custom: true });
	setCustom([...byId.values()]);
	const hidden = Array.isArray(data.hidden) ? data.hidden.filter((s) => typeof s === 'string') : [];
	setHidden([...new Set([...getHidden(), ...hidden])]);
	return { added: incoming.length, hidden: hidden.length };
}

export function newId(): string {
	return 'c-' + Math.random().toString(36).slice(2, 10);
}

// ── 찾기 (페이지와 ⌘K 팔레트가 같이 씀) ──

export type Found = { item: LinkItem; group: string };

/** 모든 단어가 들어 있어야 하고, 이름에서 맞으면 앞으로. 숨긴 항목은 뺀다 */
export function searchLinks(query: string, custom: LinkItem[] = getCustom(), hidden: string[] = getHidden()): Found[] {
	const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
	const all: Found[] = [...custom.map((item) => ({ item, group: CUSTOM_GROUP })), ...GROUPS.flatMap((g) => g.items.filter((i) => !hidden.includes(i.id)).map((item) => ({ item, group: g.name })))];
	if (!words.length) return all;
	return all
		.flatMap((f) => {
			const name = f.item.name.toLowerCase();
			const hay = `${name} ${f.item.desc} ${f.item.keywords ?? ''} ${f.group} ${f.item.url} ${(f.item.more ?? []).map((m) => m.label).join(' ')}`.toLowerCase();
			if (!words.every((w) => hay.includes(w))) return [];
			return [{ f, score: words.reduce((s, w) => s + (name.startsWith(w) ? 3 : name.includes(w) ? 2 : 0), 0) }];
		})
		.sort((a, b) => b.score - a.score)
		.map((x) => x.f);
}

// ── endoflife.date 버전 정보 ──

export type Release = { name: string; label: string; lts: boolean; eol: boolean; eolFrom: string | null; maintained: boolean; latest: string | null; latestDate: string | null; latestLink: string | null; releaseDate: string | null };
export type EolInfo = { product: string; page: string; releases: Release[]; fetched: number };

const EOL_KEY = 'links-eol';
const EOL_TTL = 12 * 60 * 60 * 1000;
const API = 'https://endoflife.date/api/v1/products/';

type ApiRelease = { name: string; label?: string; isLts?: boolean; isEol?: boolean; eolFrom?: string | null; isMaintained?: boolean; releaseDate?: string | null; latest?: { name?: string; date?: string | null; link?: string | null } | null };

/** API 응답에서 화면에 쓰는 부분만 남긴다 */
export function parseEol(product: string, json: unknown, now = Date.now()): EolInfo {
	const r = (json as { result?: { releases?: ApiRelease[]; links?: { html?: string } } })?.result;
	if (!r || !Array.isArray(r.releases)) throw new Error('endoflife.date 응답 형식이 바뀌었습니다');
	return {
		product,
		page: r.links?.html ?? `https://endoflife.date/${product}`,
		fetched: now,
		releases: r.releases.map((x) => ({
			name: x.name,
			label: x.label ?? x.name,
			lts: !!x.isLts,
			eol: !!x.isEol,
			eolFrom: x.eolFrom ?? null,
			maintained: x.isMaintained ?? !x.isEol,
			latest: x.latest?.name ?? null,
			latestDate: x.latest?.date ?? null,
			latestLink: x.latest?.link ?? null,
			releaseDate: x.releaseDate ?? null
		}))
	};
}

function eolCache(): Record<string, EolInfo> {
	return load<Record<string, EolInfo>>(EOL_KEY, {});
}

/** 12시간 동안은 이 브라우저에 저장해 둔 값을 쓴다 */
export async function fetchEol(product: string, fresh = false): Promise<EolInfo> {
	const cached = eolCache()[product];
	if (!fresh && cached && Date.now() - cached.fetched < EOL_TTL) return cached;
	const res = await fetch(API + encodeURIComponent(product));
	if (!res.ok) throw new Error(`endoflife.date 응답 ${res.status}`);
	const info = parseEol(product, await res.json());
	const all = eolCache();
	all[product] = info;
	save(EOL_KEY, all);
	return info;
}

export function clearEolCache() {
	try {
		localStorage.removeItem(EOL_KEY);
	} catch {
		/* 없음 */
	}
}

export type EolSummary = {
	/** 지원 중인 LTS 중 가장 새 것, 없으면 지원 중인 가장 새 것 */
	pick: Release | null;
	/** 가장 새 릴리스 (pick 과 다를 때만 따로 보여 줌) */
	newest: Release | null;
	maintained: Release[];
	/** 지원 종료가 6개월 안에 오는 지원 중 릴리스 */
	soon: Release[];
};

/** 날짜 문자열(YYYY-MM-DD)을 비교용 숫자로. 잘못된 값은 NaN */
const day = (s: string | null) => (s ? Date.parse(s + 'T00:00:00Z') : NaN);

export function summarize(info: EolInfo, now = Date.now()): EolSummary {
	const rel = info.releases;
	const maintained = rel.filter((r) => r.maintained && !r.eol);
	const pick = maintained.find((r) => r.lts) ?? maintained[0] ?? null;
	const newest = rel[0] ?? null;
	const SIX_MONTHS = 183 * 24 * 60 * 60 * 1000;
	// LTS 가 있는 제품은 6개월마다 끝나는 비 LTS 를 경고하지 않는다 (JDK 26·27 같은 것)
	const hasLts = rel.some((r) => r.lts);
	const soon = maintained.filter((r) => {
		if (hasLts && !r.lts) return false;
		const t = day(r.eolFrom);
		return !Number.isNaN(t) && t - now < SIX_MONTHS;
	});
	return { pick, newest: newest && newest !== pick ? newest : null, maintained, soon };
}
