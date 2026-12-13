import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { pomToGradle, gradleToPom, propToVar, varToProp, detectBuildKind } from '../../src/lib/buildconv.ts';

// 아래 두 자료와 그 왕복 결과는 실제 Maven 3.9·Gradle 9.9 로 풀어 compile·runtime·test 클래스패스가 같은지 확인했다.
// (차이: Maven 은 가까운 버전, Gradle 은 높은 버전을 고르는 충돌 해결 차이, Initializr 모양의 optional·developmentOnly)
const fx = (f) => readFileSync(new URL('../fixtures/buildconv/' + f, import.meta.url), 'utf8');
const file = (r, n) => r.files.find((f) => f.name === n).code;

describe('pom.xml → build.gradle.kts (Spring Boot·Java)', () => {
	const r = pomToGradle(fx('java-boot/pom.xml'));
	const g = file(r, 'build.gradle.kts');
	test('plugins·좌표·자바 버전', () => {
		expect(g).toMatch(/^plugins \{\n\tjava\n\tid\("org\.springframework\.boot"\) version "3\.5\.16"\n\tid\("io\.spring\.dependency-management"\) version "1\.1\.7"\n\tjacoco\n\}/);
		expect(g).toContain('group = "com.example"\nversion = "0.0.1-SNAPSHOT"\ndescription = "Shop API & admin"');
		expect(g).toContain('languageVersion = JavaLanguageVersion.of(21)');
		expect(file(r, 'settings.gradle.kts')).toBe('rootProject.name = "shop-api"\n');
	});
	test('scope → configuration, 어노테이션 프로세서, exclusion', () => {
		const deps = /dependencies \{\n([\s\S]*?)\n\}/.exec(g)[1];
		expect(deps).toBe(
			[
				'\timplementation("org.springframework.boot:spring-boot-starter-web") {',
				'\t\texclude(group = "org.springframework.boot", module = "spring-boot-starter-tomcat")',
				'\t}',
				'\timplementation("org.springframework.boot:spring-boot-starter-undertow")',
				'\timplementation("org.springframework.boot:spring-boot-starter-data-jpa")',
				'\timplementation("org.springframework.boot:spring-boot-starter-validation")',
				'\timplementation("org.springframework.cloud:spring-cloud-starter-openfeign")',
				'\timplementation("org.flywaydb:flyway-core")',
				'\timplementation("io.jsonwebtoken:jjwt-api:$jjwtVersion")',
				'\timplementation("org.mapstruct:mapstruct:$mapstructVersion")',
				'\tcompileOnly("org.projectlombok:lombok")',
				'\tdevelopmentOnly("org.springframework.boot:spring-boot-devtools")',
				'\truntimeOnly("io.jsonwebtoken:jjwt-impl:$jjwtVersion")',
				'\truntimeOnly("io.jsonwebtoken:jjwt-jackson:$jjwtVersion")',
				'\truntimeOnly("org.postgresql:postgresql")',
				'\tannotationProcessor("org.springframework.boot:spring-boot-configuration-processor")',
				'\tannotationProcessor("org.projectlombok:lombok")',
				'\tannotationProcessor("org.mapstruct:mapstruct-processor:$mapstructVersion")',
				'\tannotationProcessor("org.projectlombok:lombok-mapstruct-binding:0.2.0")',
				'\ttestImplementation("org.springframework.boot:spring-boot-starter-test")',
				'\ttestImplementation("org.testcontainers:postgresql")',
				'\ttestCompileOnly("org.projectlombok:lombok")',
				'\ttestAnnotationProcessor("org.projectlombok:lombok")',
				'\ttestRuntimeOnly("org.junit.platform:junit-platform-launcher")'
			].join('\n')
		);
	});
	test('properties → val·extra, BOM → dependencyManagement, 저장소', () => {
		expect(g).toContain('val mapstructVersion = "1.6.3"\nval jjwtVersion = "0.12.6"\nval springCloudVersion = "2025.0.0"\nextra["flyway.version"] = "11.7.2"');
		expect(g).toContain('dependencyManagement {\n\timports {\n\t\tmavenBom("org.springframework.cloud:spring-cloud-dependencies:$springCloudVersion")\n\t}\n}');
		expect(g).toContain('maven { url = uri("https://repo.spring.io/milestone") } // spring-milestones');
		expect(g).toContain('configurations {\n\tcompileOnly {\n\t\textendsFrom(configurations.annotationProcessor.get())');
		expect(g).toContain('tasks.withType<Test> {\n\tuseJUnitPlatform()\n}');
		expect(r.notes).toEqual([expect.stringContaining('flyway.version 는 Spring Boot BOM 이 관리하는 버전')]);
	});
	test('왕복하면 같은 pom 내용', () => {
		const back = file(gradleToPom(g + '\n' + file(r, 'settings.gradle.kts')), 'pom.xml');
		expect(back).toContain('<artifactId>shop-api</artifactId>');
		expect(back).toContain('<spring-cloud.version>2025.0.0</spring-cloud.version>');
		expect(back).toContain('<flyway.version>11.7.2</flyway.version>');
		expect(back).toMatch(/<artifactId>lombok<\/artifactId>\n\t\t\t<optional>true<\/optional>/);
		expect(back).toMatch(/<path>\n\t+<groupId>org\.mapstruct<\/groupId>\n\t+<artifactId>mapstruct-processor<\/artifactId>\n\t+<version>\$\{mapstruct\.version\}<\/version>/);
		expect(back).not.toContain('junit-platform-launcher');
	});
});

