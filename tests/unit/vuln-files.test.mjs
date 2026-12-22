// vuln-files.ts (프로젝트 파일 읽기) · vuln.ts 의 CVE 번호 찾아보기 · detect.ts 의 취약점 검사 추천. 파일 내용은 시험용으로 만든 것
import { it } from 'vitest';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as F from '../../src/lib/vuln-files.ts';
import * as V from '../../src/lib/vuln.ts';
import { detect } from '../../src/lib/detect.ts';
import { fakeFetch, NOW } from '../fixtures/vuln/fake.mjs';
import { checkLocksDir } from '../fixtures/vuln/locks/check.mjs';

const ok = (list) => list.filter((e) => !('error' in e)).map((e) => ('product' in e ? `product:${e.product}@${e.version}#${e.line}` : `${e.eco}:${e.name}@${e.version}#${e.line}`));
const bad = (list) => list.filter((e) => 'error' in e).map((e) => `${e.line}:${e.input}`);

const POM = `<?xml version="1.0"?>
<project>
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>3.2.0</version>
  </parent>
  <groupId>com.example</groupId>
  <artifactId>app</artifactId>
  <version>1.4.0</version>
  <properties>
    <jackson.version>2.13.0</jackson.version>
    <snake>\${snake.base}.33</snake>
    <snake.base>1</snake.base>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-web</artifactId>
    </dependency>
    <dependency>
      <groupId>com.fasterxml.jackson.core</groupId>
      <artifactId>jackson-databind</artifactId>
      <version>\${jackson.version}</version>
    </dependency>
    <!-- <dependency><groupId>x.y</groupId><artifactId>commented</artifactId><version>1.0</version></dependency> -->
    <dependency>
      <groupId>org.yaml</groupId>
      <artifactId>snakeyaml</artifactId>
      <version>\${snake}</version>
    </dependency>
    <dependency>
      <groupId>com.example</groupId>
      <artifactId>common</artifactId>
      <version>\${project.version}</version>
    </dependency>
    <dependency>
      <groupId>x.y</groupId>
      <artifactId>unknown-prop</artifactId>
      <version>\${from.parent}</version>
    </dependency>
    <dependency>
      <groupId>x.y</groupId>
      <artifactId>ranged</artifactId>
      <version>[1.0,2.0)</version>
    </dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin>
        <artifactId>maven-shade-plugin</artifactId>
        <dependencies><dependency><groupId>p.q</groupId><artifactId>plugin-dep</artifactId><version>9.9</version></dependency></dependencies>
      </plugin>
    </plugins>
  </build>
</project>
`;

it('pom.xml: 속성(중첩)·project.version 풀기, 부모 Spring Boot, 주석·플러그인 의존성 빼기, 버전 없음·못 푼 속성·범위는 줄 번호와 이유', () => {
	const e = F.pom(POM);
	assert.deepEqual(ok(e), ['product:spring-boot@3.2.0#3', 'Maven:com.fasterxml.jackson.core:jackson-databind@2.13.0#21', 'Maven:org.yaml:snakeyaml@1.33#27', 'Maven:com.example:common@1.4.0#32']);
	assert.deepEqual(bad(e), ['17:org.springframework.boot:spring-boot-starter-web', '37:x.y:unknown-prop:${from.parent}', '42:x.y:ranged:[1.0,2.0)']);
	const errs = e.filter((x) => 'error' in x).map((x) => x.error);
	assert.match(errs[0], /버전이 없습니다 \(부모 pom·BOM·플러그인이 정함\)/);
	assert.match(errs[1], /\$\{from\.parent\} 를 풀지 못했습니다/);
	assert.match(errs[2], /버전 범위/);
});

