import { it } from 'vitest';
// springlog.ts 단위 테스트. 실제 Spring Boot 3.5·4.0 앱을 상황별로 띄운 출력(../fixtures/spring, make.sh 로 다시 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as S from '../../src/lib/springlog.ts';
const D = new URL('../fixtures/spring/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(D + f, 'utf8');
const A = (f) => S.analyze(read(f));
const st = (a) => a.stages.map((s) => s.status[0]).join('');
const first = (a) => a.findings[0];
const t = (name, fn) => it(name, fn);

t('모든 출력이 판정되고, 성공이 아닌 것은 실패 단계와 문제 진단이 있음', () => {
	const files = fs.readdirSync(D).filter((f) => f.endsWith('.txt'));
	assert.ok(files.length >= 25, String(files.length));
	for (const f of files) {
		const a = A(f);
		assert.equal(S.splitRuns(read(f)).length, 1, f);
		if (/-ok|-slow/.test(f)) {
			assert.equal(a.outcome, 'success', f);
			continue;
		}
		assert.equal(a.outcome, 'fail', f);
		assert.ok(a.where, f);
		assert.equal(first(a).level, 'error', f);
		assert.doesNotMatch(first(a).title, /^시작 실패/, `${f}: 분류하지 못함 → ${first(a).title}`);
	}
});

t('성공: 버전·프로필·포트·시간', () => {
	const a = A('boot3-ok.txt');
	assert.equal(st(a), 'oooooooo');
	assert.equal(a.info.boot, '3.5.16');
	assert.equal(a.info.java, '21.0.13.1');
	assert.equal(a.info.mainClass, 'DemoApplication');
	assert.equal(a.info.mainPackage, 'test.app');
	assert.deepEqual(a.info.ports, ['8080']);
	assert.equal(a.info.webServer, 'Apache Tomcat/10.1.55');
	assert.equal(a.info.startedIn, 2.071);
	assert.equal(a.info.processFor, 2.327);
	assert.equal(a.info.db, 'jdbc:h2:mem:demo');
	assert.equal(a.info.app, 'demo');
	assert.equal(a.info.defaultProfile, true);
	assert.match(a.findings.map((f) => f.title).join('/'), /활성 프로필 없이/);
	const b4 = A('boot4-ok.txt');
	assert.equal(b4.outcome, 'success');
	assert.match(b4.info.boot, /^4\.0\./);
	assert.match(b4.info.webServer, /Tomcat\/11/);
});

t('느린 시작: main 스레드에서 오래 걸린 곳을 찾음', () => {
	const a = A('boot3-slow.txt');
	assert.ok(a.gaps[0].ms >= 2400, String(a.gaps[0].ms));
	assert.deepEqual(a.info.profiles, ['slow']);
});

t('Java 버전: class 파일 버전을 Java 이름으로', () => {
	const a = A('boot3-classversion.txt');
	assert.equal(a.where, 'jvm');
	assert.equal(first(a).title, '실행한 Java(Java 8)가 너무 낮습니다: Java 17 이상이 필요합니다');
	assert.match(first(a).causes[0], /Spring Boot 3\.x 이상은 Java 17/);
	assert.equal(first(a).link.slug, 'jar');
});

t('설정: 파일 없음·YAML 문법·값 없음·바인딩·검증', () => {
	let a = A('boot3-configimport.txt');
	assert.equal(a.where, 'config');
	assert.match(first(a).facts[0], /file:\/config\/secret\.yml/);
	assert.equal(a.info.format, 'logback 기본 형식');
	a = A('boot3-badyaml.txt');
	assert.equal(first(a).title, 'YAML 설정 파일 문법 오류');
	assert.match(first(a).facts.join(' '), /4번 줄 4번째 칸/);
	a = A('boot3-placeholder.txt');
	assert.equal(a.where, 'config');
	assert.match(first(a).title, /'app\.api\.secret'/);
	assert.match(first(a).causes.join(' '), /APP_API_SECRET/);
	assert.deepEqual(a.info.profiles, ['placeholder']);
	a = A('boot3-bind.txt');
	assert.equal(first(a).title, '설정 값 바인딩 실패: app.upload.max-files');
	assert.ok(first(a).facts.includes('값: "abc"'));
	assert.match(first(a).causes[0], /Integer/);
	a = A('boot3-validation.txt');
	assert.equal(first(a).title, '설정 값 바인딩 실패: app.upload.dir');
	assert.match(first(a).causes[0], /@Validated/);
});

t('빈: 없음·둘 이상·순환·이름 중복 (Boot 3·4)', () => {
	for (const v of ['boot3', 'boot4']) {
		let a = A(`${v}-missingbean.txt`);
		assert.equal(st(a), 'ooooofuu', v);
		assert.equal(first(a).title, '필요한 빈이 없습니다: Scenarios$MailSender');
		assert.match(first(a).facts[0], /NoticeService 생성자 1번째 파라미터가 test\.app\.Scenarios\$MailSender 타입 빈을 원하는데 없음/);
		assert.match(first(a).causes.join(' '), /@Component·@Service/);
		a = A(`${v}-twobeans.txt`);
		assert.match(first(a).title, /같은 타입 빈이 2개/);
		assert.match(first(a).facts[0], /scenarios\.KakaoGateway, scenarios\.TossGateway/);
		assert.match(first(a).causes.join(' '), /-parameters/);
		a = A(`${v}-cycle.txt`);
		assert.equal(first(a).title, '빈 순환 참조: scenarios.TeamService → scenarios.UserService → scenarios.TeamService');
		assert.match(first(a).facts[1], /Scenarios\$TeamService\.class/);
	}
	const a = A('boot3-override.txt');
	assert.equal(a.where, 'define');
	assert.match(first(a).title, /'appClock'/);
	assert.match(first(a).facts[0], /ClockConfigB/);
	// Boot 2.x 형식 줄도 같게 읽음
	const o = A('boot3-oldpattern.txt');
	assert.equal(o.info.format, 'Spring Boot 2.x 기본 형식');
	assert.equal(first(o).title, '필요한 빈이 없습니다: Scenarios$MailSender');
	assert.equal(o.lines.find((l) => l.level === 'WARN').thread, 'main');
});

t('DB: url 없음·연결 거부·로그인 실패·DB 없음·스키마 검증', () => {
	let a = A('boot3-nodatasource.txt');
	assert.equal(a.where, 'data');
	assert.match(first(a).title, /spring\.datasource\.url 이 없습니다/);
	assert.match(first(a).causes[0], /프로필/);
	a = A('boot3-dbrefused.txt');
	assert.equal(first(a).title, 'DB 서버에 연결하지 못했습니다');
	assert.ok(first(a).facts.includes('접속하려던 곳: db.example.test:5433'));
	assert.equal(first(a).checks[0].cmd, 'nc -vz db.example.test 5433');
	for (const v of ['boot3', 'boot4']) {
		a = A(`${v}-dbauth.txt`);
		assert.equal(first(a).title, '데이터베이스 로그인 실패 (PostgreSQL)', v);
		assert.match(first(a).facts[0], /password authentication failed for user "app"/);
	}
	a = A('boot3-dbmissing.txt');
	assert.equal(first(a).title, "데이터베이스 'shop' 가 없습니다");
	a = A('boot3-ddlvalidate.txt');
	assert.match(first(a).title, /ddl-auto=validate/);
	assert.match(first(a).causes[0], /테이블 item/);
});

t('웹 서버: 포트 충돌·키스토어', () => {
	let a = A('boot3-port.txt');
	assert.equal(st(a), 'oooooofu');
	assert.equal(first(a).title, '포트 8080 를 이미 다른 프로세스가 쓰고 있습니다');
	assert.ok(first(a).checks.some((c) => c.cmd === 'lsof -nP -iTCP:8080 -sTCP:LISTEN'));
	a = A('boot3-ssl.txt');
	assert.equal(a.where, 'webinit');
	assert.equal(first(a).link.slug, 'keystore');
	assert.match(first(a).facts.join(' '), /keystore\.p12/);
});

t('FailureAnalyzer 블록과 원인 사슬', () => {
	const a = A('boot3-missingbean.txt');
	assert.match(a.report.description, /^Parameter 0 of constructor/);
	assert.match(a.report.action, /^Consider defining a bean/);
	assert.ok(a.lines[a.report.line - 1].key);
	const c = A('boot3-dbrefused.txt');
	assert.ok(c.exception);
});

t('로그가 중간에 끝남: 마지막 단계 다음에서 멈춤', () => {
	const ls = read('boot3-ok.txt').split('\n');
	const cut = ls.slice(0, ls.findIndex((l) => l.includes('HikariPool-1 - Starting'))+ 1).join('\n');
	const a = S.analyze(cut);
	assert.equal(a.outcome, 'stopped');
	assert.equal(a.where, 'beans');
	assert.match(first(a).title, /로그가 끝남/);
});

t('docker compose 접두어·kubectl --timestamps·구조화 로그(JSON)', () => {
	const src = read('boot3-port.txt');
	const compose = src.split('\n').map((l) => `app-1  | ${l}`).join('\n');
	assert.equal(first(S.analyze(compose)).title, '포트 8080 를 이미 다른 프로세스가 쓰고 있습니다');
	const kube = src.split('\n').map((l) => `2026-12-12T09:17:33.123456789Z ${l}`).join('\n');
	assert.equal(S.analyze(kube).info.boot, '3.5.16');
	// logstash 형식: 원본의 머리 있는 줄을 JSON 한 줄로, 이어지는 줄은 message 에 붙임
	const out = [];
	for (const l of read('boot3-dbauth.txt').split('\n')) {
		const m = /^(\S+)\s+(\w+) \d+ --- \[demo\] \[\s*([^\]]+)\] (\S+)\s+: (.*)$/.exec(l);
		if (m) out.push({ '@timestamp': m[1], level: m[2], thread_name: m[3], logger_name: m[4], message: m[5] });
		else if (out.length) out.at(-1).message += '\n' + l;
	}
	const a = S.analyze(out.map((o) => JSON.stringify(o)).join('\n'));
	assert.equal(a.info.format, '구조화 로그 (JSON)');
	assert.equal(first(a).title, '데이터베이스 로그인 실패 (PostgreSQL)');
	assert.equal(a.info.startedIn, undefined);
});

