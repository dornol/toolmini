import { it } from 'vitest';
// baseimage.ts (Dockerfile FROM → 런타임·배포판) 단위 테스트. 실제 이미지 안에서 본 값과의 대조는 ../fixtures/baseimage (make.sh, check.mjs)
import assert from 'node:assert/strict';
import * as B from '../../src/lib/baseimage.ts';
import * as V from '../../src/lib/vuln.ts';
import { lintDockerfile } from '../../src/lib/dockerfile.ts';
import { checkImages } from '../fixtures/baseimage/check.mjs';

const one = (s) => B.baseImages(`FROM ${s}`)[0];
const brief = (b) => [b.product ? `${b.product.id} ${b.product.version}${b.product.series ? ' (계열)' : ''}` : null, b.os ? `${b.os.name} ${b.os.version}` : null];

it('실제 공식 이미지 22개: 태그로 읽은 배포판·판과 제품 버전이 이미지 안의 /etc/os-release·버전 출력과 같다', () => {
	checkImages(new URL('../fixtures/baseimage/', import.meta.url).pathname);
});

it('태그 모양: 배포판 이름(bookworm·jammy)·alpine3.20·debian-11(bitnami)·al2023·ubi9, Java 8u 태그', () => {
	const cases = {
		'eclipse-temurin:21.0.5_11-jre-alpine3.20': ['java 21.0.5', 'alpine 3.20'],
		'eclipse-temurin:8u432-b06-jre-noble': ['java 8 (계열)', 'ubuntu 24.04'],
		'python:3.12-slim-bookworm': ['python 3.12 (계열)', 'debian 12'],
		'node:20.11.1-bullseye-slim': ['node 20.11.1', 'debian 11'],
		'tomcat:9.0.96-jre17-temurin-jammy': ['tomcat 9.0.96', 'ubuntu 22.04'],
		'bitnami/postgresql:15.4.0-debian-11-r0': ['postgresql 15.4.0', 'debian 11'],
		'postgres:16.4-alpine': ['postgresql 16.4', 'alpine '],
		'amazoncorretto:21-al2023-headless': ['java 21 (계열)', 'amazonlinux 2023'],
		'registry.access.redhat.com/ubi9/openjdk-21': [null, null],
		'debian:bookworm-slim': [null, 'debian 12'],
		'debian:12.8': [null, 'debian 12'],
		'ubuntu:noble': [null, 'ubuntu 24.04'],
		'alpine:3.20.3': [null, 'alpine 3.20'],
		'rockylinux:9.3-minimal': [null, 'rocky 9'],
		'amazonlinux:2': [null, 'amazonlinux 2'],
		'golang:1.23': ['go 1.23 (계열)', null],
		'nginx:1.27.2': ['nginx 1.27.2', null]
	};
	for (const [img, want] of Object.entries(cases)) assert.deepEqual(brief(one(img)), want, img);
});

it('레지스트리·library/ 떼기, 다이제스트, ARG 기본값 채우기, 단계 이름 참조·scratch 건너뛰기, 마지막 단계 표시', () => {
	assert.deepEqual(brief(one('docker.io/library/node:20.11.1-alpine3.19')), ['node 20.11.1', 'alpine 3.19']);
	assert.deepEqual(brief(one('public.ecr.aws/docker/library/python:3.12.1-slim-bookworm')), ['python 3.12.1', 'debian 12']);
	assert.deepEqual(brief(one('localhost:5000/redis:7.2.5-bookworm')), ['redis 7.2.5', 'debian 12']);
	const d = one('nginx:1.27.2-alpine3.20@sha256:' + 'a'.repeat(64));
	assert.deepEqual([d.tag, d.digest, ...brief(d)], ['1.27.2-alpine3.20', true, 'nginx 1.27.2', 'alpine 3.20']);
	const src = [
		'ARG JAVA=21.0.5_11',
		'ARG BASE=eclipse-temurin',
		'FROM maven:3.9-eclipse-temurin-21 AS build',
		'RUN mvn package',
		'FROM ${BASE}:${JAVA}-jre-jammy',
		'COPY --from=build /app.jar /',
		'FROM build AS again',
		'FROM scratch'
	].join('\n');
	const bs = B.baseImages(src);
	assert.deepEqual(
		bs.map((b) => [b.line, b.image, b.stage, b.final, ...brief(b)]),
		[
			[3, 'maven:3.9-eclipse-temurin-21', 'build', false, null, null],
			[5, 'eclipse-temurin:21.0.5_11-jre-jammy', null, false, 'java 21.0.5', 'ubuntu 22.04']
		]
	);
	assert.match(bs[0].notes[0], /알아보는 이미지가 아닙니다/);
	// 기본값 없는 변수는 모른다고
	const v = B.baseImages('ARG TAG\nFROM node:${TAG}')[0];
	assert.match(v.notes[0], /변수로 적은 이미지/);
	assert.equal(v.product, undefined);
});