it('build.gradle (Groovy·Kotlin DSL): 문자열·map 표기, 변수(val·def·ext·extra), platform, Boot 플러그인, 버전 없음·동적 버전·못 푼 변수', () => {
	const groovy = `plugins {
  id 'org.springframework.boot' version '3.5.0'
}
ext {
  jacksonVersion = '2.13.0'
}
def nettyVersion = "4.1.94.Final"
dependencies {
  implementation 'org.springframework.boot:spring-boot-starter-web'
  implementation "com.fasterxml.jackson.core:jackson-databind:$jacksonVersion"
  implementation "io.netty:netty-handler:\${nettyVersion}"
  runtimeOnly group: 'org.postgresql', name: 'postgresql', version: '42.2.0'
  testImplementation 'junit:junit:4.+'
  // implementation 'x.y:commented:1.0'
  implementation "x.y:from-props:$fromGradleProperties"
}
`;
	const g = F.gradle(groovy);
	assert.deepEqual(ok(g), ['product:spring-boot@3.5.0#2', 'Maven:com.fasterxml.jackson.core:jackson-databind@2.13.0#10', 'Maven:io.netty:netty-handler@4.1.94.Final#11', 'Maven:org.postgresql:postgresql@42.2.0#12']);
	assert.deepEqual(bad(g), ['9:org.springframework.boot:spring-boot-starter-web', '13:junit:junit:4.+', '15:x.y:from-props:$fromGradleProperties']);
	const kts = `plugins {
    id("org.springframework.boot") version "3.4.1"
    kotlin("jvm") version "2.0.0"
}
val log4j = "2.14.1"
extra["yaml"] = "1.33"
dependencies {
    implementation(platform("org.springframework.cloud:spring-cloud-dependencies:2023.0.0"))
    implementation("org.apache.logging.log4j:log4j-core:$log4j")
    implementation("org.yaml:snakeyaml:\${extra["yaml"]}")
    implementation(group = "com.h2database", name = "h2", version = "1.4.200")
    kapt("org.mapstruct:mapstruct-processor:1.5.5.Final")
}
`;
	assert.deepEqual(ok(F.gradle(kts)), ['product:spring-boot@3.4.1#2', 'Maven:org.springframework.cloud:spring-cloud-dependencies@2023.0.0#8', 'Maven:org.apache.logging.log4j:log4j-core@2.14.1#9', 'Maven:org.yaml:snakeyaml@1.33#10', 'Maven:com.h2database:h2@1.4.200#11', 'Maven:org.mapstruct:mapstruct-processor@1.5.5.Final#12']);
});

it('libs.versions.toml: 문자열·module·group/name, version.ref·version = { ref }·strictly, Boot 플러그인, 버전 없음', () => {
	const toml = `[versions]
jackson = "2.13.0"
netty = { strictly = "4.1.94.Final" }
boot = "3.3.0"

[libraries]
jackson-databind = { module = "com.fasterxml.jackson.core:jackson-databind", version.ref = "jackson" }
netty = { group = "io.netty", name = "netty-handler", version = { ref = "netty" } }
yaml = "org.yaml:snakeyaml:1.33"
web = { module = "org.springframework.boot:spring-boot-starter-web" } # Boot 가 정함
h2 = { module = "com.h2database:h2", version = "1.4.200" }

[plugins]
spring-boot = { id = "org.springframework.boot", version.ref = "boot" }
kotlin = { id = "org.jetbrains.kotlin.jvm", version = "2.0.0" }
`;
	const e = F.catalog(toml);
	assert.deepEqual(ok(e), ['Maven:com.fasterxml.jackson.core:jackson-databind@2.13.0#7', 'Maven:io.netty:netty-handler@4.1.94.Final#8', 'Maven:org.yaml:snakeyaml@1.33#9', 'Maven:com.h2database:h2@1.4.200#11', 'product:spring-boot@3.3.0#14']);
	assert.deepEqual(bad(e), ['10:org.springframework.boot:spring-boot-starter-web']);
});

it('requirements.txt: ==·extras·환경 표식·--hash 줄 잇기, 옵션 줄은 건너뛰고 >= 는 이유', () => {
	const req = `# 운영
requests[socks]==2.25.0 ; python_version >= "3.8"
flask==2.0.0 \\
    --hash=sha256:aaaa
-r base.txt
--index-url https://pypi.example/simple
django>=4.0
`;
	const e = F.requirements(req);
	assert.deepEqual(ok(e), ['PyPI:requests@2.25.0#2', 'PyPI:flask@2.0.0#3']);
	assert.deepEqual(bad(e), ['7:django>=4.0']);
	assert.match(e.at(-1).error, /고정 버전\(==\)이 아니라/);
});

