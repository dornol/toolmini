import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze, checkKey, canonical, detectBoot, yamlLines, vIndex, MINORS } from '../../src/lib/bootupgrade.ts';

// tests/fixtures/boot/make.sh: 같은 legacy.yml 을 Boot 3.5·4.0 + spring-boot-properties-migrator 로 읽힌 보고
const F = (f) => readFileSync(new URL(`../fixtures/boot/${f}`, import.meta.url), 'utf8');
const file = (f) => ({ name: f, text: F(f) });

/** migrator 보고 → [{key, line, replacement?}] */
function migrator(text) {
	const out = [];
	let cur;
	for (const l of text.split('\n')) {
		let m;
		if ((m = /^\tKey: (\S+)/.exec(l))) out.push((cur = { key: m[1] }));
		else if ((m = /^\t\tLine: (\d+)/.exec(l))) cur.line = +m[1];
		else if ((m = /^\t\tReplacement: (\S+)/.exec(l))) cur.replacement = m[1];
	}
	return out;
}

describe('spring-boot-properties-migrator 와 같은 판정', () => {
	for (const to of ['3.5', '4.0']) {
		it(`2.7 → ${to}`, () => {
			const want = migrator(F(`migrator-${to}.txt`));
			expect(want.length).toBeGreaterThan(6);
			const r = analyze([file('legacy.yml')], '2.7', to);
			for (const w of want) {
				const got = r.issues.find((i) => i.subject === w.key);
				expect(got, w.key).toBeDefined();
				expect(`${w.key} L${got.line}`).toBe(`${w.key} L${w.line}`);
				expect(['error', 'warning']).toContain(got.level);
				if (w.replacement) expect(`${w.key} → ${got.replacement}`).toBe(`${w.key} → ${w.replacement}`);
			}
		});
	}
	it('migrator 가 못 보는 모듈(redis·kafka)의 키와 4.0 에서 조용히 사라진 키도 잡음', () => {
		const r = analyze([file('legacy.yml')], '2.7', '4.0');
		const by = Object.fromEntries(r.issues.map((i) => [i.subject, i]));
		expect(by['spring.redis.host'].replacement).toBe('spring.data.redis.host');
		expect(by['spring.kafka.streams.cache-max-size-buffering'].replacement).toBe('spring.kafka.streams.state-store-cache-max-size');
		expect(by['spring.codec.max-in-memory-size']).toMatchObject({ level: 'error', replacement: 'spring.http.codecs.max-in-memory-size', at: '4.0' });
		expect(by['management.tracing.enabled'].replacement).toBe('management.tracing.export.enabled');
		expect(by['server.servlett.context-path'].kind).toBe('key-unknown');
		expect(by['logging.level.com.example']).toBeUndefined();
		expect(by['spring.jpa.properties.hibernate.dialect=org.hibernate.dialect.MySQL8Dialect'].replacement).toBe('org.hibernate.dialect.MySQLDialect');
		expect(r.notes.map((n) => n.at)).toEqual(['3.0', '4.0']);
	});
	it('고친 yml', () => {
		const out = analyze([file('legacy.yml')], '2.7', '4.0').files[0];
		expect(out.rewritten).toMatch(/^ {2}data:\n {4}redis:\n {6}host: localhost/m);
		expect(out.rewritten).toMatch(/json:\n\s+read:\n\s+allow-comments: true/);
		expect(out.rewritten).not.toMatch(/use-new-id-generator-mappings|max-http-header-size:|throw-exception-if-no-handler-found/);
		expect(out.rewritten).toMatch(/dialect: org\.hibernate\.dialect\.MySQLDialect/);
		expect(out.dropped).toBe(2);
	});
	it('3.5 → 4.0 만 올릴 때', () => {
		const r = analyze([file('legacy.yml')], '3.5', '4.0');
		expect(r.issues.find((i) => i.subject === 'spring.redis.host').detail).toMatch(/지금 버전\(3\.5\)에서도 이미/);
		expect(r.issues.find((i) => i.subject.startsWith('spring.jpa.properties.hibernate.dialect'))).toBeUndefined();
		expect(r.notes.map((n) => n.at)).toEqual(['4.0']);
	});
});

