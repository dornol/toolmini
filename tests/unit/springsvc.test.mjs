import { it } from 'vitest';
// springsvc: Spring 설정 도우미의 Redis · Kafka · Mail · HTTPS 탭 (src/lib/springsvc.ts)
// 만든 키는 boot-meta.ts(실제 Spring Boot jar 메타데이터)로 세대마다 검사한다.
import assert from 'node:assert/strict';
import * as V from '../../src/lib/springsvc.ts';
import { render } from '../../src/lib/springconf.ts';
import { entryProblems } from './bootkeys.mjs';

const GENS = ['2.7', '3', '4'];
const kv = (b) => b.entries.map((e) => `${e.key}=${e.value}`);

function redisVariants() {
	const base = V.defaultRedis();
	const full = { ...base, username: 'app', database: '2', ssl: true, connectTimeout: '1s', clientName: 'my-app', maxRedirects: '3', sentinelPassword: 'x', pool: { on: true, maxActive: '16', maxIdle: '8', minIdle: '2', maxWait: '500ms' } };
	return ['standalone', 'sentinel', 'cluster', 'url'].map((mode) => ({ ...full, mode }));
}
function kafkaVariants() {
	const f = { ...V.defaultKafka(), clientId: 'my-app', compression: 'zstd', maxPoll: '100', ackMode: 'manual', concurrency: '3' };
	return V.KAFKA_SECURITY.flatMap(([security]) => ['json', 'string', 'bytes'].flatMap((valueFormat) => [true, false].map((errorHandling) => ({ ...f, security, valueFormat, errorHandling }))));
}
function sslVariants() {
	return V.SSL_MODES.flatMap(([mode]) => [true, false].map((mtls) => ({ ...V.defaultSsl(), mode, mtls, keyAlias: 'tomcat', protocols: 'TLSv1.3,TLSv1.2' })));
}

it('모든 탭·변형·Boot 세대에서 만든 키가 그 버전 메타데이터에 있고 deprecated 가 아니다', () => {
	const bad = [];
	for (const boot of GENS) {
		for (const f of redisVariants()) bad.push(...entryProblems(`redis-${f.mode}`, boot, V.buildRedis(f, boot).entries));
		for (const f of kafkaVariants()) bad.push(...entryProblems(`kafka-${f.security}`, boot, V.buildKafka(f, boot).entries));
		for (const p of V.MAIL_PRESETS) for (const timeouts of [true, false]) bad.push(...entryProblems(`mail-${p.id}`, boot, V.buildMail({ ...V.defaultMail(), preset: p.id, host: p.host, port: p.port, security: p.security, timeouts, testConnection: true }).entries));
		for (const f of sslVariants()) bad.push(...entryProblems(`ssl-${f.mode}`, boot, V.buildSsl(f, boot).entries));
	}
	assert.deepEqual([...new Set(bad)], []);
});

it('Redis: Boot 3 부터 spring.data.redis, ssl 키·클러스터 갱신·풀 의존성', () => {
	const f = { ...V.defaultRedis(), ssl: true };
	assert.ok(kv(V.buildRedis(f, '2.7')).includes('spring.redis.ssl=true'));
	assert.ok(kv(V.buildRedis(f, '3')).includes('spring.data.redis.ssl.enabled=true'));
	assert.ok(kv(V.buildRedis(f, '3')).includes('spring.data.redis.host=localhost'));
	assert.ok(!kv(V.buildRedis(f, '3')).some((x) => x.startsWith('spring.data.redis.database'))); // 0 은 기본값
	const c = { ...V.defaultRedis(), mode: 'cluster', database: '3' };
	assert.ok(kv(V.buildRedis(c, '3')).includes('spring.data.redis.lettuce.cluster.refresh.adaptive=true'));
	assert.ok(!kv(V.buildRedis(c, '4')).some((x) => x.includes('adaptive')));
	assert.ok(!kv(V.buildRedis(c, '3')).some((x) => x.includes('.database='))); // 클러스터는 DB 0 만
	const pool = V.buildRedis({ ...V.defaultRedis(), pool: { on: true, maxActive: '16', maxIdle: '', minIdle: '', maxWait: '' } }, '3');
	assert.match(pool.deps.gradle, /commons-pool2/);
	assert.ok(V.buildRedis({ ...V.defaultRedis(), host: 'x.cache.windows.net'.replace('x.', 'my.redis.'), port: '6379' }, '3').warnings.some((w) => /6380/.test(w.text)));
});

it('Redis URL 읽기', () => {
	assert.deepEqual(V.parseRedisUrl('rediss://app:p%40ss@cache.example.com:6380/2').form, { mode: 'standalone', host: 'cache.example.com', port: '6380', ssl: true, database: '2', url: 'rediss://app:p%40ss@cache.example.com:6380/2', username: 'app', password: 'p@ss' });
	const pwOnly = V.parseRedisUrl('redis://secret@localhost');
	assert.equal(pwOnly.form.password, 'secret');
	assert.ok(pwOnly.findings.some((f) => /redis:\/\/:비밀번호@host/.test(f.text)));
	assert.ok(V.parseRedisUrl('redis://:pw@my.cache.amazonaws.com:6379').findings.some((f) => /rediss/.test(f.text)));
	assert.equal(V.parseRedisUrl('http://x'), undefined);
});