describe('build.gradle.kts → pom.xml (Spring Boot·Kotlin)', () => {
	const r = gradleToPom(fx('kotlin-boot/build.gradle.kts') + '\n' + fx('kotlin-boot/settings.gradle.kts'));
	const p = file(r, 'pom.xml');
	test('parent·속성·BOM', () => {
		expect(p).toContain('<parent>\n\t\t<groupId>org.springframework.boot</groupId>\n\t\t<artifactId>spring-boot-starter-parent</artifactId>\n\t\t<version>3.5.16</version>');
		expect(p).toContain('<artifactId>order-service</artifactId>\n\t<version>1.2.0</version>');
		expect(p).toContain('<properties>\n\t\t<java.version>21</java.version>\n\t\t<kotlin.version>2.2.21</kotlin.version>\n\t\t<springdoc.version>2.8.13</springdoc.version>\n\t\t<testcontainers.version>1.21.3</testcontainers.version>\n\t</properties>');
		expect(p).toMatch(/<artifactId>bom<\/artifactId>\n\t+<version>2\.31\.50<\/version>\n\t+<type>pom<\/type>\n\t+<scope>import<\/scope>/);
	});
	test('configuration → scope', () => {
		const scope = (a) => new RegExp(`<artifactId>${a}</artifactId>\\n(?:\\t+<version>[^<]*</version>\\n)?(\\t+<scope>(\\w+)</scope>\\n)?(\\t+<optional>true</optional>)?`).exec(p);
		expect(scope('mysql-connector-j')[2]).toBe('runtime');
		expect(scope('spring-boot-devtools')).toMatchObject({ 2: 'runtime', 3: '\t\t\t<optional>true</optional>' });
		expect(scope('spring-boot-configuration-processor')[3]).toBeTruthy();
		expect(scope('mockk-jvm')[2]).toBe('test');
		expect(p).toContain('<artifactId>kotlin-stdlib</artifactId>');
		expect(p).toContain('<version>${springdoc.version}</version>');
		expect(p).toMatch(/<exclusion>\n\t+<groupId>io\.lettuce<\/groupId>\n\t+<artifactId>lettuce-core<\/artifactId>/);
		expect(p).not.toContain('junit-platform-launcher');
	});
	test('kotlin-maven-plugin', () => {
		expect(p).toContain('<sourceDirectory>${project.basedir}/src/main/kotlin</sourceDirectory>');
		expect(p).toContain('<arg>-Xjsr305=strict</arg>');
		expect(p).toContain('<plugin>spring</plugin>');
		expect(p).toContain('<plugin>jpa</plugin>');
		expect(p).toContain('<option>all-open:annotation=jakarta.persistence.Entity</option>');
		expect(p).toContain('<artifactId>kotlin-maven-allopen</artifactId>');
		expect(p).toContain('<artifactId>kotlin-maven-noarg</artifactId>');
		expect(r.notes.join('\n')).toMatch(/mockk-jvm/);
		expect(r.notes.join('\n')).toMatch(/kapt/);
	});
	test('왕복하면 같은 gradle 내용', () => {
		const back = file(pomToGradle(p), 'build.gradle.kts');
		expect(back).toContain('kotlin("plugin.jpa") version "2.2.21"');
		expect(back).toContain('implementation("org.springdoc:springdoc-openapi-starter-webmvc-ui:$springdocVersion")');
		expect(back).toContain('extra["testcontainers.version"] = "1.21.3"');
		expect(back).toContain('allOpen {\n\tannotation("jakarta.persistence.Entity")');
		expect(back).not.toContain('kotlin-stdlib');
		expect(back).toContain('freeCompilerArgs.addAll("-Xjsr305=strict", "-Xannotation-default-target=param-property")');
	});
});

