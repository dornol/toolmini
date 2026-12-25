import { it } from 'vitest';
// detect.ts 단위 테스트. 다른 도구들의 고정 자료(tests/fixtures, 실제 프로그램 출력)를 정답표로 쓴다:
// 그 자료를 붙여 넣으면 그 도구가 첫째(일부는 둘째 안)로 나와야 한다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { detect } from '../../src/lib/detect.ts';
import * as J from '../../src/lib/jvmflags.ts';
const F = new URL('../fixtures/', import.meta.url).pathname;
const files = (dir, re = /./) => fs.readdirSync(F + dir).filter((f) => re.test(f) && fs.statSync(F + dir + '/' + f).isFile()).map((f) => path.join(dir, f));
const read = (f) => fs.readFileSync(F + f, 'utf8');
const slugs = (text) => detect(text).map((c) => c.slug);
const t = (name, fn) => it(name, fn);

function expectTop(list, slug, within = 1) {
	assert.ok(list.length, 'no files');
	const bad = [];
	for (const f of list) {
		const s = slugs(read(f));
		if (!s.slice(0, within).includes(slug)) bad.push(`${f} → ${s.join(',') || '(없음)'}`);
	}
	assert.deepEqual(bad, [], `${slug} 가 ${within}위 안에 없음`);
}

t('로그·출력 고정 자료가 제 도구로 감', () => {
	expectTop(files('gc', /\.log$/), 'gclog');
	expectTop(files('ssh', /\.txt$/), 'ssh');
	expectTop(files('curlv', /\.txt$/), 'curl', 2);
	expectTop(files('tls', /-sc-/), 'tls');
	expectTop(files('tls', /-curl-/), 'tls', 2);
	expectTop(files('spring', /\.txt$/).filter((f) => !/classversion/.test(f)), 'spring-startup');
	expectTop(['spring/boot3-startup.json'], 'spring-startup');
	expectTop(files('deps', /\.txt$/), 'deps');
	expectTop(files('accesslog', /\.log$/), 'accesslog');
	expectTop(files('openapi'), 'requests');
	expectTop(files('requests', /\.(har|json)$/), 'requests');
	expectTop(['sql/p6spy-line-comments.log'], 'sql');
	expectTop([...files('explain/pg'), ...files('explain/my'), ...files('explain/ma')], 'explain');
	expectTop(files('keystore', /\.(crt|csr)$|cert\.pem$/), 'x509');
	expectTop(files('k8s', /\.txt$/), 'k8s');
	expectTop(files('build', /\.txt$/), 'build');
	expectTop(files('histo', /\.txt$/), 'heap-histo');
	expectTop([...files('sshkey/keys', /^(?!fingerprints|rsa-pkcs8$)/), 'sshkey/authorized_keys', 'sshkey/known_hosts', 'sshkey/known_hosts-hashed', 'sshkey/config/config'], 'ssh');
	expectTop(['sshkey/keys/rsa-pkcs8'], 'ssh', 3);
	assert.equal(detect(read('sshkey/config/config'))[0].target, 'config');
	// 서버 sshd_config: 본문만, head 로 조각까지, sshd -T 출력, 깨진 설정
	for (const f of ['sshd/cloudinit/paste.txt', 'sshd/match/paste.txt', 'sshd/weak/paste.txt', 'sshd/broken/paste.txt', 'sshd/alpine/paste.txt', 'sshd/match/etc/ssh/sshd_config', 'sshd/weak/T-trixie-root@203.0.113.7.txt'])
		assert.deepEqual([detect(read(f))[0].slug, detect(read(f))[0].target], ['ssh', 'sshd'], f);
	// 터널 명령은 터널 탭, ssh -vvv 로그는 그대로 로그 탭
	for (const c of ['ssh -fN -L 15432:db.internal:5432 ops@bastion.example.com', '$ ssh -N -R 8080:localhost:3000 deploy@dev.example.com', 'autossh -M 0 -f -N -D 1080 ops@bastion', 'ssh -o LocalForward="8080 localhost:80" web'])
		assert.deepEqual([detect(c)[0].slug, detect(c)[0].target], ['ssh', 'tunnel'], c);
	// sshd 서버 로그 (rsyslog ISO·전통 형식·busybox): 서버 로그 탭
	for (const f of files('sshd/log', /\.txt$/).filter((f) => !/versions/.test(f))) assert.deepEqual([detect(read(f))[0].slug, detect(read(f))[0].target], ['ssh', 'slog'], f);
	for (const f of [...files('ssh', /\.txt$/), ...files('ssh/tunnel', /\.txt$/)]) assert.deepEqual([detect(read(f))[0].slug, detect(read(f))[0].target], ['ssh', undefined], f);
	expectTop(['csv/orders-utf8.csv', 'csv/damaged.csv'], 'csv');
	const mm = detect('sequenceDiagram\n  A->>B: hi\n');
	assert.deepEqual([mm[0].slug, mm[0].target], ['md-to-pdf', 'mermaid']);
	assert.equal(detect('graph TD\n  A-->B\n')[0].target, 'mermaid');
	// 민감정보는 다른 도구 뒤에 덧붙고, 가릴 것만 있으면 1위
	const secret = detect('spring.datasource.password=Db-Pa55\nmail kim@corp-mail.co.kr');
	assert.equal(secret[0].slug, 'mask');
	assert.ok(detect(read('keystore/ca.key')).slice(1).some((c) => c.slug === 'mask'));
	assert.equal(detect('이름\t나이\t도시\n김\t30\t서울\n이\t25\t부산\n')[0].slug, 'csv');
	const k8sTop = detect(read('topology/k8s/shop.yaml'))[0];
	assert.deepEqual([k8sTop.slug, k8sTop.target], ['docker', 'topology']);
	// compose 는 같은 도구의 구조 그림 탭(1)과 compose → run 탭(2)
	assert.deepEqual(detect(read('topology/compose/ok.yml')).slice(0, 2).map((c) => `${c.slug}#${c.target}`), ['docker#topology', 'docker#compose']);
	assert.equal(detect(read('sshkey/keys/ed25519'))[0].target, 'key');
});

t('Java 버전 오류는 스택트레이스와 JAR 검사', () => {
	const s = slugs(read('spring/boot3-classversion.txt'));
	assert.equal(s[0], 'stacktrace');
	assert.ok(s.includes('jar'));
});

t('curl -v 출력의 탭과 TLS 오류', () => {
	const c = detect(read('curlv/alpine-404.txt'))[0];
	assert.deepEqual([c.slug, c.target], ['curl', 'verbose']);
	assert.equal(slugs(read('tls/alpine-curl-expired.txt'))[0], 'tls');
	assert.equal(detect("curl -X POST https://api.example.com/v1 -H 'Content-Type: application/json' -d '{}'")[0].target, 'convert');
});

