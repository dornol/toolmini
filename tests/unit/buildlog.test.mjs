import { it } from 'vitest';
// buildlog.ts 단위 테스트. tests/fixtures/build 는 make.sh 가 Docker 안에서 Gradle 9·Maven 3.9 로 일부러 실패시킨 실제 출력.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyze, clean } from '../../src/lib/buildlog.ts';
const F = new URL('../fixtures/build/', import.meta.url).pathname;
const run = (f) => analyze(fs.readFileSync(F + f, 'utf8'));
const titles = (a) => a.findings.map((x) => x.title).join(' | ');
const causes = (a) => a.findings.flatMap((x) => x.causes).join(' | ');
const facts = (a) => a.findings.flatMap((x) => x.facts).join(' | ');

it('성공 빌드', () => {
	for (const f of ['gradle-ok.txt', 'maven-ok.txt']) {
		const a = run(f);
		assert.equal(a.outcome, 'success', f);
		assert.equal(a.findings[0].level, 'success', f);
	}
	assert.equal(run('gradle-ok.txt').info.gradle, '9.9.3');
	assert.equal(run('gradle-release.txt').info.took, '5s');
});

it('컴파일 오류: javac 와 Maven [줄,칸] 형식', () => {
	for (const f of ['gradle-compile.txt', 'maven-compile.txt']) {
		const a = run(f);
		assert.equal(a.outcome, 'fail');
		assert.deepEqual(a.compileErrors.map((e) => e.line), [7, 11], f);
		assert.match(causes(a), /cannot find symbol \(variable itemCount\)/, f);
	}
	assert.equal(run('gradle-compile.txt').failedTask, ':compileJava');
	assert.match(run('maven-compile.txt').failedTask, /maven-compiler-plugin:[\d.]+:compile/);
});

it('테스트 실패: Gradle 과 Maven', () => {
	const g = run('gradle-test.txt');
	assert.deepEqual([g.tests.total, g.tests.failed], [3, 2]);
	assert.deepEqual(g.tests.failures.map((x) => x.method).sort(), ['discountIsApplied', 'lookupMissingProduct']);
	const m = run('maven-test.txt');
	assert.deepEqual([m.tests.total, m.tests.failed, m.tests.errors], [3, 1, 1]);
	const npe = m.tests.failures.find((x) => x.method === 'lookupMissingProduct');
	assert.deepEqual([npe.kind, npe.exception, npe.at], ['error', 'java.lang.NullPointerException', 'PriceTest.java:17']);
	assert.match(causes(m), /단언 실패.*NullPointerException/);
});

it('의존성: 없는 버전, 저장소 이름 못 찾음, 사내 라이브러리', () => {
	const gr = run('gradle-resolve.txt');
	assert.match(facts(gr), /com\.example\.internal:billing-client:2\.3\.0.*guava:99\.0-jre/);
	assert.match(causes(gr), /그 버전이 저장소에 없습니다/);
	assert.match(causes(run('maven-resolve.txt')), /Maven Central 에서만 찾았습니다/);
	for (const f of ['gradle-repo.txt', 'maven-repo.txt']) assert.match(causes(run(f)), /nexus\.example\.invalid\)의 이름을 찾지 못했습니다/, f);
});

it('Java 버전: release·toolchain·Gradle 실행 JVM', () => {
	for (const f of ['gradle-release.txt', 'maven-release.txt']) assert.match(titles(run(f)), /Java 25 를 모름/, f);
	const tc = run('gradle-toolchain.txt');
	assert.match(titles(tc), /toolchain 이 Java 25 를 찾지 못함/);
	assert.doesNotMatch(titles(tc), /의존성/);
	assert.match(causes(tc), /foojay/);
	assert.match(titles(run('gradle-oldjvm.txt')), /Java 8 입니다 \(이 Gradle 은 17 이상 필요\)/);
});

it('플러그인·빌드 스크립트·pom', () => {
	assert.match(titles(run('gradle-plugin.txt')), /org\.springframework\.boot 9\.9\.9/);
	assert.match(titles(run('maven-plugin.txt')), /maven-checkstyle-plugin:9\.9\.9/);
	const ty = run('gradle-typo.txt');
	assert.match(causes(ty), /'implementaton' 는 'implementation' 의 오타/);
	assert.equal(ty.compileErrors.length, 0);
	assert.match(facts(run('maven-badpom.txt')), /11번 줄 32번째 칸/);
});

it('ANSI 색과 GitHub Actions 시각 접두어를 지움', () => {
	assert.deepEqual(clean('2026-12-13T01:02:03.4567890Z \x1b[31mBUILD FAILED\x1b[0m in 3s'), ['BUILD FAILED in 3s']);
	const a = analyze('2026-12-13T01:02:03.1Z > Task :compileJava FAILED\n2026-12-13T01:02:03.1Z \x1b[1mBUILD FAILED\x1b[m in 3s');
	assert.deepEqual([a.tool, a.outcome, a.failedTask], ['gradle', 'fail', ':compileJava']);
});
