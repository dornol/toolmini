import { it } from 'vitest';
// 가상의 값만 쓴다: 카드번호는 결제사 시험 번호, 주민번호·전화는 모양만 맞춘 가짜
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as R from '../../src/lib/redact.ts';

const opts = (over = {}) => ({ kinds: R.defaultKinds(), style: 'fake', custom: [], keepDomains: [], ...over });
const kinds = (text, o) => R.findAll(text, opts(o)).map((h) => `${h.kind}:${h.value}`);

it('종류별로 찾는다', () => {
	const t = [
		'user=kim email=minjun.kim@corp-mail.co.kr phone=010-1234-5678 tel:02-123-4567 +82 10 9876 5432',
		'rrn 900101-1234567 card 4111 1111 1111 1111 / 5555555555554444',
		'GET /api from 10.20.30.40 and 172.16.0.5, ipv6 fe80::1ff:fe23:4567:890a%eth0',
		'Authorization: Bearer abc.def-123',
		'Cookie: SESSION=s3cr3tvalue; theme=dark',
		'spring.datasource.password=P@ssw0rd!  "apiKey": "k-123456"  client_secret: xyz789',
		'jdbc:postgresql://app:dbpass@db.internal.corp:5432/shop',
		'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig_part-1',
		'AKIAIOSFODNN7EXAMPLE ghp_' + 'a'.repeat(36),
		'at /home/minjun/app/Main.java and C:\\Users\\minjun\\.m2'
	].join('\n');
	const k = kinds(t);
	for (const want of [
		'email:minjun.kim@corp-mail.co.kr',
		'phone:010-1234-5678',
		'phone:02-123-4567',
		'phone:+82 10 9876 5432',
		'rrn:900101-1234567',
		'card:4111 1111 1111 1111',
		'card:5555555555554444',
		'ipv4:10.20.30.40',
		'ipv4:172.16.0.5',
		'ipv6:fe80::1ff:fe23:4567:890a%eth0',
		'auth:abc.def-123',
		'auth:s3cr3tvalue',
		'auth:dark',
		'password:P@ssw0rd!',
		'password:k-123456',
		'password:xyz789',
		'urlcred:dbpass',
		'jwt:eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig_part-1',
		'apikey:AKIAIOSFODNN7EXAMPLE',
		'homeuser:minjun'
	])
		assert.ok(k.includes(want), `${want} 없음\n${k.join('\n')}`);
	assert.equal(k.filter((x) => x === 'homeuser:minjun').length, 2);
	assert.ok(k.some((x) => x.startsWith('apikey:ghp_')));
});

it('가리지 않아야 할 것', () => {
	const t = [
		'2026-03-05 09:30:15.123 INFO 12345 --- [main] o.s.b.w.e.tomcat.TomcatWebServer : Tomcat started on port 8080',
		'ts=1765238400000 id=3fa85f64-5717-4562-b3fc-2c963f66afa6 version 1.2.3.4 v10.0.0.1',
		'localhost 127.0.0.1 0.0.0.0 ::1 192.0.2.10 at 12:30:45',
		'org.springframework.boot.SpringApplication com.example.demo.Main application.yml',
		'password=${DB_PASSWORD} password: "****" secret=changeme',
		'order 1234-5678-9012-3456 count 20260305 amount 1,234,567'
	].join('\n');
	assert.deepEqual(kinds(t), []);
	// 도메인을 켜도 패키지·파일 이름·공개 도메인은 그대로
	const d = kinds('see https://github.com/x and api.shop-internal.kr, org.hibernate.SQL, logback-spring.xml, foo.example', { kinds: new Set(['domain']) });
	assert.deepEqual(d, ['domain:api.shop-internal.kr']);
});

it('버전 번호 앞 단어는 낱말로만 본다 (server·observer 뒤의 IP 는 가림)', () => {
	assert.deepEqual(kinds('server 10.20.30.40 observer 10.20.30.41 driver 10.20.30.42'), ['ipv4:10.20.30.40', 'ipv4:10.20.30.41', 'ipv4:10.20.30.42']);
	assert.deepEqual(kinds('ver 1.2.3.4 ver.2.3.4.5 release 3.4.5.6 openjdk 21.0.1.2'), []);
});

