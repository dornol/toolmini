import { it } from 'vitest';
// deps.ts 단위 테스트. 실제 Gradle 9.9·Maven 3.9 출력(../fixtures/deps, make.sh 로 다시 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../../src/lib/deps.ts';
const D = new URL('../fixtures/deps/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(D + f, 'utf8');
const A = (f, name) => {
	const p = P.parse(read(f));
	const i = name ? p.trees.findIndex((t) => t.name === name) : P.defaultTree(p);
	return P.analyze(p.trees[i], p.tool);
};
const titles = (a) => a.findings.map((f) => f.title);
const conflict = (a, k) => a.conflicts.find((c) => c.key === k);
const t = (name, fn) => it(name, fn);

t('버전 비교', () => {
	const c = P.compareVersions;
	assert.ok(c('2.21.4', '2.15.0') > 0);
	assert.ok(c('33.1.0-jre', '31.1-jre') > 0);
	assert.ok(c('6.6.53.Final', '6.6.6.Final') > 0);
	assert.ok(c('1.0.0-RC1', '1.0.0') < 0);
	assert.ok(c('1.0.0-M2', '1.0.0-RC1') < 0);
	assert.ok(c('1.0-SNAPSHOT', '1.0') < 0);
	assert.equal(c('2.21', '2.21.0'), 0);
	assert.ok(c('9999.0-empty-to-avoid-conflict-with-guava', '1.0') > 0);
});

t('Gradle: 구성·깊이·화살표·(*)·(c)', () => {
	const p = P.parse(read('gradle-all.txt'));
	assert.equal(p.tool, 'gradle');
	assert.deepEqual(p.trees.map((t) => t.name), ['compileClasspath', 'implementation', 'productionRuntimeClasspath', 'runtimeClasspath', 'runtimeOnly', 'testCompileClasspath', 'testRuntimeClasspath']);
	assert.equal(p.trees[P.defaultTree(p)].name, 'runtimeClasspath');
	const tree = P.parse(read('gradle-runtime.txt')).trees[0];
	assert.equal(tree.name, 'runtimeClasspath');
	assert.equal(tree.desc, "Runtime classpath of source set 'main'.");
	const web = tree.deps[0];
	assert.deepEqual([web.group, web.artifact, web.requested, web.version, web.depth], ['org.springframework.boot', 'spring-boot-starter-web', undefined, '3.5.16', 0]);
	assert.ok(web.children.length >= 4);
	const rep = tree.deps.find((d) => d.repeated);
	assert.ok(rep.depth > 0);
	assert.ok(tree.deps.some((d) => d.constraint));
	// 줄 번호 = 원문 줄
	assert.match(read('gradle-runtime.txt').split('\n')[web.line - 1], /spring-boot-starter-web -> 3\.5\.16/);
	// 최상위 직접 의존성 수 = 줄 앞에 들여쓰기 없는 +--- / \---
	assert.equal(tree.tops.length, read('gradle-runtime.txt').split('\n').filter((l) => /^[+\\]--- /.test(l)).length);
});

t('Gradle 충돌: 낮아진 guava·jackson-databind, 섞인 Jackson, SLF4J 둘, commons-logging, javax', () => {
	const a = A('gradle-conflicts.txt');
	assert.equal(a.boot, '3.5.16');
	assert.equal(a.spring, '6.2.19');
	const g = conflict(a, 'com.google.guava:guava');
	assert.equal(g.version, '31.1-jre');
	assert.equal(g.kind, 'major');
	assert.deepEqual(g.asks.map((x) => x.by), ['com.google.cloud:google-cloud-storage:2.40.0']);
	const j = conflict(a, 'com.fasterxml.jackson.core:jackson-databind');
	assert.equal(j.version, '2.15.0');
	assert.equal(j.kind, 'down');
	const ts = titles(a);
	assert.match(ts[0], /원한 것보다 낮은 버전으로 정해진 라이브러리 \d+개/);
	assert.ok(ts.includes('Jackson 라이브러리 버전이 섞여 있습니다'));
	assert.ok(ts.includes('SLF4J 구현이 2개 들어 있습니다'));
	assert.ok(ts.includes('commons-logging 과 spring-jcl 이 함께 있습니다'));
	assert.ok(ts.some((x) => /javax Servlet/.test(x)));
	// 충돌 없는 원래 트리에는 이것들이 없다
	const b = A('gradle-runtime.txt');
	assert.ok(!titles(b).some((x) => /SLF4J|Jackson|javax|commons-logging/.test(x)), titles(b).join('/'));
});

t('Maven: [INFO] 머리·범위·-Dverbose 의 충돌·관리 버전', () => {
	const p = P.parse(read('mvn-tree-log.txt'));
	assert.equal(p.tool, 'maven');
	assert.equal(p.trees.length, 1);
	assert.equal(p.trees[0].root, 'test:demo:jar:0.0.1');
	assert.equal(p.trees[0].project, 'demo');
	const plain = P.parse(read('mvn-tree.txt')).trees[0];
	assert.equal(plain.deps.length, p.trees[0].deps.length);
	const test = plain.deps.find((d) => d.artifact === 'spring-boot-starter-test');
	assert.equal(test.scope, 'test');
	assert.equal(test.depth, 0);
	const a = A('mvn-tree-log.txt');
	assert.ok(titles(a).includes('Maven 기본 출력에는 충돌로 빠진 버전이 보이지 않습니다'));
	const v = A('mvn-tree-verbose.txt');
	const g = conflict(v, 'com.google.guava:guava');
	assert.equal(g.version, '31.1-jre');
	assert.equal(g.asks[0].version, '33.1.0-jre');
	assert.equal(conflict(v, 'com.fasterxml.jackson.core:jackson-databind').version, '2.15.0');
	const om = v.tree.deps.find((d) => d.conflictWith && d.artifact === 'jackson-databind');
	assert.equal(om.conflictWith, '2.15.0');
	assert.equal(om.managedFrom, '2.21.4');
	assert.ok(!titles(v).includes('Maven 기본 출력에는 충돌로 빠진 버전이 보이지 않습니다'));
	assert.ok(titles(v).includes('SLF4J 구현이 2개 들어 있습니다'));
	// Maven 과 Gradle 이 같은 의존성으로 같은 결론
	assert.equal(v.libs.get('com.google.guava:guava').version, A('gradle-conflicts.txt').libs.get('com.google.guava:guava').version);
});

t('Spring Boot 4: spring-jcl 대신 commons-logging 1.3 이라 경고하지 않음', () => {
	const a = A('gradle-boot4.txt');
	assert.match(a.boot, /^4\./);
	assert.equal(a.spring.split('.')[0], '7');
	assert.ok(a.libs.has('commons-logging:commons-logging'));
	assert.ok(!titles(a).some((x) => /commons-logging/.test(x)));
});

t('어디서 들어왔나·고치기 스니펫', () => {
	const p = P.parse(read('gradle-conflicts.txt'));
	const a = P.analyze(p.trees[0], 'gradle');
	const lib = a.libs.get('org.slf4j:slf4j-simple');
	assert.equal(P.pathOf(a.tree, lib.occ[0]).length, 1);
	const fa = a.libs.get('com.google.guava:failureaccess');
	assert.ok(fa.occ.some((d) => P.pathOf(a.tree, d)[0].artifact === 'guava'));
	const sn = P.snippets(fa, a.tree, 'gradle');
	assert.ok(sn.some((s) => /exclude\(group = "com\.google\.guava", module = "failureaccess"\)/.test(s.code)));
	assert.match(sn[0].code, /implementation\("com\.google\.guava:failureaccess:1\.0\.2"\)/);
	const mv = P.snippets(fa, a.tree, 'maven');
	assert.match(mv[0].code, /<artifactId>failureaccess<\/artifactId>/);
});

t('두 트리 비교', () => {
	const d = P.diffTrees(A('gradle-runtime.txt'), A('gradle-conflicts.txt'));
	const r = (k) => d.find((x) => x.key === k);
	assert.deepEqual(r('com.fasterxml.jackson.core:jackson-databind'), { key: 'com.fasterxml.jackson.core:jackson-databind', before: '2.21.4', after: '2.15.0', kind: 'down' });
	assert.equal(r('com.google.guava:guava').kind, 'added');
	assert.equal(d[0].kind, 'down');
});

t('취약 버전·없는 트리', () => {
	const txt = `runtimeClasspath\n+--- org.apache.logging.log4j:log4j-core:2.14.1\n\\--- org.yaml:snakeyaml:1.33\n`;
	const p = P.parse(txt);
	const a = P.analyze(p.trees[0], 'gradle');
	assert.ok(titles(a).includes('알려진 취약 버전: log4j-core 2.14.1'));
	assert.ok(titles(a).includes('알려진 취약 버전: snakeyaml 1.33'));
	assert.equal(P.parse('hello').trees.length, 0);
	assert.ok(P.parse(read('gradle-insight-guava.txt')).insight);
});

it('프로젝트 머리 줄 뒤에 구성 이름 없이 트리 중간부터 붙여도 (깊이 스택을 새로) 앞 트리를 가리키지 않는다', () => {
	const lines = read('gradle-all.txt').split('\n');
	const tree = lines.slice(lines.findIndex((l) => l.startsWith('compileClasspath')) + 1).filter((l) => /^[|+\\ ]/.test(l) && l.trim());
	const deep = tree.findIndex((l) => /^\|    \|    \+--- /.test(l));
	assert.ok(deep > 0);
	// 앞 트리는 깊은 줄에서 끝나고 빈 줄 없이 (빈 줄은 스택을 비운다) 프로젝트 머리 줄이 와야 스택에 앞 트리의 id 가 남는다
	const text = ['compileClasspath', ...tree.slice(0, deep + 1), '-'.repeat(60), "Project ':sub'", '-'.repeat(60), ...tree.slice(deep, deep + 20)].join('\n');
	const p = P.parse(text);
	assert.equal(p.trees.length, 2);
	const [, sub] = p.trees;
	assert.equal(sub.deps.length, 20);
	// 부모는 모두 이 트리 안
	for (const d of sub.deps) if (d.parent !== undefined) assert.ok(d.parent < sub.deps.length && sub.deps[d.parent].children.includes(d.id));
	assert.ok(sub.tops.length >= 1);
	assert.doesNotThrow(() => P.analyze(sub, p.tool));
});