it('go.mod (require 블록·한 줄·// indirect) · go.sum (/go.mod 줄은 하나로)', () => {
	const mod = `module example.com/app

go 1.22

require github.com/gin-gonic/gin v1.9.0

require (
	golang.org/x/net v0.17.0 // indirect
	golang.org/x/text v0.13.0
)
`;
	assert.deepEqual(ok(F.goMod(mod)), ['Go:github.com/gin-gonic/gin@v1.9.0#5', 'Go:golang.org/x/net@v0.17.0#8', 'Go:golang.org/x/text@v0.13.0#9']);
	const sum = `golang.org/x/net v0.17.0 h1:aaaa=
golang.org/x/net v0.17.0/go.mod h1:bbbb=
golang.org/x/text v0.13.0/go.mod h1:cccc=
`;
	assert.deepEqual(ok(F.goMod(sum)), ['Go:golang.org/x/net@v0.17.0#1', 'Go:golang.org/x/text@v0.13.0#3']);
});

it('Cargo.lock: crates.io 레지스트리 것만 (작업공간 크레이트·git 소스 제외)', () => {
	const lock = `version = 3

[[package]]
name = "app"
version = "0.1.0"

[[package]]
name = "tokio"
version = "1.0.0"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "abc"

[[package]]
name = "forked"
version = "0.2.0"
source = "git+https://example.com/forked#abc"
`;
	assert.deepEqual(ok(F.cargo(lock)), ['crates.io:tokio@1.0.0#7']);
});

it('yarn.lock: v1(여러 범위가 한 항목, scope) · berry(npm: 접두어, 작업공간 제외)', () => {
	const v1 = `# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.
# yarn lockfile v1


"@babel/core@^7.0.0", "@babel/core@^7.1.0":
  version "7.0.0"
  resolved "https://registry.yarnpkg.com/@babel/core/-/core-7.0.0.tgz"

lodash@^4.17.20:
  version "4.17.20"
  resolved "https://registry.yarnpkg.com/lodash/-/lodash-4.17.20.tgz"
`;
	assert.deepEqual(ok(F.yarn(v1)), ['npm:@babel/core@7.0.0#5', 'npm:lodash@4.17.20#9']);
	const berry = `__metadata:
  version: 6
  cacheKey: 8

"app@workspace:.":
  version: 0.0.0-use.local
  resolution: "app@workspace:."

"lodash@npm:^4.17.20":
  version: 4.17.20
  resolution: "lodash@npm:4.17.20"
`;
	assert.deepEqual(ok(F.yarn(berry)), ['npm:lodash@4.17.20#9']);
});

it('pnpm-lock.yaml: v5(/a/1.0.0) · v6(/a@1.0.0, scope, peer 괄호) · v9(a@1.0.0)', () => {
	const v6 = `lockfileVersion: '6.0'

dependencies:
  lodash:
    specifier: ^4.17.20
    version: 4.17.20

packages:

  /@babel/core@7.0.0:
    resolution: {integrity: sha512-x}

  /lodash@4.17.20:
    resolution: {integrity: sha512-y}

  /react-dom@18.2.0(react@18.2.0):
    resolution: {integrity: sha512-z}
`;
	assert.deepEqual(ok(F.pnpm(v6)), ['npm:@babel/core@7.0.0#10', 'npm:lodash@4.17.20#13', 'npm:react-dom@18.2.0#16']);
	const v9 = `lockfileVersion: '9.0'

packages:

  lodash@4.17.20:
    resolution: {integrity: sha512-y}

snapshots:

  lodash@4.17.20: {}
`;
	assert.deepEqual(ok(F.pnpm(v9)), ['npm:lodash@4.17.20#5']);
	const v5 = `lockfileVersion: 5.4

packages:

  /lodash/4.17.20:
    resolution: {integrity: sha512-y}
`;
	assert.deepEqual(ok(F.pnpm(v5)), ['npm:lodash@4.17.20#5']);
});