it('같은 값은 같은 가짜 값, 모양 유지', () => {
	const t = 'a 10.0.0.1 b 10.0.0.2 c 10.0.0.1\nkim@corp.kr KIM@corp.kr lee@corp.kr\n010-1111-2222 01011112222 card 4111-1111-1111-1111\nrrn 900101-1234567';
	const r = R.redact(t, opts());
	assert.equal(
		r.text,
		'a 192.0.2.1 b 192.0.2.2 c 192.0.2.1\nuser1@example.com user1@example.com user2@example.com\n010-0000-0001 010-0000-0001 card 0000-0000-0000-0001\nrrn 000000-0000001'
	);
	assert.equal(r.counts.get('ipv4'), 3);
	assert.equal(r.map.get('10.0.0.1').count, 2);
	const tag = R.redact(t, opts({ style: 'tag' }));
	assert.match(tag.text, /^a \[IP1\] b \[IP2\] c \[IP1\]\n\[이메일1\] \[이메일1\] \[이메일2\]\n\[전화번호1\] \[전화번호1\] card \[카드번호1\]/);
});

it('비밀 값은 키 이름을 남기고 값만', () => {
	const t = 'spring.datasource.password=P@ss\n{"accessToken": "tok-1", "refresh_token":"tok-2"}\nAuthorization: Basic dXNlcjpwYXNz\npostgres://app:pw1@db:5432/x\n-----BEGIN PRIVATE KEY-----\nMIIEv\nabc\n-----END PRIVATE KEY-----';
	const r = R.redact(t, opts());
	assert.equal(
		r.text,
		'spring.datasource.password=****1\n{"accessToken": "****2", "refresh_token":"****3"}\nAuthorization: Basic ****4\npostgres://app:****5@db:5432/x\n-----BEGIN PRIVATE KEY-----\n(가림 1)\n-----END PRIVATE KEY-----'
	);
});

it('비밀 값은 찾은 곳이 달라도 같은 값이면 같은 가짜 값', () => {
	const r = R.redact('url=postgres://app:Pw-1@db/x\npassword=Pw-1\nCookie: SID=abc; theme=dark', opts());
	assert.equal(r.text, 'url=postgres://app:****1@db/x\npassword=****1\nCookie: SID=****2; theme=****3');
});

it('직접 넣은 말·도메인 남기기', () => {
	const t = 'Acme 서버 acme-prod-01 에서 api.acme.co.kr 호출, ACME 팀';
	const r = R.redact(t, opts({ custom: ['acme-prod-01', 'Acme'], kinds: new Set([...R.defaultKinds(), 'domain']), keepDomains: [] }));
	assert.equal(r.text, '[가림1] 서버 [가림2] 에서 host1.example 호출, [가림1] 팀');
	const keep = R.redact(t, opts({ kinds: new Set(['domain']), keepDomains: ['acme.co.kr'] }));
	assert.equal(keep.text, t);
});

it('실제 고정 자료 로그: 사설 IP·홈 경로를 가리고 클래스 이름은 둔다', () => {
	const F = new URL('../fixtures/', import.meta.url).pathname;
	const files = fs.readdirSync(F + 'spring').filter((f) => f.endsWith('.txt')).slice(0, 40);
	assert.ok(files.length);
	for (const f of files) {
		const t = fs.readFileSync(F + 'spring/' + f, 'utf8');
		const r = R.redact(t, opts());
		// 남은 IPv4 는 문서용 대역·루프백뿐
		for (const m of r.text.matchAll(/\b\d{1,3}(\.\d{1,3}){3}\b/g)) {
			if (/Java\s*$/.test(r.text.slice(Math.max(0, m.index - 6), m.index))) continue; // 'using Java 21.0.13.1' 은 버전
			assert.match(m[0], /^(192\.0\.2|198\.51\.100|203\.0\.113|127\.0\.0|0\.0\.0|255\.)/, `${f}: ${m[0]}`);
		}
		assert.ok(!r.hits.some((h) => h.kind === 'ipv4' && /^21\.0\./.test(h.value)), f);
		assert.ok(!/\/(home|Users)\/(?!user\d)[^/\s]+\//.test(r.text), f);
		assert.ok(!r.hits.some((h) => h.kind === 'card' || h.kind === 'rrn'), `${f}: ${r.hits.filter((h) => h.kind === 'card' || h.kind === 'rrn').map((h) => h.value)}`);
		// 줄 수는 그대로
		assert.equal(r.text.split('\n').length, t.split('\n').length);
	}
});

it('Luhn·주민번호 모양', () => {
	assert.ok(R.luhn('4111111111111111'));
	assert.ok(!R.luhn('4111111111111112'));
	assert.ok(R.rrnShape('900101-1234567'));
	assert.ok(!R.rrnShape('901301-1234567'));
	assert.ok(!R.rrnShape('900101-9234567'));
});
