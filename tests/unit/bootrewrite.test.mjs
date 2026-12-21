import { it } from 'vitest';
// Spring Boot 업그레이드 검사(bootupgrade.ts)를 OpenRewrite(rewrite-spring)의 UpgradeSpringBoot_3_5·4_0 레시피와 맞춘다.
// 같은 Boot 2.7 합성 프로젝트(tests/fixtures/boot 의 코드·설정)에 레시피를 돌린 patch 는 tests/fixtures/bootrewrite (make.sh·Docker 시험 bootrewrite 가 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compare, FILES } from '../fixtures/bootrewrite/compare.mjs';
import { analyze } from '../../src/lib/bootupgrade.ts';

const patch = (r) => fs.readFileSync(new URL(`../fixtures/bootrewrite/boot${r}.patch`, import.meta.url), 'utf8');

// OpenRewrite 가 바꿨는데 우리가 따로 짚지 않는 줄: 그 이유
const THEIRS_ONLY = {
	'pom.xml <version>2.7.18</version>': '올릴 버전은 사용자가 고른다 (우리는 버전을 읽어 출발점으로 씀)',
	'LegacyConfig.java import javax.annotation.Nullable;': 'jsr305 의 javax.annotation.Nullable 은 Jakarta 로 옮겨야 하는 것이 아니다 (jar 가 그대로 남는다). OpenRewrite 는 jakarta.annotation.Nullable 로 바꾼다',
	'LegacyConfig.java import org.springframework.security.config.annotation.method.configuration.EnableGlobalMethodSecurity;': '어노테이션을 쓰는 줄(@EnableGlobalMethodSecurity)에서 짚는다',
	'LegacyConfig.java protected void configure(HttpSecurity http) throws Exception {': 'throws Exception 을 지운 것 (람다 DSL 로 바꾼 뒤의 정리)',
	'LegacyConfig.java .anyRequest().authenticated()': '같은 체인의 authorizeRequests 줄에서 짚는다'
};
// 우리만 짚는 줄: OpenRewrite 가 자동으로 고치지 못하는 것
const OURS_ONLY = {
	'LegacyConfig.java import org.springframework.security.config.annotation.web.configuration.WebSecurityConfigurerAdapter;': 'WebSecurityConfigurerAdapter 는 Security 6 에 없다. OpenRewrite 는 이 클래스를 그대로 둬서 컴파일이 깨진다',
	'LegacyConfig.java public class LegacyConfig extends WebSecurityConfigurerAdapter {': '위와 같음',
	'LegacyConfig.java return r.getStatusCodeValue();': 'Spring 7 에서 없어지고 6 에서 deprecated. OpenRewrite 는 바꾸지 않는다',
	'application.yml context-path: /app': '오타(servlett) 같은 모르는 키. 레시피는 아는 키만 옮긴다',
	'spring.factories org.springframework.boot.autoconfigure.EnableAutoConfiguration=\\': 'OpenRewrite 는 AutoConfiguration.imports 를 새로 만들고 spring.factories 는 남긴다 (둘 다 같은 일을 짚음)',
	'application.yml charset: UTF-8': 'OpenRewrite 도 server.servlet.encoding → spring.servlet.encoding 으로 옮기지만, 줄은 그대로 두고 부모 키를 옮겨 patch 에 바뀐 줄로 안 나온다'
};
// YAML 의 부모 키 줄(redis:, metrics:, …)은 OpenRewrite 가 키를 옮기며 지운 것: 자식 키 줄에서 짚는다
const yamlParent = (x) => x.file === 'application.yml' && /^[\w-]+:$/.test(x.text);

for (const [r, to] of [
	['3_5', '3.5'],
	['4_0', '4.0']
]) {
	it(`Boot 2.7 → ${to}: OpenRewrite 가 바꾼 줄은 모두 우리도 짚고, 다른 것은 이유가 있다`, () => {
		const { rows, created } = compare(patch(r), to);
		const key = (x) => `${x.file} ${x.text}`;
		const theirsOnly = rows.filter((x) => x.openrewrite && !x.ours.length && !yamlParent(x)).map(key);
		const oursOnly = rows.filter((x) => !x.openrewrite && x.ours.length).map(key);
		assert.deepEqual(theirsOnly.filter((k) => !THEIRS_ONLY[k]), [], 'OpenRewrite 만 바꾼 줄');
		assert.deepEqual(oursOnly.filter((k) => !OURS_ONLY[k]), [], '우리만 짚은 줄');
		assert.ok(rows.filter((x) => x.openrewrite && x.ours.length).length >= (to === '3.5' ? 20 : 30));
		// 둘 다 자동 설정 등록을 AutoConfiguration.imports 로 옮기라고 한다
		assert.deepEqual(created, ['src/main/resources/META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports']);
	});
}

it('바꿀 값이 OpenRewrite 결과와 같다 (jakarta import, 키 이름, 스타터, 클래스 이동)', () => {
	const r4 = patch('4_0');
	const added = new Set(r4.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1).trim()));
	const res = analyze(FILES.map(({ name, text }) => ({ name, text })), '2.7', '4.0');
	const want = (s) => assert.ok([...added].some((l) => l.includes(s)), s);
	// aop 스타터: 우리는 spring-boot-starter-aspectj(4.0 BOM 에 있음)를 권하고, OpenRewrite 는 @Aspect 가 없는 이 프로젝트에서 그냥 뺀다
	assert.ok(!r4.includes('spring-boot-starter-aspectj'));
	for (const i of res.issues.filter((x) => x.kind === 'jakarta' || x.kind === 'class-moved' || x.kind === 'starter')) if (i.replacement && i.replacement !== 'spring-boot-starter-aspectj') want(i.replacement);
	// 클래스 이동: OpenRewrite 가 넣은 restclient 스타터를 우리도 안내한다
	const rtb = res.issues.find((x) => x.subject.endsWith('RestTemplateBuilder'));
	assert.match(rtb.detail, /spring-boot-starter-restclient/);
	assert.ok(added.has('<artifactId>spring-boot-starter-restclient</artifactId>'));
	const es = res.issues.find((x) => x.subject.endsWith('EntityScan'));
	assert.match(es.detail, /spring-boot-persistence/);
});