it('SBOM: CycloneDX(안쪽 components)·SPDX(externalRefs purl), purl 없는 항목·모르는 purl 은 알림', () => {
	const cdx = {
		bomFormat: 'CycloneDX',
		specVersion: '1.5',
		components: [
			{ name: 'tomcat-embed-core', version: '9.0.80', purl: 'pkg:maven/org.apache.tomcat.embed/tomcat-embed-core@9.0.80?type=jar' },
			{ name: 'outer', version: '1.0', purl: 'pkg:npm/%40scope/outer@1.0.0', components: [{ name: 'inner', purl: 'pkg:pypi/requests@2.25.0' }] },
			{ name: 'no-purl', version: '1.0' },
			{ name: 'base', purl: 'pkg:docker/library/nginx@1.24' },
			{ name: 'odd', purl: 'pkg:conan/zlib@1.2.13' }
		]
	};
	const e = F.sbom(cdx);
	assert.deepEqual(ok(e), ['Maven:org.apache.tomcat.embed:tomcat-embed-core@9.0.80#0', 'npm:@scope/outer@1.0.0#0', 'PyPI:requests@2.25.0#0']);
	assert.deepEqual(bad(e), ['0:pkg:conan/zlib@1.2.13', '0:no-purl 1.0']);
	const spdx = { spdxVersion: 'SPDX-2.3', packages: [{ name: 'lodash', versionInfo: '4.17.20', externalRefs: [{ referenceCategory: 'PACKAGE-MANAGER', referenceType: 'purl', referenceLocator: 'pkg:npm/lodash@4.17.20' }] }] };
	assert.deepEqual(ok(F.sbom(spdx)), ['npm:lodash@4.17.20#0']);
	assert.equal(F.sbom({ a: 1 }), null);
});

it('purl: 생태계별 이름 (Maven 은 g:a, npm·Go 는 경로 그대로), 버전 없으면 null', () => {
	assert.deepEqual(F.parsePurl('pkg:maven/org.yaml/snakeyaml@1.33'), { eco: 'Maven', name: 'org.yaml:snakeyaml', version: '1.33' });
	assert.deepEqual(F.parsePurl('pkg:golang/golang.org/x/net@v0.17.0'), { eco: 'Go', name: 'golang.org/x/net', version: 'v0.17.0' });
	assert.deepEqual(F.parsePurl('pkg:npm/%40babel/core@7.0.0'), { eco: 'npm', name: '@babel/core', version: '7.0.0' });
	assert.deepEqual(F.parsePurl('pkg:cargo/tokio@1.0.0'), { eco: 'crates.io', name: 'tokio', version: '1.0.0' });
	assert.equal(F.parsePurl('pkg:maven/org.yaml/snakeyaml'), null);
	assert.equal(F.parsePurl('pkg:maven/onlyone@1.0'), null);
});