t('한 줄 값', () => {
	const top = (x) => detect(x)[0];
	assert.equal(top('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl').slug, 'jwt');
	assert.equal(top('db.password=ENC(G6N718UuyPE5bHyWKyuLQSm02auQPUtm)').slug, 'jasypt');
	assert.deepEqual([top('$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy').slug, top('{bcrypt}$2a$10$x').target], ['password-hash', 'verify']);
	assert.equal(top('3fa85f64-5717-4562-b3fc-2c963f66afa6').slug, 'uuid');
	assert.equal(top('01ARZ3NDEKTSV4RRFFQ69G5FAV').slug, 'uuid');
	assert.equal(top('1765529400').slug, 'timestamp');
	assert.equal(top('1765529400123').slug, 'timestamp');
	assert.equal(top('2026-12-12T09:30:00+09:00').slug, 'timestamp');
	assert.equal(top('0 0 9 * * MON-FRI').slug, 'cron');
	assert.equal(top('*/5 * * * *').slug, 'cron');
	assert.equal(top('10.0.0.0/8').slug, 'ip');
	assert.equal(top('192.0.2.10').slug, 'ip');
	assert.equal(top('api.example.com').slug, 'dns');
	assert.equal(top('https://example.com/search?q=%ED%95%9C%EA%B8%80&page=2').slug, 'url');
	assert.equal(top('%ED%95%9C%EA%B8%80%20%ED%85%8C%EC%8A%A4%ED%8A%B8').target, 'codec');
	assert.equal(top('#6d28d9').slug, 'color');
	assert.equal(top('rgb(109, 40, 217)').slug, 'color');
	assert.equal(top('SGVsbG8sIHdvcmxkISDslYjrhZXtlZjshLjsmpQ=').slug, 'base64');
	assert.equal(top('08 96 01 12 07 74 65 73 74 69 6e 67').slug, 'protobuf');
	assert.equal(top('5d41402abc4b2a76b9719d911017c592').slug, 'hash');
	assert.equal(top('ì•ˆë…•í•˜ì„¸ìš”').slug, 'mojibake');
	assert.equal(top('주문 내역').slug, 'text');
	assert.deepEqual(detect('   \n '), []);
	const hg = detect('host: db.ex\u0430mple.com')[0];
	assert.deepEqual([hg.slug, hg.target], ['text', 'unicode']);
});

t('설정·문서', () => {
	const top = (x) => detect(x)[0];
	assert.deepEqual([top('FROM eclipse-temurin:21-jre\nWORKDIR /app\nCOPY app.jar .\nENTRYPOINT ["java","-jar","app.jar"]').slug, top('FROM a\nRUN x').target], ['docker', 'dockerfile']);
	assert.equal(top('docker run -d --name db -p 5432:5432 postgres:16').target, 'run');
	assert.equal(top('services:\n  db:\n    image: postgres:16\n    ports:\n      - "5432:5432"\n').target, 'compose');
	assert.equal(top('spring.datasource.url=jdbc:postgresql://localhost/db\nspring.datasource.username=app\nserver.port=8080').slug, 'yaml');
	assert.equal(top('spring:\n  datasource:\n    url: jdbc:h2:mem:db\nserver:\n  port: 8080\n').slug, 'yaml');
	assert.equal(top('SELECT id, name FROM users WHERE id = 1').slug, 'sql');
	assert.equal(top('==>  Preparing: SELECT * FROM t WHERE id = ?\n==> Parameters: 1(Long)').slug, 'sql');
	const j = detect('{"user":{"id":1,"name":"kim"},"tags":["a","b"]}').slice(0, 2);
	assert.deepEqual(j.map((c) => `${c.slug}#${c.target ?? ''}`), ['json#', 'json#jq']);
	assert.equal(top('{"a": 1,, }').slug, 'json');
	assert.equal(top('# 제목\n\n본문\n\n## 소제목\n\n- 하나\n- 둘').slug, 'md-to-pdf');
	assert.equal(top('Exception in thread "main" java.lang.IllegalStateException: boom\n\tat demo.Main.run(Main.java:10)\n\tat demo.Main.main(Main.java:5)').slug, 'stacktrace');
	const dump = detect('Full thread dump OpenJDK 64-Bit Server VM (21.0.5+11-LTS mixed mode):\n\n"main" #1 [1234] prio=5 os_prio=0 cpu=50ms elapsed=10s tid=0x1 nid=1234 waiting on condition\n   java.lang.Thread.State: TIMED_WAITING (sleeping)\n')[0];
	assert.deepEqual([dump.slug, dump.target], ['stacktrace', 'dump']);
	// jcmd Thread.dump_to_file (JDK 21+) 텍스트·JSON
	const vt = detect('378\n2026-12-20T03:39:48.911955545Z\n25.0.5.1+2-LTS\n\n#3 "main" TIMED_WAITING 2026-12-20T03:39:48.921144837Z\n    at java.base/java.lang.Thread.sleep(Thread.java:540)\n')[0];
	assert.deepEqual([vt.slug, vt.target], ['stacktrace', 'dump']);
	const vj = detect('{\n  "threadDump": {\n    "processId": "378",\n    "threadContainers": [\n      { "container": "<root>", "threads": [ { "tid": "3", "name": "main", "stack": [] } ] }\n    ]\n  }\n}\n')[0];
	assert.deepEqual([vj.slug, vj.target], ['stacktrace', 'dump']);
	assert.equal(top('-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----').slug, 'keystore');
});

t('아주 긴 글도 앞부분만 본다', () => {
	const big = read('accesslog/nginx-combined.log').repeat(40);
	const t0 = Date.now();
	assert.equal(slugs(big)[0], 'accesslog');
	assert.ok(Date.now() - t0 < 500);
});

t('새 도구: 앱 로그·빌드 파일·DDL·OpenAPI 비교·OAuth·서버', () => {
	const top = (x) => detect(x)[0] ?? {};
	expectTop(files('applog', /\.txt$/), 'applog');
	expectTop(['buildconv/java-boot/pom.xml', 'buildconv/kotlin-boot/build.gradle.kts'], 'buildconv');
	expectTop(files('ddl', /\.sql$/), 'codegen');
	expect2(files('ddl', /\.sql$/), 'codegen', 'ddl');
	expectTop(files('openapi/diff', /\.yaml$/), 'requests');
	expectTop([...files('openapi'), ...files('openapi/diff', /\.yaml$/)], 'openapi-diff', 2);
	expectTop(['codegen/order.json'], 'codegen', 3);
	// Keycloak 26 에서 실제로 받은 값 (tests/fixtures/oauth/make.sh)
	const K = 'oauth/keycloak/';
	expectTop([K + 'discovery.json'], 'oauth');
	const flow = JSON.parse(read(K + 'flow.json'));
	for (const u of [flow.authorizeUrl, flow.callbackUrl, flow.loginRequiredUrl]) assert.equal(top(u).slug, 'oauth', u);
	const idt = detect(JSON.parse(read(K + 'token-response.json')).id_token);
	assert.deepEqual(idt.slice(0, 2).map((c) => c.slug), ['jwt', 'oauth']);
	// 평범한 URL·access token 이 아닌 JWT 는 OAuth 로 보내지 않음
	assert.ok(!slugs('https://example.com/search?q=code&state=1').includes('oauth'));
	assert.ok(!slugs('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln').includes('oauth'));
	// 서버 도구
	assert.equal(top('-rw-r--r--  1 app app  1024 Mar 10 09:15 application.yml\ndrwxr-xr-x  3 app app  4096 Mar 10 09:15 logs').slug, 'server-tools');
	assert.equal(top('drwxrwsr-x').slug, 'server-tools');
	assert.equal(top('chmod -R g+w /srv/shared').slug, 'server-tools');
	const gi = detect(read('server/gitignore-cases/.gitignore'))[0];
	assert.deepEqual([gi.slug, gi.target], ['server-tools', 'gitignore']);
	assert.ok(!slugs('alpha\nbeta\ngamma\ndelta').includes('server-tools'));
});

function expect2(list, slug, target) {
	for (const f of list) {
		const c = detect(read(f)).find((x) => x.slug === slug);
		assert.equal(c?.target, target, f);
	}
}