t('여러 번 시작한 로그를 나눔', () => {
	const runs = S.splitRuns(read('boot3-ok.txt') + '\n' + read('boot3-port.txt'));
	assert.equal(runs.length, 2);
	assert.equal(S.analyze(runs[0]).outcome, 'success');
	assert.equal(S.analyze(runs[1]).outcome, 'fail');
	assert.match(runs[1], /^\n  \.   ____/);
});

t('/actuator/startup JSON: 빈별 자기 시간', () => {
	const txt = read('boot3-startup.json');
	assert.ok(S.looksLikeStartupJson(txt));
	assert.ok(!S.looksLikeStartupJson(read('boot3-ok.txt')));
	const r = S.parseStartup(txt);
	assert.equal(r.steps.length, 464);
	assert.equal(r.boot, "3.5.16");
	assert.equal(r.beans[0].name, 'scenarios.CacheWarmer');
	assert.ok(r.beans[0].self >= 2400);
	assert.equal(r.beans[1].name, 'scenarios.ReportLoader');
	// 자기 시간은 전체 시간보다 클 수 없다
	for (const b of r.beans) assert.ok(b.self <= b.ms + 0.001, b.name);
	assert.ok(r.total > 4000);
});

t('가리기: DB 호스트·계정·IP', () => {
	const txt = read('boot3-dbrefused.txt') + '\nFATAL: password authentication failed for user "app"\nconnect to 10.1.2.3 failed';
	const mk = S.makeMasker(txt);
	const out = mk(txt);
	assert.doesNotMatch(out, /db\.example\.test|10\.1\.2\.3|user "app"/);
	assert.match(out, /host1\.example/);
});

t('DB 설정·접속 문제는 Spring 설정 도우미로 이어 준다', () => {
	for (const f of ['boot3-nodatasource.txt', 'boot3-dbrefused.txt', 'boot3-dbmissing.txt']) {
		const x = A(f).findings.find((y) => y.stage === 'data');
		assert.equal(x?.link?.slug, 'spring-config', f);
	}
});
