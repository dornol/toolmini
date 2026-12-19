/**
 * Spring 설정 도우미의 Redis · Kafka · Mail · HTTPS(server.ssl) 탭.
 * DataSource 와 같은 틀: 폼 → Entry 목록(+ 알림·의존성), 출력 형식은 springconf.render 가 맡는다.
 * 키는 Boot 세대(2.7 / 3.1 이상 / 4.x)에 맞추고, tests/unit/springsvc.test.mjs 가 boot-meta.ts 로 검사한다.
 */
import type { Entry } from './config.js';
import { depsOf, type BootGen, type Deps, type Finding } from './springconf.js';

export type Built = { entries: Entry[]; notes: string[]; deps: Deps; warnings: Finding[] };
const SB = 'org.springframework.boot';

// ── Redis ──────────────────────────────

export type RedisMode = 'standalone' | 'sentinel' | 'cluster' | 'url';
export type RedisForm = {
	mode: RedisMode;
	host: string;
	port: string;
	username: string;
	password: string;
	database: string;
	url: string;
	ssl: boolean;
	timeout: string;
	connectTimeout: string;
	clientName: string;
	sentinelMaster: string;
	sentinelNodes: string;
	sentinelPassword: string;
	clusterNodes: string;
	maxRedirects: string;
	refresh: boolean;
	pool: { on: boolean; maxActive: string; maxIdle: string; minIdle: string; maxWait: string };
};

export function defaultRedis(): RedisForm {
	return {
		mode: 'standalone',
		host: 'localhost',
		port: '6379',
		username: '',
		password: '${REDIS_PASSWORD}',
		database: '0',
		url: 'rediss://default:${REDIS_PASSWORD}@redis.example.com:6379/0',
		ssl: false,
		timeout: '2s',
		connectTimeout: '',
		clientName: '',
		sentinelMaster: 'mymaster',
		sentinelNodes: 'sentinel1:26379,sentinel2:26379,sentinel3:26379',
		sentinelPassword: '',
		clusterNodes: 'redis1:6379,redis2:6379,redis3:6379',
		maxRedirects: '',
		refresh: true,
		pool: { on: false, maxActive: '8', maxIdle: '8', minIdle: '0', maxWait: '' }
	};
}