describe('properties', () => {
	it('느슨한 바인딩, 고친 파일, 오타', () => {
		const text = '# c\nspring.redis.host=localhost\nspring.jpa.hibernate.useNewIdGeneratorMappings=false\nspring.datasource.urll=jdbc:x\nserver.port=8080\n';
		const r = analyze([{ name: 'application.properties', text }], '2.7', '3.5');
		const by = Object.fromEntries(r.issues.map((i) => [i.subject, i]));
		expect(by['spring.redis.host'].line).toBe(2);
		expect(by['spring.jpa.hibernate.useNewIdGeneratorMappings'].kind).toBe('key-removed');
		expect(by['spring.datasource.urll'].replacement).toBe('spring.datasource.url');
		expect(by['server.port']).toBeUndefined();
		expect(r.files[0].rewritten).toBe('# c\nspring.data.redis.host=localhost\n# (Boot 3.5 에서 없어진 키) spring.jpa.hibernate.useNewIdGeneratorMappings=false\nspring.datasource.urll=jdbc:x\nserver.port=8080\n');
		expect(canonical('spring.jpa.showSql')).toBe('spring.jpa.show-sql');
	});
	it('deprecated 는 경고', () => {
		expect(checkKey('spring.codec.max-in-memory-size', vIndex('3.0'), vIndex('3.5'))).toMatchObject({ level: 'warning', kind: 'key-deprecated' });
		expect(checkKey('spring.cloud.gateway.routes[0].id', 0, vIndex('4.0'))).toBeUndefined();
		expect(checkKey('myapp.feature', 0, vIndex('4.0'))).toBeUndefined();
	});
	it('yml 줄 번호: 목록·점 키·문서 구분', () => {
		const m = yamlLines('a:\n  b: 1\n  list:\n    - x: 1\n      y: 2\n    - x: 3\n---\nspring.redis.host: h\n');
		expect(m.get('a.b')).toBe(2);
		expect(m.get('a.list[0].y')).toBe(5);
		expect(m.get('a.list[1].x')).toBe(6);
		expect(m.get('spring.redis.host')).toBe(8);
	});
});

describe('코드·빌드', () => {
	const r = analyze([file('LegacyConfig.java'), file('pom.xml'), file('spring.factories')], '', '4.0');
	const at = (f, line) => r.issues.filter((i) => i.file === f && i.line === line).map((i) => i.kind + (i.replacement ? ' ' + i.replacement : ''));
	it('pom 에서 지금 버전을 읽음', () => {
		expect(r.detected).toEqual({ version: '2.7.18', file: 'pom.xml' });
		expect(detectBoot('plugins {\n  id("org.springframework.boot") version "3.5.16"\n}')).toBe('3.5.16');
		expect(detectBoot("id 'org.springframework.boot' version '3.2.1'")).toBe('3.2.1');
	});
	it('javax → jakarta (JDK·JSR-305 는 그대로)', () => {
		expect(at('LegacyConfig.java', 4)).toEqual(['jakarta jakarta.annotation.PostConstruct']);
		expect(at('LegacyConfig.java', 5)).toEqual([]);
		expect(at('LegacyConfig.java', 8)).toEqual([]);
		expect(at('LegacyConfig.java', 7)).toEqual(['jakarta jakarta.servlet.http.HttpServletRequest']);
	});
	it('Boot 4 클래스 이동·삭제 (jar 클래스 목록 기준)', () => {
		expect(at('LegacyConfig.java', 12)).toEqual(['class-moved org.springframework.boot.persistence.autoconfigure.EntityScan']);
		expect(at('LegacyConfig.java', 13)).toEqual(['class-moved org.springframework.boot.restclient.RestTemplateBuilder']);
		expect(at('LegacyConfig.java', 14)).toEqual(['class-removed']);
	});
	it('Security·Spring API (javap 로 확인)', () => {
		expect(at('LegacyConfig.java', 22)).toEqual(['api']);
		expect(at('LegacyConfig.java', 26)).toEqual(['api authorizeHttpRequests']);
		expect(at('LegacyConfig.java', 27)).toEqual(['api requestMatchers']);
		expect(at('LegacyConfig.java', 29)).toEqual(['api']);
		expect(at('LegacyConfig.java', 34)).toEqual(['api getStatusCode().value()']);
		expect(r.issues.find((i) => i.line === 20 && i.file === 'LegacyConfig.java').level).toBe('warning');
	});
	it('빌드: Java 버전, 스타터, spring.factories', () => {
		expect(at('pom.xml', 14)).toEqual(['java 17']);
		expect(at('pom.xml', 19)).toEqual(['starter spring-boot-starter-webmvc']);
		expect(at('pom.xml', 23)).toEqual(['starter spring-boot-starter-aspectj']);
		expect(at('spring.factories', 2)).toEqual(['factories']);
	});
	it('3.x 에 머물면 Security 7 항목은 경고로만', () => {
		const r3 = analyze([file('LegacyConfig.java')], '3.0', '3.5');
		const auth = r3.issues.find((i) => i.line === 26);
		expect(auth.level).toBe('warning');
		expect(auth.detail).toMatch(/Boot 4\.0 에서 없어집니다/);
		expect(r3.issues.some((i) => i.kind === 'jakarta')).toBe(false);
		expect(MINORS.at(-1)).toMatch(/^4\./);
	});
});