t('새 도구: 메트릭·락·nginx 읽기·CORS·Boot 업그레이드·날짜 패턴·ERD', () => {
	const top = (x) => detect(x)[0] ?? {};
	// 실제 앱·DB·nginx·브라우저에서 받은 자료
	expectTop(files('metrics', /\.(prom|txt|json)$/), 'metrics');
	expectTop(files('locks', /\.(txt|log)$/), 'locks');
	expectTop(['nginx/site.conf', 'nginx/site2.conf'], 'nginx');
	expect2(['nginx/site.conf'], 'nginx', 'read');
	const chrome = JSON.parse(read('cors/chrome.json')).cases.filter((c) => c.chrome.console.length);
	for (const c of chrome) assert.deepEqual([top(c.chrome.console[0]).slug, top(c.chrome.console[0]).target], ['http', 'cors'], c.name);
	assert.ok(detect(read('cors/curl-preflight-denied.txt')).some((c) => c.slug === 'http' && c.target === 'cors'));
	assert.equal(top("Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at https://api.example.test/x. (Reason: CORS header 'Access-Control-Allow-Origin' missing). Status code: 403.").slug, 'http');
	expectTop(['boot/legacy.yml', 'boot/LegacyConfig.java', 'boot/spring.factories'], 'boot-upgrade');
	expectTop(['boot/pom.xml'], 'boot-upgrade', 2);
	// 날짜 패턴 한 줄
	for (const p of ['yyyy-MM-dd HH:mm:ss', "yyyy-MM-dd'T'HH:mm:ss.SSSXXX", '%Y-%m-%d %H:%i:%s', 'YYYY-MM-DD HH24:MI:SS', 'YYYY-MM-DD', '%Y%m%d']) assert.equal(top(p).slug, 'date-format', p);
	for (const p of ['2024-12-29', 'hello world', 'MM', 'yyyy']) assert.notEqual(top(p).slug, 'date-format', p);
	// 외래 키가 있는 DDL 은 ERD 탭도
	const ddl = 'CREATE TABLE team (id BIGINT PRIMARY KEY);\nCREATE TABLE users (id BIGINT PRIMARY KEY, team_id BIGINT REFERENCES team(id));';
	assert.ok(detect(ddl).some((c) => c.slug === 'codegen' && c.target === 'erd'));
	assert.equal(detect(ddl)[0].target, 'ddl');
});

t('암호문·바이트·패치·정규식', () => {
	const top = (x) => detect(x)[0] ?? {};
	const pair = (x) => [top(x).slug, top(x).target];
	// openssl enc -aes-256-cbc -pbkdf2 -a (64자마다 줄바꿈해도)
	const ossl = 'U2FsdGVkX1+3q1yXw0f5kE2m8Zb7oQ9uYp4rT6sV1aBcDeFgHiJkLmNoPqRsTuVw\nXyZ0123456789abcdefg==';
	assert.deepEqual(pair(ossl), ['aes', 'openssl']);
	assert.deepEqual(pair(ossl.replace('\n', '')), ['aes', 'openssl']);
	assert.notEqual(top('SGVsbG8sIHdvcmxkISDslYjrhZXtlZjshLjsmpQ=').slug, 'aes');
	// 바이트
	assert.deepEqual(pair('new byte[] {-20, -107, -120, -21, -123, -107}'), ['bytes', 'bytes']);
	assert.deepEqual(pair('private static final byte[] MAGIC = {0x50, 0x4b, 3, 4};'), ['bytes', 'bytes']);
	assert.deepEqual(pair('\\xec\\x95\\x88\\xeb\\x85\\x95'), ['bytes', 'bytes']);
	assert.deepEqual(pair('[-20, -107, -120, 72, 105]'), ['bytes', 'bytes']);
	assert.equal(top('[1, 2, 3, 4]').slug, 'json'); // 음수 없는 숫자 배열은 JSON 이 먼저
	assert.ok(detect('[1, 2, 3, 4]').some((c) => c.slug === 'bytes'));
	assert.ok(!detect('[1, 2, 300, 4]').some((c) => c.slug === 'bytes'));
	assert.equal(top('08 96 01 12 07 74 65 73 74 69 6e 67').slug, 'protobuf');
	assert.ok(detect('08 96 01 12 07 74 65 73 74 69 6e 67').some((c) => c.slug === 'bytes'));
	// unified diff · git diff (Dockerfile 을 고친 패치라도 diff 가 먼저)
	const gitDiff = 'diff --git a/Dockerfile b/Dockerfile\nindex 1111111..2222222 100644\n--- a/Dockerfile\n+++ b/Dockerfile\n@@ -1,3 +1,3 @@\n-FROM eclipse-temurin:17-jre\n+FROM eclipse-temurin:21-jre\n WORKDIR /app\n COPY app.jar .\n';
	assert.deepEqual(pair(gitDiff), ['diff', 'patch']);
	assert.deepEqual(pair('--- a.txt\n+++ b.txt\n@@ -1 +1 @@\n-old\n+new\n'), ['diff', 'patch']);
	assert.ok(!detect('--- 회의록 ---\n+++ 추가 +++\n').some((c) => c.slug === 'diff'));
	// 정규식 리터럴
	assert.equal(top('/^\\d{3}-\\d{4}$/g').slug, 'regex');
	assert.equal(top('Pattern p = Pattern.compile("^[A-Z]{2}\\\\d+$", Pattern.CASE_INSENSITIVE);').slug, 'regex');
	assert.equal(top('re.compile(r"(\\w+)@(\\w+)\\.com", re.I)').slug, 'regex');
	for (const x of ['/usr/local/bin/', '/api/', '/home/user']) assert.notEqual(top(x).slug, 'regex', x);
});