export function buildRedis(f: RedisForm, boot: BootGen): Built {
	// Boot 3 에서 spring.redis → spring.data.redis
	const p = boot === '2.7' ? 'spring.redis' : 'spring.data.redis';
	const e: Entry[] = [];
	const notes: string[] = [];
	const warnings: Finding[] = [];
	const add = (k: string, v: string) => v.trim() && e.push({ key: `${p}.${k}`, value: v.trim() });
	if (f.mode === 'url') {
		add('url', f.url);
		notes.push('url 을 쓰면 host·port·password·database·ssl 은 무시되고 url 이 이깁니다. rediss:// 는 TLS 입니다.');
		if (/:\/\/[^@/]*[#%?/][^@/]*@/.test(f.url)) warnings.push({ level: 'warning', text: '비밀번호에 # % ? / 같은 글자가 있으면 URL 에서는 %23 처럼 인코딩해야 합니다. 아니면 url 대신 host·password 로 나눠 적으세요.' });
	} else {
		if (f.mode === 'standalone') {
			add('host', f.host);
			add('port', f.port);
		} else if (f.mode === 'sentinel') {
			add('sentinel.master', f.sentinelMaster);
			add('sentinel.nodes', f.sentinelNodes.replace(/\s+/g, ''));
			add('sentinel.password', f.sentinelPassword);
			notes.push('sentinel.password 는 Sentinel 자신의 비밀번호, password 는 Redis 데이터 노드의 비밀번호입니다.');
		} else {
			add('cluster.nodes', f.clusterNodes.replace(/\s+/g, ''));
			add('cluster.max-redirects', f.maxRedirects);
			if (f.refresh) {
				// 장애 조치 뒤 바뀐 토폴로지를 Lettuce 가 다시 읽게 (ElastiCache·클러스터 failover 후 MOVED·타임아웃)
				if (boot !== '4') add('lettuce.cluster.refresh.adaptive', 'true');
				add('lettuce.cluster.refresh.period', '30s');
				if (boot === '4') notes.push('Boot 4.1 부터 Lettuce 의 adaptive 토폴로지 갱신은 기본으로 켜져 있어 period 만 적습니다 (4.0 은 adaptive=true 도 적으세요).');
			}
			notes.push('클러스터 모드는 DB 0 만 있습니다 (SELECT 불가): database 를 적지 않습니다. ElastiCache 는 configuration endpoint 하나만 nodes 에 적어도 됩니다.');
		}
		add('username', f.username);
		add('password', f.password);
		if (f.mode !== 'cluster' && f.database.trim() && f.database.trim() !== '0') add('database', f.database);
		if (f.ssl) e.push({ key: boot === '2.7' ? 'spring.redis.ssl' : 'spring.data.redis.ssl.enabled', value: 'true' });
		if (f.username.trim()) notes.push('username 은 Redis 6 ACL 사용자입니다. 옛 requirepass 만 쓰면 비우거나 default 로 둡니다.');
		if (/^(localhost|127\.0\.0\.1)$/i.test(f.host.trim()) && f.mode === 'standalone') notes.push('컨테이너 안에서 localhost 는 컨테이너 자신입니다: compose 면 redis 서비스 이름을 쓰세요.');
		if (/cache\.amazonaws\.com$/i.test(f.host.trim()) && !f.ssl) warnings.push({ level: 'warning', text: 'ElastiCache 에서 전송 중 암호화를 켰다면 ssl 도 켜야 합니다 (안 켜면 연결이 바로 끊김).' });
		if (/\.redis\.cache\.windows\.net$/i.test(f.host.trim()) && (f.port.trim() !== '6380' || !f.ssl)) warnings.push({ level: 'warning', text: 'Azure Cache for Redis 의 TLS 포트는 6380 입니다 (6379 비 TLS 포트는 기본으로 꺼져 있음): port 6380 + ssl.' });
	}
	add('timeout', f.timeout);
	add('connect-timeout', f.connectTimeout);
	add('client-name', f.clientName);
	const deps = [{ group: SB, artifact: 'spring-boot-starter-data-redis' }];
	if (f.pool.on) {
		add('lettuce.pool.max-active', f.pool.maxActive);
		add('lettuce.pool.max-idle', f.pool.maxIdle);
		add('lettuce.pool.min-idle', f.pool.minIdle);
		add('lettuce.pool.max-wait', f.pool.maxWait);
		deps.push({ group: 'org.apache.commons', artifact: 'commons-pool2' });
		notes.push('Lettuce 는 연결 하나를 여러 스레드가 같이 써서 보통 풀이 필요 없습니다. 트랜잭션(MULTI)·블로킹 명령(BLPOP)을 많이 쓸 때 켜세요. 풀은 commons-pool2 가 있어야 동작합니다.');
	}
	if (!f.timeout.trim()) notes.push('timeout 을 비우면 Lettuce 기본(60초)이라 Redis 가 멈췄을 때 요청이 오래 붙잡힙니다. 1~3초로 두세요.');
	return { entries: e, notes, warnings, deps: depsOf(deps, ['버전은 Spring Boot 가 관리합니다.']) };
}

/** redis://[user[:pw]@]host[:port][/db] → 폼 칸 */
export function parseRedisUrl(input: string): { form: Partial<RedisForm>; findings: Finding[] } | undefined {
	const m = /^(rediss?):\/\/(?:([^:@/]*)(?::([^@/]*))?@)?([^:/?]+)(?::(\d+))?(?:\/(\d+))?\/?$/i.exec(input.trim());
	if (!m) return;
	const findings: Finding[] = [];
	const form: Partial<RedisForm> = { mode: 'standalone', host: m[4], port: m[5] ?? '6379', ssl: m[1].toLowerCase() === 'rediss', database: m[6] ?? '0', url: input.trim() };
	if (m[2] !== undefined && m[3] === undefined) {
		// redis://:pw@ 가 아닌 redis://pw@ 는 사용자 이름으로 읽힌다
		form.password = decodeURIComponent(m[2]);
		findings.push({ level: 'warning', text: 'redis://비밀번호@host 로 적었다면 사용자 이름으로 읽힙니다: 비밀번호만 있으면 redis://:비밀번호@host 처럼 : 를 앞에 붙이세요.' });
	} else {
		if (m[2]) form.username = decodeURIComponent(m[2]);
		if (m[3] !== undefined) form.password = decodeURIComponent(m[3]);
	}
	if (m[1].toLowerCase() === 'redis' && /cache\.amazonaws\.com|redis\.cache\.windows\.net|upstash\.io|redislabs\.com|redis-cloud\.com/i.test(m[4])) findings.push({ level: 'warning', text: '관리형 Redis 인데 redis:// (평문)입니다. TLS 를 켠 서비스면 rediss:// 로 써야 합니다.' });
	return { form, findings };
}

// ── Kafka ──────────────────────────────

export type KafkaSecurity = 'none' | 'sasl-plain' | 'scram' | 'msk-iam' | 'mtls';
export const KAFKA_SECURITY: [KafkaSecurity, string][] = [
	['none', '없음 (PLAINTEXT)'],
	['sasl-plain', 'SASL/PLAIN (Confluent Cloud)'],
	['scram', 'SASL/SCRAM-SHA-512 (MSK SCRAM·자체 운영)'],
	['msk-iam', 'AWS MSK IAM'],
	['mtls', 'mTLS (클라이언트 인증서)']
];
export type ValueFormat = 'string' | 'json' | 'bytes';
export type KafkaForm = {
	servers: string;
	clientId: string;
	security: KafkaSecurity;
	saslUser: string;
	saslPassword: string;
	keyStore: string;
	keyStorePassword: string;
	trustStore: string;
	trustStorePassword: string;
	producer: boolean;
	consumer: boolean;
	valueFormat: ValueFormat;
	acks: '' | 'all' | '1' | '0';
	compression: '' | 'lz4' | 'zstd' | 'snappy' | 'gzip';
	groupId: string;
	offsetReset: '' | 'earliest' | 'latest';
	errorHandling: boolean;
	trusted: string;
	maxPoll: string;
	ackMode: '' | 'record' | 'batch' | 'manual' | 'manual_immediate';
	concurrency: string;
};

export function defaultKafka(): KafkaForm {
	return {
		servers: 'localhost:9092',
		clientId: '',
		security: 'none',
		saslUser: '${KAFKA_USERNAME}',
		saslPassword: '${KAFKA_PASSWORD}',
		keyStore: 'file:/etc/kafka/client.p12',
		keyStorePassword: '${KAFKA_KEYSTORE_PASSWORD}',
		trustStore: 'file:/etc/kafka/truststore.p12',
		trustStorePassword: '${KAFKA_TRUSTSTORE_PASSWORD}',
		producer: true,
		consumer: true,
		valueFormat: 'json',
		acks: 'all',
		compression: '',
		groupId: 'my-app',
		offsetReset: 'earliest',
		errorHandling: true,
		trusted: 'com.example.event',
		maxPoll: '',
		ackMode: '',
		concurrency: ''
	};
}

const KS = 'org.apache.kafka.common.serialization';
const SKS = 'org.springframework.kafka.support.serializer';

/** Spring Kafka 4 (Boot 4) 는 Jackson 3 용 JacksonJson* 를 쓰고, Jackson 2 의 Json* 는 deprecated */
export function jsonSerde(boot: BootGen) {
	return boot === '4' ? { ser: `${SKS}.JacksonJsonSerializer`, de: `${SKS}.JacksonJsonDeserializer` } : { ser: `${SKS}.JsonSerializer`, de: `${SKS}.JsonDeserializer` };
}

export function buildKafka(f: KafkaForm, boot: BootGen): Built {
	const e: Entry[] = [];
	const notes: string[] = [];
	const warnings: Finding[] = [];
	const add = (k: string, v: string) => v.trim() && e.push({ key: `spring.kafka.${k}`, value: v.trim() });
	add('bootstrap-servers', f.servers.replace(/\s+/g, ''));
	add('client-id', f.clientId);
	const deps = [{ group: 'org.springframework.kafka', artifact: 'spring-kafka' }] as { group: string; artifact: string; version?: string; runtime?: boolean }[];
	const jaas = (module: string, u: string, pw: string) => `${module} required username="${u}" password="${pw}";`;
	switch (f.security) {
		case 'sasl-plain':
			add('security.protocol', 'SASL_SSL');
			add('properties.sasl.mechanism', 'PLAIN');
			add('properties.sasl.jaas.config', jaas('org.apache.kafka.common.security.plain.PlainLoginModule', f.saslUser, f.saslPassword));
			notes.push('Confluent Cloud 는 API key 가 username, API secret 이 password 입니다. 포트는 9092 (SASL_SSL).');
			break;
		case 'scram':
			add('security.protocol', 'SASL_SSL');
			add('properties.sasl.mechanism', 'SCRAM-SHA-512');
			add('properties.sasl.jaas.config', jaas('org.apache.kafka.common.security.scram.ScramLoginModule', f.saslUser, f.saslPassword));
			notes.push('MSK SCRAM 브로커 포트는 9096 입니다. 사용자·비밀번호는 Secrets Manager 에 있는 값입니다.');
			break;
		case 'msk-iam':
			add('security.protocol', 'SASL_SSL');
			add('properties.sasl.mechanism', 'AWS_MSK_IAM');
			add('properties.sasl.jaas.config', 'software.amazon.msk.auth.iam.IAMLoginModule required;');
			add('properties.sasl.client.callback.handler.class', 'software.amazon.msk.auth.iam.IAMClientCallbackHandler');
			deps.push({ group: 'software.amazon.msk', artifact: 'aws-msk-iam-auth', version: '2.2.0', runtime: true });
			notes.push('MSK IAM 브로커 포트는 9098 입니다. 자격 증명은 기본 체인(파드의 IRSA·EC2 인스턴스 역할)에서 읽고, 그 역할에 kafka-cluster:Connect 등 권한이 있어야 합니다.');
			notes.push('aws-msk-iam-auth 는 Spring Boot 가 버전을 관리하지 않습니다: 최신 버전을 확인하세요.');
			break;
		case 'mtls':
			add('security.protocol', 'SSL');
			add('ssl.key-store-location', f.keyStore);
			add('ssl.key-store-password', f.keyStorePassword);
			add('ssl.key-store-type', 'PKCS12');
			add('ssl.trust-store-location', f.trustStore);
			add('ssl.trust-store-password', f.trustStorePassword);
			add('ssl.trust-store-type', 'PKCS12');
			notes.push('MSK TLS 브로커 포트는 9094 입니다. 공인 CA 로 서명된 브로커면 trust-store 는 비워도 JVM 기본 cacerts 를 씁니다.');
			break;
	}
	if (/:9092\b/.test(f.servers) && (f.security === 'scram' || f.security === 'msk-iam' || f.security === 'mtls') && /amazonaws\.com/.test(f.servers)) warnings.push({ level: 'warning', text: 'MSK 는 인증 방식마다 포트가 다릅니다 (평문 9092, TLS 9094, SCRAM 9096, IAM 9098).' });
	if (/^(localhost|127\.0\.0\.1):/i.test(f.servers.trim())) notes.push('컨테이너 안에서 localhost:9092 는 컨테이너 자신입니다. 브로커의 advertised.listeners 가 클라이언트가 닿는 주소여야 합니다 (연결은 되는데 그다음에 멈추는 흔한 원인).');
	const js = jsonSerde(boot);
	const ser = f.valueFormat === 'json' ? js.ser : f.valueFormat === 'bytes' ? `${KS}.ByteArraySerializer` : `${KS}.StringSerializer`;
	const de = f.valueFormat === 'json' ? js.de : f.valueFormat === 'bytes' ? `${KS}.ByteArrayDeserializer` : `${KS}.StringDeserializer`;
	if (f.producer) {
		add('producer.key-serializer', `${KS}.StringSerializer`);
		add('producer.value-serializer', ser);
		add('producer.acks', f.acks);
		add('producer.compression-type', f.compression);
		if (f.acks && f.acks !== 'all') warnings.push({ level: 'info', text: `acks=${f.acks} 는 브로커 장애 때 메시지를 잃을 수 있습니다. Kafka 클라이언트 3.0 부터 기본은 all + 멱등성(enable.idempotence) 입니다.` });
	}
	if (f.consumer) {
		add('consumer.group-id', f.groupId);
		add('consumer.auto-offset-reset', f.offsetReset);
		add('consumer.key-deserializer', `${KS}.StringDeserializer`);
		if (f.errorHandling) {
			add('consumer.value-deserializer', `${SKS}.ErrorHandlingDeserializer`);
			add('consumer.properties.spring.deserializer.value.delegate.class', de);
			notes.push('ErrorHandlingDeserializer 로 감싸면 형식이 틀린 메시지(poison pill)가 와도 컨슈머가 같은 오프셋에서 무한 반복하지 않고 오류 처리기(DefaultErrorHandler·DLT)로 넘어갑니다.');
		} else add('consumer.value-deserializer', de);
		if (f.valueFormat === 'json') {
			add('consumer.properties.spring.json.trusted.packages', f.trusted);
			if (f.trusted.trim() === '*') warnings.push({ level: 'warning', text: "trusted.packages='*' 는 메시지 헤더의 아무 클래스나 만들 수 있게 합니다. 이벤트 클래스 패키지만 적으세요." });
			if (!f.trusted.trim()) warnings.push({ level: 'warning', text: 'JSON 을 받을 때 trusted.packages 가 없으면 "The class … is not in the trusted packages" 오류가 납니다.' });
			notes.push('JSON 직렬화기는 __TypeId__ 헤더에 보낸 쪽 클래스 이름을 넣습니다. 받는 쪽 패키지가 다르면 spring.json.type.mapping 으로 이름을 맞추거나 spring.json.use.type.headers=false + spring.json.value.default.type 을 쓰세요.');
			if (boot === '4') notes.push('Spring Kafka 4 (Boot 4) 는 Jackson 3 용 JacksonJsonSerializer·JacksonJsonDeserializer 를 쓰고, 예전 JsonSerializer·JsonDeserializer 는 deprecated 입니다.');
		}
		add('consumer.max-poll-records', f.maxPoll);
		add('listener.ack-mode', f.ackMode);
		add('listener.concurrency', f.concurrency);
		if (f.offsetReset) notes.push(`auto-offset-reset=${f.offsetReset} 는 그 group-id 로 커밋된 오프셋이 없을 때만 씁니다. 이미 읽은 적 있는 그룹은 마지막 커밋 위치부터 읽습니다.`);
		if (f.concurrency.trim()) notes.push('concurrency 는 토픽 파티션 수보다 크면 남는 스레드가 놉니다.');
		if (f.ackMode.startsWith('manual')) notes.push('manual ack 는 리스너가 Acknowledgment 를 받아 acknowledge() 를 불러야 커밋됩니다.');
	}
	return { entries: e, notes, warnings, deps: depsOf(deps, ['spring-kafka 버전은 Spring Boot 가 관리합니다.']) };
}

// ── Mail ──────────────────────────────

export type MailSecurity = 'starttls' | 'ssl' | 'none';
export type MailPreset = { id: string; name: string; host: string; port: string; security: MailSecurity; notes: string[] };
export const MAIL_PRESETS: MailPreset[] = [
	{ id: 'gmail', name: 'Gmail', host: 'smtp.gmail.com', port: '587', security: 'starttls', notes: ['Gmail 은 계정 비밀번호로 SMTP 로그인을 받지 않습니다: 2단계 인증을 켜고 앱 비밀번호(16자)를 만들어 password 에 넣으세요.', '보내는 사람(From)은 그 Gmail 주소이거나 Gmail 에 등록한 별칭이어야 합니다.'] },
	{ id: 'naver', name: '네이버', host: 'smtp.naver.com', port: '465', security: 'ssl', notes: ['네이버 메일 환경설정 → POP3/IMAP 설정에서 SMTP 사용을 켜야 합니다. 2단계 인증을 쓰면 애플리케이션 비밀번호를 만드세요.', 'username 은 아이디(@naver.com 앞)이고 From 은 그 주소여야 합니다.'] },
	{ id: 'daum', name: '다음·카카오', host: 'smtp.daum.net', port: '465', security: 'ssl', notes: ['다음 메일 환경설정 → IMAP/SMTP 사용을 켜야 합니다.'] },
	{ id: 'm365', name: 'Microsoft 365', host: 'smtp.office365.com', port: '587', security: 'starttls', notes: ['메일함마다 SMTP AUTH 를 켜야 하고, Microsoft 는 SMTP 기본 인증(비밀번호)을 단계적으로 막고 있습니다: 막혔다면 OAuth 나 다른 발송 서비스를 쓰세요.'] },
	{ id: 'ses', name: 'AWS SES', host: 'email-smtp.ap-northeast-2.amazonaws.com', port: '587', security: 'starttls', notes: ['SES SMTP 사용자·비밀번호는 IAM 액세스 키와 다릅니다: SES 콘솔에서 SMTP 자격 증명을 만드세요.', '샌드박스 상태에서는 인증한 주소로만 보낼 수 있습니다. 호스트의 리전을 맞추세요.'] },
	{ id: 'custom', name: '직접 입력', host: 'smtp.example.com', port: '587', security: 'starttls', notes: [] }
];

export type MailForm = { preset: string; host: string; port: string; security: MailSecurity; username: string; password: string; auth: boolean; timeouts: boolean; testConnection: boolean };

export function defaultMail(): MailForm {
	return { preset: 'gmail', host: 'smtp.gmail.com', port: '587', security: 'starttls', username: 'me@gmail.com', password: '${MAIL_PASSWORD}', auth: true, timeouts: true, testConnection: false };
}

export function buildMail(f: MailForm): Built {
	const e: Entry[] = [];
	const notes: string[] = [];
	const warnings: Finding[] = [];
	const add = (k: string, v: string) => v.trim() && e.push({ key: `spring.mail.${k}`, value: v.trim() });
	add('host', f.host);
	add('port', f.port);
	add('username', f.username);
	add('password', f.password);
	add('default-encoding', 'UTF-8');
	// spring.mail.ssl.* 는 Boot 3.4 부터라 모든 버전에서 되는 JavaMail 속성으로 적는다
	if (f.auth) add('properties.mail.smtp.auth', 'true');
	if (f.security === 'starttls') {
		add('properties.mail.smtp.starttls.enable', 'true');
		add('properties.mail.smtp.starttls.required', 'true');
	} else if (f.security === 'ssl') add('properties.mail.smtp.ssl.enable', 'true');
	if (f.timeouts) {
		add('properties.mail.smtp.connectiontimeout', '5000');
		add('properties.mail.smtp.timeout', '5000');
		add('properties.mail.smtp.writetimeout', '5000');
	} else warnings.push({ level: 'warning', text: 'JavaMail 의 타임아웃 기본값은 무한입니다: SMTP 서버가 응답하지 않으면 메일을 보내는 스레드가 영원히 멈춥니다.' });
	if (f.testConnection) {
		add('test-connection', 'true');
		notes.push('test-connection=true 면 앱 시작 때 SMTP 에 접속해 보고 실패하면 시작하지 않습니다.');
	}
	const port = f.port.trim();
	if (port === '465' && f.security === 'starttls') warnings.push({ level: 'error', text: '465 는 처음부터 SSL 인 포트입니다: STARTTLS 가 아니라 SSL 을 고르세요 ("Could not convert socket to TLS"·응답 없음).' });
	if (port === '587' && f.security === 'ssl') warnings.push({ level: 'error', text: '587 은 평문으로 붙은 뒤 STARTTLS 로 올리는 포트입니다: SSL 이 아니라 STARTTLS 를 고르세요 ("Unrecognized SSL message").' });
	if (port === '25') warnings.push({ level: 'warning', text: 'AWS·GCP·Azure 는 밖으로 나가는 25번 포트를 막아 둡니다: 587(STARTTLS)이나 465(SSL)를 쓰세요.' });
	if (f.security === 'none' && f.auth) warnings.push({ level: 'warning', text: '암호화 없이 인증하면 비밀번호가 평문으로 갑니다. 대부분의 서버는 거부합니다.' });
	const preset = MAIL_PRESETS.find((x) => x.id === f.preset);
	if (preset && preset.id !== 'custom' && preset.host !== f.host.trim()) notes.push(`${preset.name} 프리셋과 호스트가 다릅니다.`);
	notes.push(...(preset?.notes ?? []));
	return { entries: e, notes, warnings, deps: depsOf([{ group: SB, artifact: 'spring-boot-starter-mail' }], ['버전은 Spring Boot 가 관리합니다.']) };
}

// ── HTTPS (server.ssl) ──────────────────────────────

export type SslMode = 'pem' | 'keystore' | 'bundle' | 'proxy';
export const SSL_MODES: [SslMode, string][] = [
	['pem', 'PEM 인증서·키 (Let’s Encrypt 등)'],
	['keystore', '키스토어 (PKCS12·JKS)'],
	['bundle', 'SSL bundle (Boot 3.1+)'],
	['proxy', '앞단 프록시가 TLS 종료 (nginx·ALB)']
];
export type SslForm = {
	mode: SslMode;
	port: string;
	cert: string;
	key: string;
	keyStore: string;
	keyStorePassword: string;
	keyStoreType: 'PKCS12' | 'JKS';
	keyAlias: string;
	http2: boolean;
	protocols: '' | 'TLSv1.3' | 'TLSv1.3,TLSv1.2';
	mtls: boolean;
	trustCert: string;
	trustStore: string;
	trustStorePassword: string;
	bundle: string;
};

export function defaultSsl(): SslForm {
	return {
		mode: 'pem',
		port: '8443',
		cert: 'file:/etc/letsencrypt/live/example.com/fullchain.pem',
		key: 'file:/etc/letsencrypt/live/example.com/privkey.pem',
		keyStore: 'classpath:keystore.p12',
		keyStorePassword: '${KEYSTORE_PASSWORD}',
		keyStoreType: 'PKCS12',
		keyAlias: '',
		http2: true,
		protocols: '',
		mtls: false,
		trustCert: 'file:/etc/ssl/client-ca.pem',
		trustStore: 'classpath:truststore.p12',
		trustStorePassword: '${TRUSTSTORE_PASSWORD}',
		bundle: 'web'
	};
}

export function buildSsl(f: SslForm, boot: BootGen): Built {
	const e: Entry[] = [];
	const notes: string[] = [];
	const warnings: Finding[] = [];
	const add = (k: string, v: string) => v.trim() && e.push({ key: k, value: v.trim() });
	if (f.mode === 'proxy') {
		// Boot 4.2 에서 server.request.header.forwarded.strategy 로 이름이 바뀌었다 (옛 키는 경고만 내고 동작)
		add('server.forward-headers-strategy', 'native');
		if (boot === '4') notes.push('Boot 4.2 부터 이 키의 새 이름은 server.request.header.forwarded.strategy 입니다. 4.0·4.1 에서도 되도록 옛 이름으로 적었고, 4.2 에서는 경고만 납니다.');
		notes.push('TLS 는 nginx·ALB 에서 끝내고 앱은 HTTP 로 받습니다. 이 설정이 있어야 X-Forwarded-Proto·Host 를 믿어 리다이렉트·절대 URL·OAuth redirect_uri 가 https 로 나옵니다.');
		notes.push('Tomcat 은 사설 IP 대역(10.x·172.16-31.x·192.168.x 등)에서 온 X-Forwarded-* 만 믿습니다. 프록시가 다른 주소면 server.tomcat.remoteip.internal-proxies 를 맞추세요.');
		return { entries: e, notes, warnings, deps: depsOf([]) };
	}
	const mode = f.mode === 'bundle' && boot === '2.7' ? 'pem' : f.mode;
	if (f.mode === 'bundle' && boot === '2.7') warnings.push({ level: 'warning', text: 'SSL bundle 은 Boot 3.1 부터입니다: Boot 2.7 은 PEM 방식으로 만들었습니다.' });
	add('server.port', f.port);
	if (mode === 'pem') {
		add('server.ssl.certificate', f.cert);
		add('server.ssl.certificate-private-key', f.key);
		if (f.mtls) add('server.ssl.trust-certificate', f.trustCert);
		if (/privkey|\.key$/.test(f.cert)) warnings.push({ level: 'error', text: 'certificate 에 개인키 파일을 넣은 것 같습니다: certificate 는 fullchain.pem, certificate-private-key 는 privkey.pem.' });
		if (/\/cert\.pem$/.test(f.cert)) warnings.push({ level: 'warning', text: "cert.pem 은 서버 인증서 하나뿐입니다. 중간 인증서까지 든 fullchain.pem 을 쓰지 않으면 일부 클라이언트(Java·안드로이드·curl)가 'unable to get local issuer certificate' 로 실패합니다." });
		notes.push('인증서를 갱신하면 앱을 다시 시작해야 새 인증서를 씁니다 (Boot 3.2 이상은 SSL bundle 의 reload-on-update 로 재시작 없이).');
	} else if (mode === 'keystore') {
		add('server.ssl.key-store', f.keyStore);
		add('server.ssl.key-store-password', f.keyStorePassword);
		add('server.ssl.key-store-type', f.keyStoreType);
		add('server.ssl.key-alias', f.keyAlias);
		if (f.mtls) {
			add('server.ssl.trust-store', f.trustStore);
			add('server.ssl.trust-store-password', f.trustStorePassword);
			add('server.ssl.trust-store-type', f.keyStoreType);
		}
		if (f.keyStoreType === 'JKS') notes.push('JKS 는 Java 전용 옛 형식입니다. Java 9 부터 기본인 PKCS12(.p12)를 권합니다 (keytool -importkeystore 로 바꾸기).');
		if (/^classpath:/.test(f.keyStore)) notes.push('classpath: 키스토어는 jar 안에 들어가 인증서를 갱신하려면 다시 빌드해야 합니다. 운영은 file:/… 로 밖에 두세요.');
		if (!f.keyAlias.trim()) notes.push('키스토어에 키가 여럿이면 key-alias 를 적어야 원하는 인증서를 씁니다.');
	} else {
		const b = f.bundle.trim() || 'web';
		add(`spring.ssl.bundle.pem.${b}.keystore.certificate`, f.cert);
		add(`spring.ssl.bundle.pem.${b}.keystore.private-key`, f.key);
		if (f.mtls) add(`spring.ssl.bundle.pem.${b}.truststore.certificate`, f.trustCert);
		add('server.ssl.bundle', b);
		notes.push(`같은 bundle(${b})을 RestClient·WebClient·Redis·Kafka 의 ssl.bundle 에도 이름으로 쓸 수 있습니다.`);
		notes.push(`Boot 3.2 이상은 spring.ssl.bundle.pem.${b}.reload-on-update=true 로 인증서 파일이 바뀌면 재시작 없이 다시 읽습니다.`);
	}
	if (f.mtls) {
		add('server.ssl.client-auth', 'need');
		notes.push('client-auth=need 는 클라이언트 인증서가 없으면 TLS 핸드셰이크에서 끊습니다. want 는 있으면 확인하고 없어도 받습니다.');
	}
	if (f.http2) add('server.http2.enabled', 'true');
	add('server.ssl.enabled-protocols', f.protocols);
	if (f.protocols === 'TLSv1.3') notes.push('TLS 1.3 만 받으면 Java 8 초기 버전·옛 클라이언트가 붙지 못합니다.');
	if (f.port.trim() === '443') notes.push('1024 아래 포트는 root 나 CAP_NET_BIND_SERVICE 권한이 필요합니다. 보통은 8443 으로 띄우고 앞에서 443 을 넘겨 줍니다.');
	notes.push('HTTP(8080) 요청을 HTTPS 로 넘기려면 커넥터를 하나 더 여는 코드가 필요합니다. 앞단 프록시가 있으면 거기서 넘기는 편이 쉽습니다.');
	return { entries: e, notes, warnings, deps: depsOf([]) };
}
