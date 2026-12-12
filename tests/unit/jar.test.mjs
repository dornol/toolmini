import { it } from 'vitest';
// jar.ts·zip.ts 단위 테스트. javac --release 8~25 로 만든 class, jar 도구로 만든 Multi-Release jar,
// 실제 Spring Boot 3.5 실행 jar 를 줄인 것(../fixtures/jar, make.sh 로 다시 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as J from '../../src/lib/jar.ts';
import * as Z from '../../src/lib/zip.ts';
import { javaOfMajor, isLts, minJavaForBoot } from '../../src/lib/javaver.ts';
const D = new URL('../fixtures/jar/', import.meta.url).pathname;
const bytes = (f) => new Uint8Array(fs.readFileSync(D + f));
const t = (name, fn) => it(name, fn);

t('class 버전 ↔ Java', () => {
	assert.equal(javaOfMajor(52), 'Java 8');
	assert.equal(javaOfMajor(61), 'Java 17');
	assert.equal(javaOfMajor(69), 'Java 25');
	assert.equal(javaOfMajor(49), 'Java 5');
	assert.ok(isLts(21) && isLts(25) && !isLts(22) && isLts(11) && !isLts(9));
	assert.equal(minJavaForBoot('3.5.16'), 17);
	assert.equal(minJavaForBoot('2.7.18'), 8);
});

t('class 파일: 버전·이름·상위 클래스·소스', () => {
	const want = { 8: 52, 11: 55, 17: 61, 21: 65, 25: 69 };
	for (const [r, major] of Object.entries(want)) {
		const c = J.classDetail(bytes(`hello-${r}.class`));
		assert.equal(c.major, major, r);
		assert.equal(c.name, 'Hello');
		assert.equal(c.superName, 'java.lang.Object');
		assert.equal(c.source, 'Hello.java');
		assert.deepEqual(c.access, ['public']);
		assert.equal(c.kind, 'class');
	}
	assert.equal(J.classHead(new Uint8Array([1, 2, 3, 4, 0, 0, 0, 52])), undefined);
});

t('zip: 항목 목록·저장/압축 항목 읽기', async () => {
	const b = bytes('mrjar.jar');
	assert.ok(Z.isZip(b));
	const es = Z.listEntries(b);
	const names = es.map((e) => e.name);
	assert.ok(names.includes('META-INF/MANIFEST.MF'));
	assert.ok(names.includes('META-INF/versions/17/demo/util/Strings.class'));
	const mf = await Z.readText(b, es.find((e) => e.name === 'META-INF/MANIFEST.MF'));
	assert.match(mf, /Multi-Release: true/);
	const head = await Z.readEntry(b, es.find((e) => e.name === 'demo/Main.class'), 8);
	assert.equal(head.length, 8);
	assert.throws(() => Z.listEntries(new Uint8Array(100)), /zip/);
});

t('Multi-Release jar: 기본 클래스는 Java 11, versions/17 따로, 모듈', async () => {
	const r = await J.analyzeArchive(bytes('mrjar.jar'));
	assert.equal(r.kind, 'jar');
	assert.equal(r.needMajor, 55);
	assert.deepEqual(r.multiRelease, [17]);
	assert.equal(r.manifest['Main-Class'], 'demo.Main');
	assert.equal(r.module, 'demo.util');
	assert.deepEqual(r.appClasses.sort(), ['demo/Main.class', 'demo/util/Strings.class']);
	assert.equal(r.findings[0].title, 'Java 11 이상에서 실행됩니다');
	assert.ok(!r.signed);
});