it('parseInput: 파일 종류를 알아보고(이름은 화면에), 줄 입력에는 purl·CVE·GHSA 번호(정규형, 한 번씩)', () => {
	const kinds = [
		[POM, 'pom', 'pom.xml'],
		['plugins {\n  id("java")\n}\ndependencies {\n  implementation("org.yaml:snakeyaml:1.33")\n}', 'gradle', 'build.gradle'],
		['[libraries]\nyaml = "org.yaml:snakeyaml:1.33"', 'catalog', 'libs.versions.toml'],
		['requests==2.25.0\nflask>=2', 'requirements', 'requirements.txt'],
		['module example.com/app\n\nrequire golang.org/x/net v0.17.0', 'go', 'go.mod·go.sum'],
		['[[package]]\nname = "tokio"\nversion = "1.0.0"\nsource = "registry+https://x"', 'cargo', 'Cargo.lock'],
		['# yarn lockfile v1\n\nlodash@^4:\n  version "4.17.20"', 'yarn', 'yarn.lock'],
		["lockfileVersion: '9.0'\n\npackages:\n\n  lodash@4.17.20:\n    resolution: {}", 'pnpm', 'pnpm-lock.yaml'],
		[JSON.stringify({ bomFormat: 'CycloneDX', components: [{ purl: 'pkg:npm/lodash@4.17.20' }] }), 'sbom', 'SBOM']
	];
	for (const [text, kind, label] of kinds) {
		const p = V.parseInput(text);
		assert.equal(p.kind, kind, label);
		assert.equal(V.KIND_LABEL[p.kind], label);
		assert.ok(p.targets.length >= 1, label);
	}
	// 부모 Spring Boot 는 제품(Maven 패키지 + 지원 종료)으로, jackson 은 그 패키지만
	const pom = V.parseInput(POM);
	assert.equal(pom.targets[0].label, 'Spring Boot');
	assert.equal(pom.targets[0].product.eol, 'spring-boot');
	assert.equal(pom.errors.length, 3);
	const l = V.parseInput('cve-2021-44228\nCVE-2021-44228\nGHSA-JFH8-C2JP-5V3Q\npkg:maven/org.yaml/snakeyaml@1.33\npkg:maven/bad\nCVE-21-1');
	assert.deepEqual(l.ids, ['CVE-2021-44228', 'GHSA-jfh8-c2jp-5v3q']);
	assert.deepEqual(
		l.targets.map((t) => `${t.label}@${t.version}`),
		['org.yaml:snakeyaml@1.33']
	);
	assert.deepEqual(
		l.errors.map((e) => e.line),
		[5, 6]
	);
	assert.equal(V.idOf('GHSA-xxxx-xxxx-xxxx'), 'GHSA-xxxx-xxxx-xxxx');
	assert.equal(V.idOf('GHSA-abcd-xxxx-xxxx'), null);
});