t('감지가 추천하는 도구는 모두 넘겨받는다 (onHandoff·takeHandoff)', () => {
	const src = fs.readFileSync(new URL('../../src/lib/detect.ts', import.meta.url), 'utf8');
	const routes = new URL('../../src/routes/', import.meta.url).pathname;
	const slugs = [...new Set([...src.matchAll(/slug: '([a-z0-9-]+)'/g)].map((m) => m[1]))];
	const missing = slugs.filter((s) => {
		const f = path.join(routes, s, '+page.svelte');
		return !fs.existsSync(f) || !new RegExp(`(onHandoff|takeHandoff)\\('${s}'`).test(fs.readFileSync(f, 'utf8'));
	});
	assert.deepEqual(missing, []);
	// 다른 도구의 「…로 보내기」(sendTo) 도, 홈의 파일 추천(filedetect.ts → sendFileTo) 도 받는 쪽이 있다
	const all = fs.readdirSync('src', { recursive: true }).filter((f) => /\.(svelte|ts)$/.test(f)).map((f) => fs.readFileSync(path.join('src', f), 'utf8')).join('\n');
	const sent = [...new Set([...all.matchAll(/sendTo\('([a-z0-9-]+)'/g)].map((m) => m[1]))];
	assert.ok(sent.length >= 3, sent.join());
	assert.deepEqual(sent.filter((s) => !new RegExp(`(onHandoff|takeHandoff)\\('${s}'`).test(all)), []);
	const fsrc = fs.readFileSync(new URL('../../src/lib/filedetect.ts', import.meta.url), 'utf8');
	const files = [...new Set([...fsrc.matchAll(/add\('([a-z0-9-]+)',/g)].map((m) => m[1]))];
	assert.ok(files.length >= 10, files.join());
	assert.deepEqual(files.filter((s) => !new RegExp(`(onFileHandoff|takeFileHandoff)\\('${s}'`).test(all)), []);
	// 거꾸로: 파일을 받는 쪽은 파일 추천에 있다 (안 오는 받기 코드는 남기지 않는다)
	const recv = [...new Set([...all.matchAll(/(?:onFileHandoff|takeFileHandoff)\('([a-z0-9-]+)'/g)].map((m) => m[1]))];
	assert.deepEqual(recv.filter((s) => !files.includes(s)), []);
});

t('JDBC URL·DATABASE_URL·DataSource 설정 → Spring 설정 도우미', () => {
	const top = (x) => detect(x)[0] ?? {};
	for (const u of ['jdbc:mysql://localhost:3306/app?useSSL=false', 'jdbc:oracle:thin:@//ora01:1521/ORCLPDB1', 'jdbc:sqlserver://sql01:1433;databaseName=erp', 'jdbc:h2:mem:testdb;DB_CLOSE_DELAY=-1', 'postgres://alice:pw@db.example.com:5432/app']) assert.deepEqual([top(u).slug, top(u).target], ['spring-config', 'datasource'], u);
	// 설정 파일 전체는 YAML·properties 변환이 먼저, 설정 도우미는 뒤에
	const props = 'spring.datasource.url=jdbc:mysql://db:3306/app\nspring.datasource.username=app\nserver.port=8080';
	assert.equal(top(props).slug, 'yaml');
	assert.ok(detect(props).some((c) => c.slug === 'spring-config'));
	assert.ok(detect('spring:\n  datasource:\n    url: jdbc:postgresql://db/app\n').some((c) => c.slug === 'spring-config'));
	assert.notEqual(top('https://example.com/a').slug, 'spring-config');
});

t('redis:// URL → Spring 설정 도우미 Redis 탭', () => {
	for (const u of ['redis://localhost:6379/0', 'rediss://default:pw@my-cache.example.com:6380']) assert.deepEqual([detect(u)[0].slug, detect(u)[0].target], ['spring-config', 'redis'], u);
});

t('XML 문서 → XML 도구, 이스케이프된 문자열 → 문자열 도구 이스케이프 탭', () => {
	const top = (s) => detect(s)[0];
	for (const f of ['soap', 'logback', 'korean', 'pi', 'doctype', 'repeat']) {
		const c = top(JSON.parse(read('xml/cases.json')).docs[f].src);
		assert.equal(c.slug, 'xml', f);
	}
	assert.match(top(JSON.parse(read('xml/cases.json')).docs.soap.src).reason, /SOAP/);
	// pom.xml 은 변환기가 먼저, HTML·Java 제네릭은 XML 이 아님
	assert.equal(top(read('boot/pom.xml')).slug, 'buildconv');
	assert.ok(!slugs('<!DOCTYPE html><html><body><p>x</p></body></html>').includes('xml'));
	assert.ok(!slugs('List<String> a = new ArrayList<>();').includes('xml'));
	const esc = top('{\\"orderId\\":\\"A-100\\",\\"memo\\":\\"line1\\\\nline2\\"}');
	assert.deepEqual([esc.slug, esc.target], ['text', 'escape']);
	const ent = top('주문 &lt;A-100&gt; &amp; 메모 &quot;빠름&quot;');
	assert.deepEqual([ent.slug, ent.target], ['text', 'escape']);
	// 진짜 JSON 은 JSON 도구
	assert.equal(top('{"a":"b\\nc","d":"\\u00e9","e":"\\"x\\""}').slug, 'json');
});

t('gzip·zlib Base64 → Base64 도구 gzip 칸, Basic 인증 헤더 → Basic 칸', () => {
	const top = (x) => detect(x)[0];
	const gz = fs.readFileSync(F + 'compress/files/gnu-gzip-1n.gz');
	for (const s of [gz.toString('base64'), gz.toString('hex'), fs.readFileSync(F + 'compress/files/py-zlib-6.z').toString('base64')]) assert.deepEqual([top(s).slug, top(s).target], ['base64', 'gzip'], s.slice(0, 20));
	for (const s of ['Authorization: Basic YWRtaW46cEBzczp3b3Jk', 'Basic dXNlcjpwYXNz']) assert.deepEqual([top(s).slug, top(s).target], ['base64', 'basic'], s);
});

t('JSON Schema 문서 → JSON 도구 스키마 탭', () => {
	const r = detect(JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties: { id: { type: 'integer' } } }));
	assert.deepEqual([r[0].slug, r[0].target], ['json', 'schema']);
	assert.ok(detect('{"id": 1, "name": "x"}').some((c) => c.slug === 'json' && c.target === 'schema'));
});

t('TOML 설정 → YAML·properties·TOML 변환 (Cargo.lock 은 그대로 취약점 검사)', () => {
	const r = detect('[package]\nname = "demo"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nserde = { version = "1", features = ["derive"] }\n');
	assert.deepEqual([r[0].slug, r[0].reason], ['yaml', 'TOML 설정 (JSON·YAML·properties 로 바꾸기)']);
	const lock = detect('version = 3\n\n[[package]]\nname = "serde"\nversion = "1.0.100"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n');
	assert.equal(lock[0].slug, 'vuln');
	// 따옴표 없는 값이 든 INI 는 TOML 로 읽히지 않는다
	assert.notEqual(detect('[user]\n\tname = Kim\n\temail = kim@example.com\n')[0]?.reason, 'TOML 설정 (JSON·YAML·properties 로 바꾸기)');
});

t('버전 범위 → 버전 비교 · 범위', () => {
	const top = (x) => [detect(x)[0]?.slug, detect(x)[0]?.target];
	for (const s of ['^1.2.3', '~1.2', '>=1.0.0 <2.0.0', '1.x', '1.0.0 - 1.3.0', '^1.2.3 || ^2.0.0']) assert.deepEqual(top(s), ['version', 'npm'], s);
	for (const s of ['[1.0,2.0)', '(,1.0],[1.2,)', '[5.3.0]']) assert.deepEqual(top(s), ['version', 'maven'], s);
	for (const s of ['1.+', ']1.0,2.0]', '[1.0,2.0[', 'latest.release']) assert.deepEqual(top(s), ['version', 'gradle'], s);
	assert.deepEqual(top('^1.2.3\n1.2.2\n1.3.0\n2.0.0'), ['version', 'npm']);
	// 버전 하나만은 범위가 아니다
	assert.notEqual(detect('1.2.3')[0]?.slug, 'version');
});

t('otpauth:// → OTP', () => {
	assert.equal(detect('otpauth://totp/Example:kim?secret=JBSWY3DPEHPK3PXP&issuer=Example')[0].slug, 'otp');
});

t('User-Agent 만 붙여 넣으면 → access log 의 User-Agent 해석 (실제 UA 모음 전부, 한 줄씩·통째로)', async () => {
	const { uaLines } = await import('../../src/lib/useragent.ts');
	const uas = read('useragent/uas.txt').split('\n').filter(Boolean);
	const browsers = uas.filter((u) => u.startsWith('Mozilla/'));
	assert.ok(browsers.length >= 20);
	for (const u of browsers) assert.equal(detect(u)[0]?.slug, 'accesslog', u);
	for (const u of [...browsers.slice(0, 3).map((x) => 'User-Agent: ' + x), 'curl/8.5.0', 'okhttp/4.12.0', 'python-requests/2.32.3']) assert.equal(detect(u)[0]?.slug, 'accesslog', u);
	// 이름/버전 꼴 봇·모니터(Prometheus/2.53.0, Slackbot …)도 후보로는 나온다
	for (const u of uas.filter((u) => u !== '-')) assert.ok(detect(u).some((c) => c.slug === 'accesslog'), u);
	// 여러 줄도: 브라우저 UA 와 도구 UA 가 섞여도 한 표로
	const many = [...browsers.slice(0, 5), 'curl/8.5.0'].join('\n');
	assert.equal(detect(many)[0].slug, 'accesslog');
	assert.equal(uaLines(many)?.length, 6);
	// 진짜 access log 는 그대로 로그 분석 (UA 가 줄 안에 있어도 UA 목록으로 읽지 않는다)
	for (const f of files('accesslog', /\.log$/)) assert.equal(uaLines(read(f)), null, f);
	assert.equal(uaLines('203.0.113.10 - - [12/Dec/2026:09:20:11 +0900] "GET / HTTP/1.1" 200 1 "-" "Mozilla/5.0 (X11; Linux x86_64)"'), null);
	// 도구 UA 여러 줄만 있으면 목록일 수도 있어 받지 않는다
	assert.equal(uaLines('curl/8.5.0\nWget/1.21'), null);
	assert.equal(uaLines('Mozilla 는 브라우저 이름'), null);
});

t('0x·0o·0b 정수 → 바이트 변환의 진수 변환 칸 (진수 변환 고정 자료의 접두어 표기)', () => {
	const top = (x) => [detect(x)[0]?.slug, detect(x)[0]?.target];
	for (const c of JSON.parse(read('radix/cases.json')).filter((c) => !c.dec.startsWith('-')).slice(0, 40)) {
		const n = BigInt(c.dec);
		for (const s of ['0x' + n.toString(16).toUpperCase(), '0b' + n.toString(2), '0o' + n.toString(8)]) if (s.length <= 42) assert.deepEqual(top(s), ['bytes', 'radix'], s);
	}
	for (const s of ['0xCAFE_BABE', '-0x80', '0b1011_0010', '+0o755']) assert.deepEqual(top(s), ['bytes', 'radix'], s);
	// 0x 없는 16진수·10진수는 그대로 (Unix 시각·바이트 규칙이 본다)
	assert.equal(top('1700000000')[0], 'timestamp');
	assert.notDeepEqual(top('cafebabe'), ['bytes', 'radix']);
	assert.notDeepEqual(top('0x'), ['bytes', 'radix']);
	assert.notDeepEqual(top('0b102'), ['bytes', 'radix']);
});

t('MIME 형식·Content-Type → HTTP 도구 MIME 탭 (nginx·Tomcat·Spring 표의 값 전부)', () => {
	const top = (x) => [detect(x)[0]?.slug, detect(x)[0]?.target];
	const ref = JSON.parse(read('mime/ref.json'));
	const types = [...new Set(Object.values(ref).flatMap((r) => [r.nginx, r.tomcat, r.spring]).filter((v) => typeof v === 'string' && v.includes('/')))];
	assert.ok(types.length >= 30);
	for (const v of types) assert.deepEqual(top(v), ['http', 'mime'], v);
	for (const v of ['text/html; charset=utf-8', 'Content-Type: application/json;charset=UTF-8', 'multipart/form-data; boundary="----x"']) assert.deepEqual(top(v), ['http', 'mime'], v);
	for (const v of ['src/main/java', 'application/json 으로 보내세요', 'foo/bar']) assert.notDeepEqual(top(v), ['http', 'mime'], v);
});

t('Base32 OTP 비밀키 → OTP (낮은 점수 후보), 평범한 대문자 낱말은 아님', () => {
	const secrets = [...new Set(Object.values(JSON.parse(read('otp/cases.json'))).flat().map((c) => c.secret).filter(Boolean))];
	assert.ok(secrets.length);
	for (const s of [...secrets, 'JBSWY3DPEHPK3PXP', 'jbsw y3dp ehpk 3pxp', 'JBSWY3DPEHPK3PXP====']) {
		const c = detect(s).find((x) => x.slug === 'otp');
		assert.ok(c && c.score < 60, s);
	}
	for (const s of ['HELLOWORLDABCDEF', 'JbSwY3DpEhPk3PxP', 'ABC2', '01234567ABCDEFGHIJ']) assert.ok(!detect(s).some((x) => x.slug === 'otp'), s);
});

t('겹치는 줄이 있는 짧은 목록 → 텍스트 도구 목록 탭 (낮은 점수), 겹침 없는 글은 아님', () => {
	const r = detect('apple\nbanana\ncherry\napple\nbanana');
	assert.deepEqual([r[0].slug, r[0].target], ['text', 'list']);
	assert.ok(r[0].score < 50 && /겹치는 줄 2개/.test(r[0].reason));
	assert.ok(!detect('apple\nbanana\ncherry').some((c) => c.target === 'list'));
	// 다른 형식이 분명하면 그쪽이 먼저
	const log = read(files('accesslog', /\.log$/)[0]);
	assert.notEqual(detect(log)[0].target, 'list');
	assert.ok(!detect(log).some((c) => c.target === 'list'));
});

t('새 감지의 경계: 점수·탭·안내 문구, 길이 한도, 다른 형식과의 순서', () => {
	const top = (x) => detect(x)[0] ?? {};
	const of = (x, slug) => detect(x).find((c) => c.slug === slug);
	// UA: 브라우저 90·도구 70·이름/버전 꼴 45, 모두 「User-Agent 해석」
	const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
	assert.deepEqual([of(chrome, 'accesslog').score, of(chrome, 'accesslog').note], [90, 'User-Agent 해석']);
	assert.equal(of('curl/8.5.0', 'accesslog').score, 70);
	assert.equal(of('Prometheus/2.53.0', 'accesslog').score, 45);
	assert.equal(of(`${chrome}\n${chrome}\ncurl/8.5.0`, 'accesslog').reason, 'User-Agent 3줄 (브라우저·OS·기기 해석)');
	// 여러 UA 줄은 겹쳐도 목록 탭이 아니라 UA (점수 60 이상이 있으면 목록 탭은 빠진다)
	assert.ok(!detect(`${chrome}\n${chrome}\n${chrome}`).some((c) => c.target === 'list'));
	// 진법: 0x 는 16진 숫자 40개까지 (그보다 길면 바이트 쪽), 접두어만·잘못된 숫자는 아님
	assert.deepEqual([top('0x' + 'f'.repeat(40)).slug, top('0x' + 'f'.repeat(40)).target], ['bytes', 'radix']);
	assert.notEqual(of('0x' + 'f'.repeat(41), 'bytes')?.target, 'radix');
	for (const s of ['0x', '0b', '0o', '0xg1', '0o8', '0b2', '0x_1', '0b_1', '1x10', '0x1 0x2']) assert.ok(!detect(s).some((c) => c.target === 'radix'), s);
	assert.equal(of('0B11', 'bytes').target, 'radix');
	assert.equal(of('0XFF', 'bytes').target, 'radix');
	assert.deepEqual([of('0b1', 'bytes').score, of('0o7', 'bytes').score, of('0x1', 'bytes').score], [90, 90, 86]);
	// MIME: 매개변수 꼴(따옴표·여러 개·끝 ;), 최상위 형식 9가지, 그 밖은 아님
	for (const top9 of ['application', 'text', 'image', 'audio', 'video', 'font', 'multipart', 'message', 'model']) assert.equal(of(`${top9}/x-test`, 'http')?.target, 'mime', top9);
	for (const v of ['text/plain;', 'text/plain; charset="utf-8"; format=flowed', 'CONTENT-TYPE: Text/HTML']) assert.equal(of(v, 'http')?.target, 'mime', v);
	for (const v of ['chemical/x-pdb', 'text/', '/json', 'text/plain; charset', 'text/plain charset=utf-8', 'application/json\napplication/xml']) assert.ok(!detect(v).some((c) => c.target === 'mime'), v);
	// OTP Base32: 16~128자, 대소문자 섞이면 아님, 숫자 2-7 하나는 있어야, 0·1·8·9 는 Base32 가 아님
	assert.ok(of('A2'.repeat(8), 'otp'));
	assert.ok(!of('A2'.repeat(7) + 'A', 'otp'));
	assert.ok(of('A2'.repeat(64), 'otp'));
	assert.ok(!of('A2'.repeat(64) + 'A', 'otp'));
	for (const s of ['ABCDEFGHIJKLMNOP', 'JBSWY3DPEHPK3PX8', 'JBSWY3DPEHPK3PX1', 'JBSWY3DPeHPK3PXP', '2222222222222222']) assert.ok(!of(s, 'otp'), s);
	assert.equal(of('JBSW-Y3DP-EHPK-3PXP', 'otp')?.score, 45);
	// 목록: 3줄부터, 120자 넘는 줄이 있으면 아님, 거의 다 같은 줄(90% 넘게 겹침)은 아님
	assert.ok(!detect('a\na').some((c) => c.target === 'list'));
	assert.ok(detect('a\nb\na').some((c) => c.target === 'list'));
	assert.ok(!detect(`a\nb\na\n${'x'.repeat(121)}`).some((c) => c.target === 'list'));
	assert.ok(detect(`a\nb\na\n${'x'.repeat(120)}`).some((c) => c.target === 'list'));
	assert.ok(!detect(Array(20).fill('same').join('\n')).some((c) => c.target === 'list'));
	assert.ok(detect([...Array(9).fill('same'), 'other'].join('\n')).some((c) => c.target === 'list'));
});

t('감지가 보내는 탭(target)은 받는 페이지가 모두 가른다', () => {
	const src = fs.readFileSync(new URL('../../src/lib/detect.ts', import.meta.url), 'utf8');
	const routes = new URL('../../src/routes/', import.meta.url).pathname;
	const bySlug = new Map();
	for (const m of src.matchAll(/slug: '([a-z0-9-]+)', target: (?:'([a-z0-9-]+)'|([^,]+\?[^,]+))/g)) {
		const ts = m[2] ? [m[2]] : [...m[3].matchAll(/'([a-z0-9-]+)'/g)].map((x) => x[1]);
		for (const t of ts) bySlug.set(m[1], new Set([...(bySlug.get(m[1]) ?? []), t]));
	}
	assert.ok([...bySlug.values()].reduce((n, s) => n + s.size, 0) >= 30);
	const bad = [];
	for (const [slug, targets] of bySlug) {
		const page = fs.readFileSync(path.join(routes, slug, '+page.svelte'), 'utf8');
		// onHandoff('slug', (h) => { … }); 의 몸통 (takeHandoff 를 직접 쓰는 페이지는 그 뒤 40줄)
		const at = page.search(new RegExp(`(onHandoff|takeHandoff)\\('${slug}'`));
		const body = page.slice(at, page.indexOf('\n\t});', at) > 0 ? page.indexOf('\n\t});', at) : at + 4000);
		const keys = mapKeys(body, page);
		const named = [...targets].filter((t) => new RegExp(`'${t}'`).test(body) || keys.includes(t));
		const missing = [...targets].filter((t) => !named.includes(t));
		// h.target 으로 가르면 이름 없이 받는 탭은 기본(else) 하나뿐, 가르지 않으면 탭은 하나만 보내야 한다
		if (missing.length > 1 || (missing.length === 1 && targets.size > 1 && !/\btarget\b/.test(body))) bad.push(`${slug}: ${[...targets].join(',')} (이름 없음: ${missing.join(',')})`);
	}
	assert.deepEqual(bad, []);
});

t('보안 헤더: 응답 헤더·CSP 값만 → HTTP 보안 헤더 탭', () => {
	const top = (s) => detect(s)[0];
	const sample = fs.readFileSync(new URL('../fixtures/sechead/nginx-1.24.txt', import.meta.url), 'utf8').split('### /\n')[1].split('\n\n')[0];
	assert.equal(`${top(sample).slug}#${top(sample).target}`, 'http#security');
	assert.equal(top(sample).score, 84);
	const spring = fs.readFileSync(new URL('../fixtures/sechead/boot4.plain.txt', import.meta.url), 'utf8').split('### https /\n')[1].split('\n\n')[0];
	assert.equal(top(spring).target, 'security');
	const csp = "default-src 'self'; script-src 'self' 'unsafe-inline'; object-src 'none'";
	assert.equal(`${top(csp).slug}#${top(csp).target}`, 'http#security');
	assert.equal(top('x-frame-options: DENY').target, 'security');
	// 글에 default-src 라는 말이 있을 뿐인 것은 아님
	assert.ok(!detect('default-src 를 설정하세요.\n그리고 script-src 도\n다른 줄\n또 다른 줄').some((c) => c.target === 'security'));
});

t('HTML·SVG → 웹 자산 (SVG 줄이기·OG 미리보기·HTML → Markdown)', async () => {
	const W = await import('../../src/lib/webasset.ts');
	const { SVGS, HTMLS } = await import('../fixtures/webasset/cases.mjs');
	const { PAGES } = await import('../fixtures/html2md/cases.mjs');
	const top = (s) => `${detect(s)[0].slug}#${detect(s)[0].target}`;
	assert.equal(top(W.SAMPLE_SVG), 'web#svg');
	for (const [k, v] of Object.entries(SVGS)) if (v) assert.equal(top(v), 'web#svg', k);
	assert.equal(top(W.SAMPLE_HTML), 'web#meta');
	assert.equal(top(HTMLS.basic), 'web#meta');
	assert.equal(top(HTMLS.noHead), 'web#meta');
	assert.equal(top(HTMLS.equiv), 'web#meta');
	assert.ok(detect(HTMLS.basic).some((c) => c.slug === 'web' && c.target === 'md'));
	for (const k of ['mail', 'escape', 'nested', 'keep', 'links', 'docs']) assert.equal(top(PAGES[k].replace(/^<meta[^>]*>/, '')), 'web#md', k);
	// XML 은 그대로 XML
	assert.equal(detect('<?xml version="1.0"?><root><a>1</a></root>')[0].slug, 'xml');
	assert.ok(!detect('<p>문단 하나</p>').some((c) => c.slug === 'xml' && c.score > 80));
});

t('.htpasswd → 패스워드 해시 .htpasswd 탭 (Apache htpasswd 가 만든 줄, 우리 줄)', () => {
	const theirs = fs.readFileSync(new URL('../fixtures/htpasswd/theirs.htpasswd', import.meta.url), 'utf8');
	assert.equal(`${detect(theirs)[0].slug}#${detect(theirs)[0].target}`, 'password-hash#htpasswd');
	const one = theirs.split('\n')[0];
	assert.equal(detect(one)[0].target, 'htpasswd');
	assert.equal(detect('# users\nalice:$apr1$abcdefgh$0123456789012345678901\n')[0].target, 'htpasswd');
	// 해시만 있으면 확인 탭, 그 밖의 a:b 줄은 아님
	assert.equal(detect(one.slice(one.indexOf(':') + 1))[0].target, 'verify');
	assert.ok(!detect('key:value\nother:thing').some((c) => c.target === 'htpasswd'));
});

t('MAC 주소 → IP 의 MAC 주소 탭 (하나·arp 목록)', async () => {
	const { SAMPLE_ARP } = await import('../../src/lib/mac.ts');
	for (const s of ['3c:22:fb:12:34:56', 'AA-BB-CC-DD-EE-FF', '0000.0c07.ac0a', 'aabb-ccdd-eeff']) assert.equal(`${detect(s)[0].slug}#${detect(s)[0].target}`, 'ip#mac', s);
	assert.ok(detect(SAMPLE_ARP).some((c) => c.slug === 'ip' && c.target === 'mac'));
	// IPv6·시각은 아님
	assert.ok(!detect('2001:db8::1').some((c) => c.target === 'mac'));
	assert.ok(!detect('12:34:56').some((c) => c.target === 'mac'));
});

t('이모지·MySQL Incorrect string value → 이모지 · 글자 정보', async () => {
	const { SAMPLES } = await import('../fixtures/emoji/cases.mjs');
	for (const s of SAMPLES.filter((x) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(x) && !/[a-z한]/.test(x) && x !== '©')) assert.equal(detect(s)[0].slug, 'emoji', s);
	assert.equal(detect("java.sql.SQLException: Incorrect string value: '\\xF0\\x9F\\x98\\x80' for column 'title' at row 1")[0].slug, 'emoji');
	assert.ok(!detect('그냥 글 😀 이 섞인 문장입니다').some((c) => c.slug === 'emoji' && c.score > 80));
	assert.ok(!detect('123').some((c) => c.slug === 'emoji'));
});

t('JVM 실행 옵션 (java 명령·JAVA_OPTS·ENTRYPOINT·K8s env) → JVM 옵션 점검, GC 로그·스택트레이스·한 옵션만은 아님', () => {
	for (const s of [
		'java -Xmx2g -XX:+UseG1GC -jar app.jar',
		'JAVA_OPTS="-Xms1g -Xmx1g -XX:MaxPermSize=256m -XX:+UseConcMarkSweepGC"',
		'ENTRYPOINT ["java", "-XX:+UseZGC", "-Xmx1g", "-jar", "/app.jar"]',
		'- name: JAVA_TOOL_OPTIONS\n  value: "-XX:MaxRAMPercentage=75.0 -XX:+ExitOnOutOfMemoryError"',
		'-XX:+PrintGCDetails\n-Xloggc:/var/log/gc.log'
	])
		assert.equal(detect(s)[0].slug, 'jvm-flags', s);
	// GC 로그 첫머리의 CommandLine flags 줄이 있어도 GC 로그
	expectTop(files('gc', /\.log$/), 'gclog');
	assert.ok(!detect('java -Xmx2g -jar app.jar').some((c) => c.slug === 'jvm-flags'));
	assert.ok(!detect('[0.004s][info][gc] Using G1\n[0.010s][info][gc] -XX:+UseG1GC -Xmx1g').some((c) => c.slug === 'jvm-flags' && c.score > 50));
	// Dockerfile·compose·K8s 매니페스트·docker run 전체: 그 도구가 먼저, JVM 옵션 점검은 다음 후보 (4위 안)
	const cfg = {
		'docker#dockerfile': 'FROM eclipse-temurin:21-jre\nCOPY app.jar .\nENV JAVA_OPTS="-Xmx512m -XX:+UseG1GC"\nENTRYPOINT ["java", "-XX:MaxRAMPercentage=75.0", "-jar", "app.jar"]',
		'docker#compose': 'services:\n  app:\n    image: acme/app:1.0\n    mem_limit: 1g\n    environment:\n      JAVA_OPTS: "-Xmx768m -XX:+UseG1GC"\n    ports:\n      - "8080:8080"',
		'docker#run': 'docker run -d --memory=1g --cpus=2 -e JAVA_OPTS="-Xmx768m -XX:+UseG1GC" acme/app:1.0'
	};
	for (const [want, s] of Object.entries(cfg)) {
		const d = detect(s);
		assert.equal(`${d[0].slug}#${d[0].target}`, want, s);
		assert.ok(d.some((c) => c.slug === 'jvm-flags' && c.score < d[0].score), s);
	}
	const k8s = detect('apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: app\nspec:\n  template:\n    spec:\n      containers:\n        - name: app\n          env:\n            - name: JAVA_TOOL_OPTIONS\n              value: "-XX:MaxRAMPercentage=75.0 -XX:+ExitOnOutOfMemoryError"');
	assert.notEqual(k8s[0].slug, 'jvm-flags');
	assert.ok(k8s.some((c) => c.slug === 'jvm-flags'));
	// 감지 → 페이지: 옵션이 실제로 풀린다
	assert.equal(J.parseFlags('ENTRYPOINT ["java", "-XX:+UseZGC", "-Xmx1g", "-jar", "/app.jar"]').length, 2);
});

t('암호 걸린 키·키+인증서 묶음: 읽을 수 있는 도구로만 보낸다 (OpenSSL·ssh-keygen·puttygen 이 만든 키)', () => {
	// PuTTY .ppk (암호 걸린 것·없는 것)·OpenSSH 암호 키 → /ssh 키 탭 첫째
	expectTop(files('ppk', /\.ppk$/), 'ssh');
	expectTop(files('sshenc', /\.key$/), 'ssh');
	// OpenSSH 키·.ppk: 키스토어는 읽지 못해 후보에 없고, /jwt 서명 탭은 읽으므로 /ssh 다음 후보 (openssh-jwk.ts)
	for (const f of files('sshenc', /\.key$/)) {
		const c = detect(read(f));
		assert.ok(!c.some((x) => x.slug === 'keystore'), `${f} → ${c.map((x) => x.slug)}`);
		assert.equal(c[0].slug, 'ssh', f);
		assert.ok(c.some((x) => x.slug === 'jwt' && x.target === 'sign' && /OpenSSH/.test(x.reason)), f);
	}
	for (const f of files('ppk', /\.ppk$/)) {
		const c = detect(read(f));
		assert.equal(c[0].slug, 'ssh', f);
		assert.ok(!c.some((x) => x.slug === 'keystore'), f);
		assert.ok(c.some((x) => x.slug === 'jwt' && x.target === 'sign' && /PuTTY/.test(x.reason)), f);
	}
	// 암호 걸린 PKCS#8 → 키스토어 첫째, /ssh·/jwt 서명도 후보 (셋 다 비밀번호로 풀 수 있음)
	for (const f of files('jwtkeys', /-(default|scrypt|des3|pbe-sha1-3des|aes128-sha1)\.pem$/)) {
		const c = detect(read(f));
		assert.equal(c[0].slug, 'keystore', f);
		assert.ok(c.some((x) => x.slug === 'ssh' && x.target === 'key' && /암호 걸린 PKCS#8/.test(x.reason)), f);
		assert.ok(c.some((x) => x.slug === 'jwt' && x.target === 'sign'), f);
	}
	assert.equal(files('jwtkeys', /-(default|scrypt|des3|pbe-sha1-3des|aes128-sha1)\.pem$/).length, 20);
	// 개인키(암호 걸린 것도) + 인증서 → X.509 첫째, 키스토어 "PEM 에서 추가" 둘째 (PKCS12·JKS 로 묶기). /ssh 는 아님
	for (const key of ['p256.pem', 'p256-scrypt.pem']) {
		const c = detect(read(`jwtkeys/${key}`) + read('jwtkeys/p256.crt'));
		assert.deepEqual(c.slice(0, 2).map((x) => x.slug), ['x509', 'keystore'], key);
		assert.equal(c[1].reason, '개인키 + 인증서 (PKCS12·JKS 로 묶기)');
		assert.ok(!c.some((x) => x.slug === 'ssh'), key);
	}
	// 인증서만이면 키스토어로 묶자고 하지 않는다
	assert.ok(!detect(read('jwtkeys/p256.crt')).some((x) => x.reason === '개인키 + 인증서 (PKCS12·JKS 로 묶기)'));
});

it('RFC 7797 JWS 도 /jwt 로: 내용을 떼어 낸 "헤더..서명"(PyJWT b64=False 가 만드는 모양)과 b64:false 라 가운데가 내용 그대로인 것. 비슷하지만 아닌 것은 보내지 않는다', () => {
	const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
	const sig = 'c2lnbmF0dXJlLWJ5dGVz';
	const h = b64u({ alg: 'ES256', b64: false, crit: ['b64'] });
	const top = (x) => detect(x)[0];
	// tests/fixtures/widgets/detached.txt: jwtkeys/p256.pem 으로 서명한 실제 토큰
	const real = fs.readFileSync(F + 'widgets/detached.txt', 'utf8').trim();
	for (const [x, reason] of [
		[real, /떼어 낸/],
		[`${h}..${sig}`, /떼어 낸/],
		[`${b64u({ alg: 'HS256' })}..${sig}`, /떼어 낸/],
		[`${h}.{"sub":"x","n":1}.${sig}`, /b64:false/],
		[`${h}.hello world.${sig}`, /b64:false/]
	]) {
		assert.equal(top(x).slug, 'jwt', x);
		assert.match(top(x).reason, reason, x);
	}
	// 아닌 것: 헤더가 JSON 이 아님 · alg 없음 · b64 를 안 껐는데 가운데가 base64 아닌 글자 · 여러 줄
	for (const x of [`eyJub3Rqc29u..${sig}`, `${b64u({ typ: 'JWT' })}..${sig}`, `${b64u({ alg: 'RS256' })}.hello world.${sig}`, `${h}.a\nb.${sig}`])
		assert.ok(!detect(x).some((c) => /RFC 7797/.test(c.reason ?? '')), x);
	// 보통 JWT 는 그대로 95점 규칙
	assert.equal(top(fs.readFileSync(F + 'widgets/self-jwk.txt', 'utf8').trim()).score, 95);
});

/** 모든 .svelte 에서 fn('slug', …) 호출의 몸통을 괄호 짝으로 잘라 slug 별로 (탭 내용이 #lib 컴포넌트에 있는 경우도) */
/** 받는 몸통이 쓰는 표의 열쇠: isDiag(h.target) 처럼 표로 가르면 (const DIAG = { mem: MemTab, … }) 그 열쇠도 이름을 부른 것으로 센다 */
function mapKeys(body, page) {
	const names = [...body.matchAll(/\bis([A-Z]\w*)\(h\.target\)/g)].map((m) => m[1].toUpperCase());
	return names.flatMap((n) => [...(new RegExp(`const ${n} = \\{([^}]*)\\}`).exec(page)?.[1] ?? '').matchAll(/(\w+):/g)].map((m) => m[1]));
}
function handoffBodies(fn) {
	const bodies = {};
	for (const f of fs.readdirSync('src', { recursive: true }).filter((f) => f.endsWith('.svelte'))) {
		const t = fs.readFileSync(path.join('src', f), 'utf8');
		for (const m of t.matchAll(new RegExp(`\\b${fn}\\('([a-z0-9-]+)'`, 'g'))) {
			let d = 0, j = m.index + fn.length;
			for (; j < t.length; j++) {
				if (t[j] === '(') d++;
				else if (t[j] === ')' && --d === 0) break;
			}
			const body = t.slice(m.index, j);
			// 표로 가르는 몸통: 그 열쇠를 견주는 줄로 덧붙여 아래 검사가 같게 본다
			(bodies[m[1]] ??= []).push(body + mapKeys(body, t).map((k) => `\n.target === '${k}'`).join(''));
		}
	}
	return bodies;
}
/** target 을 읽는 몸통이면: 견주어 고르거나 나머지 갈래가 그 탭·모드로 두는가 (target 을 안 읽는 쪽은 한 가지로만 다뤄 늘 맞음) */
const knowsTarget = (body, target) => !/\.target\b/.test(body) || body.includes(`.target === '${target}'`) || new RegExp(`(= |\\(|: )'${target}'`).test(body);

it('홈 추천이 보내는 target(탭·모드)마다 받는 쪽 onHandoff 가 그 값을 비교한다: 모르면 기본 탭·모드로 열려 엉뚱하게 처리된다 (예: 키를 HS256 시크릿으로)', () => {
	const src = fs.readFileSync(new URL('../../src/lib/detect.ts', import.meta.url), 'utf8');
	const pairs = [...new Set([...src.matchAll(/slug: '([a-z0-9-]+)', target: '([a-z0-9-]+)'/g)].map((m) => `${m[1]} ${m[2]}`))].map((p) => p.split(' '));
	assert.ok(pairs.length > 40, `${pairs.length}`);
	const bodies = handoffBodies('onHandoff');
	const missing = [];
	for (const [slug, target] of pairs) {
		const body = (bodies[slug] ?? []).join('\n');
		assert.ok(body, `${slug}: onHandoff 가 없다`);
		// 예: /diff 는 target 을 안 읽고 늘 patch 로 먼저 읽어 본다, /url 은 codec 아니면 parse, /web 은 setTab('md')
		if (!knowsTarget(body, target)) missing.push(`${slug}:${target}`);
	}
	assert.deepEqual(missing, []);
	// 거꾸로: 받는 쪽이 견주는 target 은 누군가 보낸다 (홈 추천이든 다른 도구의 handoff 든). 오타면 그 갈래는 영영 안 탄다
	const sent = new Set();
	for (const f of fs.readdirSync('src', { recursive: true }).filter((f) => /\.(svelte|ts)$/.test(f))) {
		const t = fs.readFileSync(path.join('src', f), 'utf8');
		for (const m of t.matchAll(/slug: '([a-z0-9-]+)',\s*target: '([a-z0-9-]+)'/g)) sent.add(`${m[1]}:${m[2]}`);
		for (const m of t.matchAll(/sendTo\('([a-z0-9-]+)', [^\n]*?, '([a-z0-9-]+)'\)/g)) sent.add(`${m[1]}:${m[2]}`);
	}
	const dead = Object.entries(bodies).flatMap(([slug, bs]) => [...bs.join('\n').matchAll(/\.target === '([a-z0-9-]+)'/g)].map((m) => `${slug}:${m[1]}`).filter((x) => !sent.has(x)));
	assert.deepEqual([...new Set(dead)], []);
});

it('홈의 파일 추천(filedetect.ts)이 보내는 target 도 받는 쪽 onFileHandoff 가 안다, 받는 쪽이 견주는 target 은 파일 추천이 보낸다', () => {
	const fsrc = fs.readFileSync(new URL('../../src/lib/filedetect.ts', import.meta.url), 'utf8');
	const pairs = [...new Set([...fsrc.matchAll(/add\('([a-z0-9-]+)', \d+, (?:'[^']*'|`[^`]*`), '([a-z0-9-]+)'/g)].map((m) => `${m[1]}:${m[2]}`))];
	assert.ok(pairs.length >= 10, pairs.join());
	const bodies = handoffBodies('onFileHandoff');
	const missing = pairs.filter((p) => {
		const [slug, target] = p.split(':');
		const body = (bodies[slug] ?? []).join('\n');
		return !body || !knowsTarget(body, target);
	});
	assert.deepEqual(missing, []);
	const dead = Object.entries(bodies).flatMap(([slug, bs]) => [...bs.join('\n').matchAll(/\.target === '([a-z0-9-]+)'/g)].map((m) => `${slug}:${m[1]}`)).filter((x) => !pairs.includes(x));
	assert.deepEqual([...new Set(dead)], []);
});