t('Spring Boot 실행 jar: 라이브러리·layers·중복 클래스·SLF4J 둘·javax', async () => {
	const r = await J.analyzeArchive(bytes('boot-trimmed.jar'));
	assert.equal(r.kind, 'boot-jar');
	assert.equal(r.boot.version, '3.5.16');
	assert.equal(r.boot.startClass, 'test.app.DemoApplication');
	assert.equal(r.libs.length, 142);
	// jarmode-tools 는 classpath.idx 에 없다 (실행 클래스패스가 아님)
	assert.equal(r.boot.classpathIdx.length, 141);
	assert.ok(r.libs.some((l) => l.artifact === 'spring-boot-jarmode-tools'));
	assert.ok(!r.boot.classpathIdx.some((x) => x.includes('jarmode')));
	assert.deepEqual(r.boot.layers.map((l) => l.name), ['dependencies', 'spring-boot-loader', 'snapshot-dependencies', 'application']);
	assert.ok(!r.signed, 'META-INF/BOOT.SF 는 서명이 아님');
	assert.ok(r.appClasses.includes('test/app/DemoApplication.class'));
	assert.ok(!r.appClasses.some((c) => c.startsWith('org/springframework/boot/loader')));
	assert.equal(r.appMax, 61);
	assert.equal(r.needMajor, 61);
	const jcl = r.libs.find((l) => l.artifact === 'spring-jcl');
	// Gradle 로 배포한 Spring jar 에는 pom.properties 가 없어 group 을 모른다
	assert.deepEqual([jcl.group, jcl.version, jcl.maxMajor], [undefined, '6.2.19', 61]);
	// 클래스를 지운 라이브러리도 pom.properties 로 이름·버전을 안다
	const hk = r.libs.find((l) => l.file === 'HikariCP-6.3.3.jar');
	assert.deepEqual([hk.group, hk.artifact, hk.version], ['com.zaxxer', 'HikariCP', '6.3.3']);
	const titles = r.findings.map((f) => f.title);
	assert.equal(titles[0], 'Java 17 이상에서 실행됩니다');
	assert.ok(titles.includes('SLF4J 구현이 2개 들어 있습니다'));
	assert.ok(titles.some((x) => /javax\.\* 클래스/.test(x)));
	assert.ok(titles.some((x) => /여러 jar 에 같은 클래스가 \d+개/.test(x)));
	const d = r.duplicates.find((x) => x.cls === 'org.apache.commons.logging.LogFactory');
	assert.deepEqual(d.libs.sort(), ['commons-logging-1.2.jar', 'spring-jcl-6.2.19.jar']);
	assert.ok(r.findings.find((f) => /^Java 17/.test(f.title)).facts.some((x) => /Spring Boot 3\.5\.16: Java 17 이상 필요/.test(x)));
});

t('오류 메시지 풀기', () => {
	const e = J.explainVersionError('java.lang.UnsupportedClassVersionError: com/example/App has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0');
	assert.deepEqual([e.need, e.have, e.cls], [65, 61, 'com.example.App']);
	assert.equal(J.explainVersionError('BUG! exception in phase \'semantic analysis\' Unsupported class file major version 69').need, 69);
	assert.equal(J.explainVersionError('error: invalid target release: 21').need, 65);
	assert.equal(J.explainVersionError('hello'), undefined);
	// 실제 Spring Boot 시작 로그의 메시지
	const log = fs.readFileSync(new URL('../fixtures/spring/boot3-classversion.txt', import.meta.url), 'utf8');
	assert.deepEqual([J.explainVersionError(log).need, J.explainVersionError(log).have], [61, 52]);
});

t('MANIFEST 이어지는 줄·파일 이름에서 버전', () => {
	const m = J.parseManifest('Manifest-Version: 1.0\nClass-Path: a.jar b.ja\n r c.jar\nMain-Class: x.Y\n');
	assert.equal(m['Class-Path'], 'a.jar b.jar c.jar');
	assert.deepEqual(J.nameVersion('commons-lang3-3.17.0.jar'), { artifact: 'commons-lang3', version: '3.17.0' });
	assert.deepEqual(J.nameVersion('hibernate-core-6.6.53.Final.jar'), { artifact: 'hibernate-core', version: '6.6.53.Final' });
	assert.deepEqual(J.nameVersion('app.jar'), { artifact: 'app' });
});