it('CVE 번호 찾아보기 (가짜 API): CVE 원본 + 별칭(GitHub·Bitnami) 합치기, 범위 글, KEV·EPSS, 없는 번호', async () => {
	const log = [];
	const r = await V.lookup(fakeFetch(log), ['CVE-2099-1001', 'GHSA-0006-aaaa-0006', 'CVE-2099-0404'], { now: NOW });
	assert.deepEqual(r.notes, []);
	const [a, b, c] = r.reports;
	assert.equal(a.cve, 'CVE-2099-1001');
	assert.deepEqual(a.ids, ['CVE-2099-1001', 'GHSA-0001-aaaa-0001', 'BIT-tomcat-2099-1001']);
	assert.equal(a.summary, 'Synthetic: remote code execution through partial PUT');
	assert.equal(a.details, 'Synthetic Tomcat partial PUT issue.');
	assert.equal(a.severity, 'critical');
	assert.equal(a.score, 10);
	assert.equal(a.published, '2098-12-30');
	assert.equal(a.related, 2);
	assert.equal(a.kev.added, '2099-01-05');
	assert.equal(a.epss.score, 0.97);
	assert.deepEqual(
		a.packages.map((p) => [p.ecosystem, p.name, p.ranges.map((x) => x.text)]),
		[
			['Maven', 'org.apache.tomcat:tomcat-catalina', ['9.0.0.M1 이상 9.0.99 미만', '10.1.0-M1 이상 10.1.35 미만']],
			['Maven', 'org.apache.tomcat.embed:tomcat-embed-core', ['9.0.0.M1 이상 9.0.99 미만', '10.1.0-M1 이상 10.1.35 미만']],
			['Bitnami', 'tomcat', ['9.0.0 이상 9.0.99 미만', '10.1.0 이상 10.1.35 미만']]
		]
	);
	assert.deepEqual(
		a.refs.map((x) => x.label),
		['GHSA-0001-aaaa-0001', 'CVE-2099-1001', '공지']
	);
	// GHSA 번호로 넣어도 CVE 로 (KEV·EPSS 는 CVE 로 찾는다)
	assert.equal(b.cve, 'CVE-2099-2001');
	assert.equal(b.severity, 'high');
	assert.deepEqual(b.packages[0].ranges, [{ text: '4.17.21 미만', fixed: '4.17.21' }]);
	assert.equal(b.epss.percentile, 0.9);
	assert.equal(c.found, false);
	assert.deepEqual(c.packages, []);
	const t = V.idText(r.reports);
	assert.match(t, /^## CVE-2099-1001 \[심각 10 · KEV\] Synthetic: remote code execution through partial PUT\n- Maven org\.apache\.tomcat:tomcat-catalina: 9\.0\.0\.M1 이상 9\.0\.99 미만 \/ 10\.1\.0-M1 이상 10\.1\.35 미만\n/);
	assert.match(t, /## CVE-2099-0404: 찾지 못함/);
	// OSV 가 실패하면 throw (404 는 찾지 못함)
	await assert.rejects(V.lookup(async () => new Response('x', { status: 500 }), ['CVE-2099-1001']), /OSV 응답 500/);
});

it('범위 글: 0 부터·고친 버전 없음·마지막 영향', () => {
	assert.deepEqual(V.rangeText([{ introduced: '0' }, { fixed: '2.0' }]), [{ text: '2.0 미만', fixed: '2.0' }]);
	assert.deepEqual(V.rangeText([{ introduced: '1.0' }]), [{ text: '1.0 이상 (고친 버전 없음)' }]);
	assert.deepEqual(V.rangeText([{ introduced: '0' }]), [{ text: '모든 버전 (고친 버전 없음)' }]);
	assert.deepEqual(V.rangeText([{ introduced: '1.0' }, { last_affected: '1.5' }]), [{ text: '1.0 이상 1.5 까지 (고친 버전 없음)' }]);
});

it('홈 추천: 취약점 번호·lock·SBOM·go.sum·Cargo.lock·requirements·이름+버전은 취약점 검사가 첫째, pom·gradle·트리는 원래 도구 다음', () => {
	const top = (t) => detect(t).map((c) => c.slug);
	assert.equal(top('CVE-2021-44228')[0], 'vuln');
	assert.equal(top('CVE-2021-44228\nGHSA-jfh8-c2jp-5v3q')[0], 'vuln');
	assert.equal(top(JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/a': { version: '1.0.0' } } }))[0], 'vuln');
	assert.equal(top(JSON.stringify({ bomFormat: 'CycloneDX', components: [] }))[0], 'vuln');
	assert.equal(top('# yarn lockfile v1\n\nlodash@^4:\n  version "4.17.20"\n')[0], 'vuln');
	assert.equal(top("lockfileVersion: '9.0'\n\npackages:\n\n  lodash@4.17.20:\n    resolution: {}\n")[0], 'vuln');
	assert.equal(top('golang.org/x/net v0.17.0 h1:a=\ngolang.org/x/net v0.17.0/go.mod h1:b=\n')[0], 'vuln');
	assert.equal(top('[[package]]\nname = "tokio"\nversion = "1.0.0"\nsource = "registry+https://x"\n')[0], 'vuln');
	assert.equal(top('requests==2.25.0\nflask==2.0.0')[0], 'vuln');
	assert.equal(top('tomcat 9.0.80\n톰캣 버전: 9.0.120\nnginx 1.24.0')[0], 'vuln');
	assert.deepEqual(top('보안 공지: CVE-2025-24813 대응 요청'), ['vuln']);
	assert.deepEqual(top(POM).slice(0, 2), ['buildconv', 'vuln']);
	assert.deepEqual(top('+--- org.yaml:snakeyaml:1.33\n\\--- com.example:a:1.0\n').slice(0, 2), ['deps', 'vuln']);
	// 버전이 없는 글·한 단어는 가로채지 않는다
	assert.ok(!top('hello world').includes('vuln'));
	assert.ok(!top('version 2').includes('vuln'));
});

const LOCKS = new URL('../fixtures/vuln/locks/', import.meta.url).pathname;
const lock = (f) => fs.readFileSync(LOCKS + f, 'utf8');

it('실제 도구가 만든 lock 파일 (Poetry·uv·Pipenv·Composer·Bundler·NuGet): 레지스트리 패키지만, 내 프로젝트는 빼고', () => {
	checkLocksDir(LOCKS);
	const py = ['certifi@2026.11.20', 'chardet@3.0.4', 'idna@2.10', 'jinja2@2.11.2', 'markupsafe@3.0.4', 'pyyaml@5.3.1', 'requests@2.25.0', 'urllib3@1.26.20'];
	const got = (f) => V.parseInput(lock(f));
	const names = (p) => p.targets.map((t) => `${t.pkgs[0].name}@${t.version}`).sort();
	for (const [f, kind] of [
		['poetry.lock', 'poetry'],
		['uv.lock', 'uv'],
		['Pipfile.lock', 'pipfile']
	]) {
		const p = got(f);
		assert.equal(p.kind, kind, f);
		assert.deepEqual(names(p), py, f);
		assert.deepEqual(p.errors, [], f);
		assert.ok(p.targets.every((t) => t.pkgs[0].ecosystem === 'PyPI'));
	}
	// uv 는 내 프로젝트(sample-app, source = { virtual = "." })도 적지만 PyPI 것이 아니다
	assert.match(lock('uv.lock'), /name = "sample-app"/);
	const c = got('composer.lock');
	assert.equal(c.kind, 'composer');
	assert.equal(c.targets.length, 12, 'packages 11 + packages-dev 1');
	assert.ok(names(c).includes('symfony/http-foundation@5.4.0'), 'v5.4.0 의 v 는 뗀다');
	assert.ok(names(c).includes('phpunit/php-timer@5.0.3'));
	const g = got('Gemfile.lock');
	assert.equal(g.kind, 'gemfile');
	assert.deepEqual(names(g), ['crass@1.0.10', 'loofah@2.25.2', 'mini_portile2@2.8.9', 'nokogiri@1.13.9', 'racc@1.8.1', 'rack@2.2.3', 'rails-html-sanitizer@1.4.3']);
	assert.ok(g.targets.every((t) => t.line > 0), 'Gemfile.lock 은 줄 번호');
	const n = got('packages.lock.json');
	assert.equal(n.kind, 'nuget');
	assert.deepEqual(names(n), ['Microsoft.NETCore.Platforms@1.1.0', 'NETStandard.Library@2.0.3', 'Newtonsoft.Json@12.0.1', 'System.Text.Encodings.Web@4.5.0'], '두 대상 프레임워크에 겹치는 것은 한 번');
	for (const [f, label] of [
		['poetry.lock', 'poetry.lock'],
		['uv.lock', 'uv.lock'],
		['Pipfile.lock', 'Pipfile.lock'],
		['composer.lock', 'composer.lock'],
		['Gemfile.lock', 'Gemfile.lock'],
		['packages.lock.json', 'packages.lock.json']
	]) {
		assert.equal(V.KIND_LABEL[got(f).kind], label);
		assert.equal(detect(lock(f))[0]?.slug, 'vuln', `홈 추천 ${f}`);
	}
});

it('lock 파일의 가장자리: git·경로·편집 설치·브랜치·플랫폼 gem·같은 솔루션 프로젝트, package-lock 과 헷갈리지 않음', () => {
	const poetry = `# This file is automatically @generated by Poetry 2.2.1 and should not be changed by hand.

[[package]]
name = "mylib"
version = "0.3.0"
description = ""
optional = false
python-versions = "*"
files = []

[package.source]
type = "git"
url = "https://example.com/mylib.git"
reference = "main"
resolved_reference = "abc"

[[package]]
name = "private-pkg"
version = "1.2.0"
optional = false
python-versions = "*"

[package.source]
type = "legacy"
url = "https://pypi.example.com/simple"
reference = "corp"

[[package]]
name = "flask"
version = "2.0.0"
optional = false
python-versions = ">=3.6"
`;
	assert.deepEqual(ok(F.readFile('poetry', poetry)), ['PyPI:private-pkg@1.2.0#17', 'PyPI:flask@2.0.0#28']);
	const uv = `version = 1
requires-python = ">=3.12"

[[package]]
name = "app"
version = "0.1.0"
source = { editable = "." }

[[package]]
name = "tool"
version = "0.2.0"
source = { git = "https://example.com/tool.git#abc" }

[[package]]
name = "flask"
version = "2.0.0"
source = { registry = "https://pypi.org/simple" }
`;
	assert.equal(F.fileKind(uv, undefined), 'uv');
	assert.deepEqual(ok(F.readFile('uv', uv)), ['PyPI:flask@2.0.0#14']);
	const pip = { _meta: { 'pipfile-spec': 6 }, default: { flask: { version: '==2.0.0' }, mylib: { git: 'https://example.com/mylib.git', ref: 'abc' } }, develop: { flask: { version: '==2.0.0' }, pytest: { version: '==7.0.0' } } };
	const pp = F.readFile('pipfile', '', pip);
	assert.deepEqual(ok(pp), ['PyPI:flask@2.0.0#0', 'PyPI:pytest@7.0.0#0']);
	assert.deepEqual(bad(pp), ['0:mylib']);
	const comp = { 'content-hash': 'x', packages: [{ name: 'a/b', version: 'v1.2.3' }, { name: 'c/d', version: 'dev-main' }, { name: 'e/f', version: '2.x-dev' }], 'packages-dev': [] };
	const cp = F.readFile('composer', '', comp);
	assert.deepEqual(ok(cp), ['Packagist:a/b@1.2.3#0']);
	assert.deepEqual(bad(cp), ['0:c/d dev-main', '0:e/f 2.x-dev']);
	const gem = `GIT
  remote: https://example.com/mygem.git
  revision: abc
  specs:
    mygem (0.1.0)

PATH
  remote: engines/local
  specs:
    local_engine (0.0.1)

GEM
  remote: https://rubygems.org/
  specs:
    nokogiri (1.16.0)
      racc (~> 1.4)
    nokogiri (1.16.0-x86_64-linux)
      racc (~> 1.4)
    nokogiri (1.16.0-arm64-darwin)
    nokogiri (1.16.0-java)
    racc (1.7.3)
    sqlite3 (1.7.0-x86_64-linux-gnu)

PLATFORMS
  ruby
  x86_64-linux

DEPENDENCIES
  mygem!
  nokogiri
`;
	const gp = F.readFile('gemfile', gem);
	assert.deepEqual(ok(gp), ['RubyGems:nokogiri@1.16.0#15', 'RubyGems:racc@1.7.3#21', 'RubyGems:sqlite3@1.7.0#22']);
	assert.deepEqual(bad(gp), ['5:mygem 0.1.0', '10:local_engine 0.0.1']);
	const net = { version: 2, dependencies: { 'net8.0': { 'Newtonsoft.Json': { type: 'Direct', resolved: '13.0.1' }, 'My.Shared': { type: 'Project' }, 'newtonsoft.json': { type: 'Transitive', resolved: '13.0.1' } } } };
	assert.equal(F.fileKind(JSON.stringify(net), net), 'nuget');
	assert.deepEqual(ok(F.readFile('nuget', '', net)), ['NuGet:Newtonsoft.Json@13.0.1#0']);
	// package-lock.json 은 lockfileVersion 이 있어야: composer 의 packages 배열·NuGet 의 dependencies 를 npm 으로 읽지 않는다
	assert.equal(V.parseInput(JSON.stringify(comp)).kind, 'composer');
	assert.equal(V.parseInput(JSON.stringify(net)).kind, 'nuget');
	assert.equal(V.parseInput(JSON.stringify({ lockfileVersion: 1, dependencies: { a: { version: '1.0.0' } } })).kind, 'npm-lock');
	// Cargo.lock 은 그대로 Cargo (poetry·uv 와 같은 [[package]] 꼴)
	assert.equal(F.fileKind('[[package]]\nname = "tokio"\nversion = "1.0.0"\nsource = "registry+https://x"', undefined), 'cargo');
});