it('Kafka: 보안 방식·직렬화·ErrorHandlingDeserializer', () => {
	const conf = V.buildKafka({ ...V.defaultKafka(), security: 'sasl-plain', saslUser: 'KEY', saslPassword: '${SECRET}' }, '3');
	const k = kv(conf);
	assert.ok(k.includes('spring.kafka.security.protocol=SASL_SSL'));
	assert.ok(k.includes('spring.kafka.properties.sasl.jaas.config=org.apache.kafka.common.security.plain.PlainLoginModule required username="KEY" password="${SECRET}";'));
	assert.ok(k.includes('spring.kafka.consumer.value-deserializer=org.springframework.kafka.support.serializer.ErrorHandlingDeserializer'));
	assert.ok(k.includes('spring.kafka.consumer.properties.spring.deserializer.value.delegate.class=org.springframework.kafka.support.serializer.JsonDeserializer'));
	assert.ok(k.includes('spring.kafka.consumer.properties.spring.json.trusted.packages=com.example.event'));
	// Boot 4 는 Jackson 3 용 JacksonJson*
	assert.ok(kv(V.buildKafka(V.defaultKafka(), '4')).includes('spring.kafka.producer.value-serializer=org.springframework.kafka.support.serializer.JacksonJsonSerializer'));
	const iam = V.buildKafka({ ...V.defaultKafka(), security: 'msk-iam', servers: 'b-1.msk.kafka.ap-northeast-2.amazonaws.com:9092' }, '3');
	assert.match(iam.deps.gradle, /runtimeOnly\("software\.amazon\.msk:aws-msk-iam-auth:[\d.]+"\)/);
	assert.ok(iam.warnings.some((w) => /9098/.test(w.text)));
	assert.ok(V.buildKafka({ ...V.defaultKafka(), trusted: '*' }, '3').warnings.some((w) => /'\*'/.test(w.text)));
	// sasl 맵 키는 환경변수 출력에서 빠진다
	const env = render(conf.entries, 'env');
	// 소문자·점만 있는 맵 키(sasl.jaas.config)는 환경변수로도 그대로 묶인다
	assert.deepEqual(env.skipped, []);
	assert.match(env.text, /^SPRING_KAFKA_PROPERTIES_SASL_JAAS_CONFIG="org\.apache\.kafka\.common\.security\.plain\.PlainLoginModule required username=\\"KEY\\"/m);
	assert.match(env.text, /^SPRING_KAFKA_SECURITY_PROTOCOL=SASL_SSL$/m);
	const onlyProducer = kv(V.buildKafka({ ...V.defaultKafka(), consumer: false }, '3'));
	assert.ok(!onlyProducer.some((x) => x.includes('consumer')));
});

it('Mail: 포트와 보안 방식, 타임아웃', () => {
	const g = V.buildMail(V.defaultMail());
	const k = kv(g);
	assert.ok(k.includes('spring.mail.properties.mail.smtp.starttls.enable=true'));
	assert.ok(k.includes('spring.mail.properties.mail.smtp.timeout=5000'));
	assert.ok(g.notes.some((n) => /앱 비밀번호/.test(n)));
	const naver = V.MAIL_PRESETS.find((p) => p.id === 'naver');
	assert.ok(kv(V.buildMail({ ...V.defaultMail(), preset: 'naver', host: naver.host, port: naver.port, security: naver.security })).includes('spring.mail.properties.mail.smtp.ssl.enable=true'));
	assert.ok(V.buildMail({ ...V.defaultMail(), port: '465', security: 'starttls' }).warnings.some((w) => w.level === 'error'));
	assert.ok(V.buildMail({ ...V.defaultMail(), port: '587', security: 'ssl' }).warnings.some((w) => /Unrecognized SSL message/.test(w.text)));
	assert.ok(V.buildMail({ ...V.defaultMail(), timeouts: false }).warnings.some((w) => /무한/.test(w.text)));
	assert.match(g.deps.gradle, /spring-boot-starter-mail/);
});

it('HTTPS: PEM·키스토어·bundle·프록시', () => {
	const pem = kv(V.buildSsl({ ...V.defaultSsl(), mtls: true }, '3'));
	assert.ok(pem.includes('server.ssl.certificate=file:/etc/letsencrypt/live/example.com/fullchain.pem'));
	assert.ok(pem.includes('server.ssl.client-auth=need'));
	assert.ok(pem.includes('server.ssl.trust-certificate=file:/etc/ssl/client-ca.pem'));
	const bundle = kv(V.buildSsl({ ...V.defaultSsl(), mode: 'bundle' }, '3'));
	assert.ok(bundle.includes('spring.ssl.bundle.pem.web.keystore.private-key=file:/etc/letsencrypt/live/example.com/privkey.pem'));
	assert.ok(bundle.includes('server.ssl.bundle=web'));
	const old = V.buildSsl({ ...V.defaultSsl(), mode: 'bundle' }, '2.7');
	assert.ok(!kv(old).some((x) => x.startsWith('spring.ssl.bundle')));
	assert.ok(old.warnings.some((w) => /3\.1/.test(w.text)));
	assert.deepEqual(kv(V.buildSsl({ ...V.defaultSsl(), mode: 'proxy' }, '3')), ['server.forward-headers-strategy=native']);
	assert.ok(V.buildSsl({ ...V.defaultSsl(), cert: 'file:/etc/x/privkey.pem' }, '3').warnings.some((w) => w.level === 'error'));
	assert.ok(V.buildSsl({ ...V.defaultSsl(), cert: 'file:/etc/x/cert.pem' }, '3').warnings.some((w) => /fullchain/.test(w.text)));
	const ks = kv(V.buildSsl({ ...V.defaultSsl(), mode: 'keystore', keyAlias: 'tomcat' }, '4'));
	assert.ok(ks.includes('server.ssl.key-store-type=PKCS12'));
	assert.ok(ks.includes('server.ssl.key-alias=tomcat'));
});