describe('그 밖의 경우 (합성)', () => {
	const pom = (body, extra = '') => `<project><modelVersion>4.0.0</modelVersion><groupId>g</groupId><artifactId>a</artifactId><version>1</version>${extra}<dependencies>${body}</dependencies></project>`;
	test('Boot 아닌 프로젝트: BOM 은 platform, 관리 버전은 constraints, war·system·classifier', () => {
		const r = pomToGradle(
			pom(
				`<dependency><groupId>javax.servlet</groupId><artifactId>javax.servlet-api</artifactId><version>4.0.1</version><scope>provided</scope></dependency>
				<dependency><groupId>net.sf.json-lib</groupId><artifactId>json-lib</artifactId><version>2.4</version><classifier>jdk15</classifier></dependency>
				<dependency><groupId>com.x</groupId><artifactId>legacy</artifactId><version>1</version><scope>system</scope><systemPath>\${basedir}/lib/legacy.jar</systemPath></dependency>
				<dependency><groupId>com.fasterxml.jackson.core</groupId><artifactId>jackson-databind</artifactId></dependency>`,
				`<packaging>war</packaging><properties><maven.compiler.release>17</maven.compiler.release></properties>
				<dependencyManagement><dependencies>
					<dependency><groupId>com.fasterxml.jackson</groupId><artifactId>jackson-bom</artifactId><version>2.19.2</version><type>pom</type><scope>import</scope></dependency>
					<dependency><groupId>org.slf4j</groupId><artifactId>slf4j-api</artifactId><version>2.0.17</version></dependency>
				</dependencies></dependencyManagement>`
			)
		);
		const g = file(r, 'build.gradle.kts');
		expect(g).toMatch(/^plugins \{\n\tjava\n\twar\n\}/);
		expect(g).toContain('JavaLanguageVersion.of(17)');
		expect(g).toContain('\timplementation(platform("com.fasterxml.jackson:jackson-bom:2.19.2"))\n');
		expect(g).toContain('\tprovidedCompile("javax.servlet:javax.servlet-api:4.0.1")');
		expect(g).toContain('\timplementation("net.sf.json-lib:json-lib:2.4:jdk15")');
		expect(g).toContain('\timplementation(files("lib/legacy.jar"))');
		expect(g).toContain('\tconstraints {\n\t\timplementation("org.slf4j:slf4j-api:2.0.17")\n\t}');
		expect(g).not.toContain('dependencyManagement');
		expect(r.notes.join('\n')).toMatch(/system scope/);
	});
	test('부모 POM·모듈·프로필·모르는 플러그인은 알린다', () => {
		const r = pomToGradle(`<project><parent><groupId>com.corp</groupId><artifactId>corp-parent</artifactId><version>7</version></parent><artifactId>svc</artifactId><packaging>pom</packaging><modules><module>api</module><module>core</module></modules><profiles><profile><id>prod</id></profile></profiles><build><plugins><plugin><groupId>org.codehaus.mojo</groupId><artifactId>exec-maven-plugin</artifactId></plugin></plugins></build></project>`);
		expect(file(r, 'settings.gradle.kts')).toBe('rootProject.name = "svc"\ninclude("api", "core")\n');
		expect(file(r, 'build.gradle.kts')).toContain('group = "com.corp"\nversion = "7"');
		const n = r.notes.join('\n');
		expect(n).toMatch(/부모 POM\(com\.corp:corp-parent:7\)/);
		expect(n).toMatch(/<profiles>/);
		expect(n).toMatch(/org\.codehaus\.mojo:exec-maven-plugin/);
		expect(n).toMatch(/멀티 모듈/);
	});
	test('Gradle: platform·constraints·kotlin()·named args·project()·카탈로그', () => {
		const r = gradleToPom(`plugins {
	\`java-library\`
}
group = "g"
version = "2.0"
java { sourceCompatibility = JavaVersion.VERSION_17 }
dependencies {
	api(platform("io.netty:netty-bom:4.2.4.Final"))
	api("io.netty:netty-handler")
	implementation(kotlin("stdlib", "2.2.21"))
	implementation(group = "com.google.guava", name = "guava", version = "33.4.8-jre")
	implementation(project(":core"))
	implementation(libs.commons.lang3)
	compileOnly("org.projectlombok:lombok:1.18.38")
	annotationProcessor("org.projectlombok:lombok:1.18.38")
	testImplementation("org.junit.jupiter:junit-jupiter:5.13.4")
	constraints {
		implementation("org.yaml:snakeyaml:2.4")
	}
}
rootProject.name = "lib"`);
		const p = file(r, 'pom.xml');
		expect(p).not.toContain('<parent>');
		expect(p).toContain('<maven.compiler.release>17</maven.compiler.release>');
		expect(p).toMatch(/<artifactId>netty-bom<\/artifactId>\n\t+<version>4\.2\.4\.Final<\/version>\n\t+<type>pom<\/type>/);
		expect(p).toMatch(/<artifactId>snakeyaml<\/artifactId>\n\t+<version>2\.4<\/version>/);
		expect(p).toMatch(/<artifactId>kotlin-stdlib<\/artifactId>\n\t+<version>2\.2\.21<\/version>/);
		expect(p).toMatch(/<artifactId>guava<\/artifactId>\n\t+<version>33\.4\.8-jre<\/version>/);
		expect(p).toMatch(/<groupId>\$\{project\.groupId\}<\/groupId>\n\t+<artifactId>core<\/artifactId>\n\t+<version>\$\{project\.version\}<\/version>/);
		expect(p).toMatch(/<artifactId>lombok<\/artifactId>\n\t+<version>1\.18\.38<\/version>\n\t+<optional>true<\/optional>/);
		expect(p).toContain('<artifactId>maven-compiler-plugin</artifactId>\n\t\t\t\t<version>3.14.0</version>');
		expect(p).toContain('<artifactId>maven-surefire-plugin</artifactId>');
		expect(r.notes.join('\n')).toMatch(/libs\.commons\.lang3/);
	});
	test('Groovy DSL 은 거절', () => {
		expect(() => gradleToPom("apply plugin: 'java'\ndependencies {\n  compile 'a:b:1'\n}")).toThrow(/Groovy DSL/);
	});
	test('잘못된 pom', () => {
		expect(() => pomToGradle('<foo/>')).toThrow('<project>');
	});
});

test('속성 이름 ↔ 변수 이름', () => {
	expect(propToVar('spring-cloud.version')).toBe('springCloudVersion');
	expect(propToVar('jjwt.version')).toBe('jjwtVersion');
	expect(varToProp('springCloudVersion')).toBe('spring-cloud.version');
	expect(varToProp('awsSdk')).toBe('aws-sdk');
});

test('detectBuildKind', () => {
	expect(detectBuildKind(fx('java-boot/pom.xml'))).toBe('pom');
	expect(detectBuildKind(fx('kotlin-boot/build.gradle.kts'))).toBe('gradle');
	expect(detectBuildKind('<html><body/></html>')).toBeUndefined();
});