it('알려 주는 것: 계열만 적은 태그, 배포판이 없는 태그, 버전 없는 태그. 정확한 버전을 보는 명령', () => {
	const s = one('python:3.12');
	assert.deepEqual(s.notes, [
		'태그(3.12)에 계열만 있어 빌드한 때의 최신 3.12.x 가 들어갑니다. 정확한 버전은 이미지 안에서 확인하세요',
		'태그에 바탕 배포판이 없어 이미지의 기본값(때마다 바뀜)이 쓰입니다. 배포판까지 고정하려면 -bookworm·-alpine3.20 같은 태그를 쓰세요'
	]);
	assert.equal(B.versionCommand(s), "docker run --rm --entrypoint sh python:3.12 -c 'python --version; cat /etc/os-release | head -3'");
	assert.match(one('node:lts-alpine').notes[0], /태그\(lts-alpine\)에서 Node\.js 버전을 찾지 못했습니다/);
	assert.match(one('node').notes[0], /태그\(latest\)에서/);
	// Windows 이미지는 배포판을 말하지 않는다
	assert.deepEqual(one('mcr.microsoft.com/openjdk/jdk:21-windowsservercore').notes, [
		'태그(21-windowsservercore)에 계열만 있어 빌드한 때의 최신 21.x 가 들어갑니다. 정확한 버전은 이미지 안에서 확인하세요'
	]);
});

it('/vuln 에 넘길 줄: 같은 것은 한 번, 판을 모르는 배포판은 빼고, 모든 줄을 /vuln 이 제품·배포판으로 읽는다', () => {
	const src = ['FROM eclipse-temurin:21.0.5_11-jdk-jammy AS build', 'FROM eclipse-temurin:21.0.5_11-jre-jammy', 'FROM postgres:16.4-alpine', 'FROM python:3.12-slim-bookworm'].join('\n');
	const lines = B.vulnLines(B.baseImages(src));
	assert.deepEqual(lines, ['java 21.0.5', 'ubuntu 22.04', 'postgresql 16.4', 'python 3.12', 'debian 12']);
	const p = V.parseInput(lines.join('\n'));
	assert.deepEqual(p.errors, []);
	assert.deepEqual(
		p.targets.map((t) => [t.label, t.version, !!t.series, !!t.os]),
		[
			['Java (OpenJDK)', '21.0.5', false, false],
			['Ubuntu', '22.04', false, true],
			['PostgreSQL', '16.4', false, false],
			['Python', '3.12', true, false],
			['Debian', '12', false, true]
		]
	);
	// baseimage.ts 가 아는 제품 이름은 모두 /vuln 의 제품이다
	for (const id of [
		'java',
		'node',
		'python',
		'php',
		'go',
		'nginx',
		'httpd',
		'tomcat',
		'redis',
		'valkey',
		'postgresql',
		'mariadb',
		'mongodb',
		'elasticsearch',
		'kibana',
		'rabbitmq',
		'zookeeper',
		'keycloak',
		'jenkins',
		'grafana',
		'haproxy',
		'consul',
		'vault'
	]) {
		const t = V.parseLine(`${id} 1.2.3`);
		assert.equal(t.product?.id, id, id);
	}
});

it('Dockerfile 점검: openjdk 정식 판 태그는 지워져 빌드가 실패한다 (오류, 단계마다), early access 태그는 괜찮다', () => {
	const f = lintDockerfile('FROM openjdk:17-jdk-slim AS build\nRUN true\nFROM docker.io/library/openjdk:11\nCMD ["x"]').findings.filter((x) => x.rule === 'DF201');
	assert.deepEqual(
		f.map((x) => [x.line, x.level, x.fix]),
		[
			[1, 'error', 'eclipse-temurin:17-jre'],
			[3, 'error', 'eclipse-temurin:11-jre']
		]
	);
	assert.match(f[0].message, /Docker Hub 에서 지워져/);
	assert.deepEqual(
		lintDockerfile('FROM openjdk:29-ea-jdk\nCMD ["x"]').findings.filter((x) => x.rule === 'DF201'),
		[]
	);
});
