import { it } from 'vitest';
// java -version 읽기(javaversion.ts)와 /vuln 으로 넘기기 (버전 비교 자체는 vuln-java.test.mjs).
// 정답 1: tests/fixtures/javaversion/make.sh 가 JDK 배포판 13가지 이미지에서 찍은 java -version·--version 과 같은 JVM 의 java.version 속성
// 정답 2: tests/fixtures/vuln/java/make.mjs 가 OSV 서버에 Bitnami java 의 버전마다 물어 받은, 걸린다고 돌려준 취약점 id
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isJavaVersion, parseJavaVersion, feature } from '../../src/lib/javaversion.ts';
import * as V from '../../src/lib/vuln.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/javaversion/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const outs = fs.readdirSync(D).filter((f) => /version\.txt$/.test(f));
const name = (f) => f.split('.')[0];
const prop = (f, k) => new RegExp(`^\\s+java\\.${k} = (.+)$`, 'm').exec(read(`${name(f)}.props.txt`))?.[1];

it('fixture: 배포판 13가지 × -version, JDK 8 둘을 뺀 11가지는 --version 도 = 24개', () => {
	assert.equal(fs.readdirSync(D).filter((f) => f.endsWith('.props.txt')).length, 13);
	assert.equal(outs.length, 24);
	assert.ok(!fs.existsSync(new URL('temurin-8.dversion.txt', D)) && !fs.existsSync(new URL('corretto-8.dversion.txt', D)));
});

it('버전은 그 JVM 의 java.version 과 같고, 배포판·VM·LTS 를 읽는다', () => {
	const vendor = { temurin: 'Eclipse Temurin', corretto: 'Amazon Corretto', zulu: 'Azul Zulu', liberica: null, semeru: 'IBM Semeru', sapmachine: 'SapMachine', microsoft: 'Microsoft Build of OpenJDK', graalvm: 'GraalVM' };
	for (const f of outs) {
		const j = parseJavaVersion(read(f));
		assert.equal(j.version, prop(f, 'version'), f);
		assert.equal(feature(j.version), +name(f).split('-')[1], f);
		assert.equal(j.vendor, vendor[name(f).split('-')[0]], f);
		assert.equal(j.openj9, f.startsWith('semeru'), f);
		assert.equal(j.vm, f.startsWith('semeru') ? 'Eclipse OpenJ9' : 'HotSpot Server VM', f);
		// LTS 표시는 배포판마다: 날짜 뒤 「LTS」 를 붙이는 것만 (Temurin 11·17 과 JDK 8 은 안 붙인다)
		assert.equal(j.lts, / LTS$/m.test(read(f).split('\n')[0]) || /-LTS\b/.test(read(f).split('\n')[1]), f);
		if (!/-8\./.test(f)) assert.match(j.date, /^\d{4}-\d{2}-\d{2}$/, f);
		else assert.equal(j.date, null, f);
	}
});

it('/vuln 으로: 홈에 붙이면 /vuln, 읽으면 Java 하나를 OSV 표기로 (1.8.0_514 → 8.0.514, 21.0.13.1 → 21.0.13) + 배포판 안내', () => {
	for (const f of outs) {
		const t = read(f);
		assert.ok(isJavaVersion(t), f);
		assert.deepEqual([detect(t)[0].slug, detect(t)[0].score], ['vuln', 93], f);
		const p = V.parseInput(t);
		assert.equal(p.targets.length, 1, f);
		assert.equal(p.kind, 'java', f);
		assert.match(p.notes[0], new RegExp(`^.+ ${prop(f, 'version').replace(/\./g, '\\.')}${/ LTS$/m.test(t.split('\n')[0]) ? ' LTS' : ''} \\((HotSpot Server VM|Eclipse OpenJ9)(, \\d{4}-\\d\\d-\\d\\d 빌드)?\\): Java \\d+\\.0\\.\\d+ 의 취약점과 지원 종료를 봅니다$`), f);
		const tg = p.targets[0];
		assert.equal(tg.product.id, 'java', f);
		assert.equal(tg.version, V.javaVersion(prop(f, 'version')), f);
		assert.match(tg.version, /^\d+\.0\.\d+$/, f);
		if (!f.startsWith('liberica')) assert.match(tg.product.note, /java -version 에서 읽음: 배포판 /, f);
		assert.equal(/OpenJ9/.test(tg.product.note), f.startsWith('semeru'), f);
		// Java 8 은 1.8.N 표기로도 한 번 더 묻는다
		assert.deepEqual(tg.pkgs.map((x) => x.version ?? null), /-8\./.test(f) ? [null, `1.8.${tg.version.split('.')[2]}`] : [null], f);
	}
	// 다른 글은 아니다
	assert.equal(isJavaVersion('openjdk version "21.0.1"'), false);
	assert.equal(isJavaVersion('java 21.0.1'), false);
	assert.equal(isJavaVersion('openjdk version "21.0.1" 2023-10-17\nhello'), false);
});

it('검사 전체(check): 서버 정답대로 답하는 OSV 로 java -version 을 검사하면 Java 8 은 8.0.N·1.8.N 두 번 묻고 그 합이 나온다', async () => {
	const J = new URL('../fixtures/vuln/java/', import.meta.url);
	const { answers } = JSON.parse(fs.readFileSync(new URL('answers.json', J), 'utf8'));
	const records = new Map(JSON.parse(fs.readFileSync(new URL('records.json', J), 'utf8')).map((r) => [r.id, r]));
	const asked = [];
	const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
	const f = async (url, init) => {
		const u = new URL(String(url));
		if (u.pathname === '/v1/querybatch') {
			const qs = JSON.parse(init.body).queries;
			asked.push(...qs.map((q) => `${q.package.ecosystem}/${q.package.name}@${q.version}`));
			return reply({ results: qs.map((q) => ({ vulns: (answers[q.version] ?? []).map((id) => ({ id })) })) });
		}
		if (u.pathname === '/v1/query') return reply({ vulns: (answers[JSON.parse(init.body).version] ?? []).map((id) => records.get(id)) });
		if (u.host === 'endoflife.date') return reply([]);
		if (u.host === 'api.first.org') return reply({ data: [] });
		if (u.pathname.endsWith('known_exploited_vulnerabilities.json')) return reply({ vulnerabilities: [] });
		throw new TypeError('blocked: ' + url);
	};
	const r = await V.check(f, V.parseInput(read('temurin-8.version.txt').replace('_514', '_392')).targets, { now: Date.parse('2026-12-25'), eol: async () => ({ product: 'eclipse-temurin', page: '', releases: [] }) });
	assert.deepEqual(asked.filter((x) => x.startsWith('Bitnami/')), ['Bitnami/java@8.0.392', 'Bitnami/java@1.8.392']);
	const want = new Set([...answers['8.0.392'], ...answers['1.8.392']]);
	assert.deepEqual(new Set(r.reports[0].findings.flatMap((x) => x.ids)), want);
	// 최신(8u514)은 0건
	asked.length = 0;
	const now = await V.check(f, V.parseInput(read('temurin-8.version.txt')).targets, { now: Date.parse('2026-12-25'), eol: async () => ({ product: 'eclipse-temurin', page: '', releases: [] }) });
	assert.deepEqual(asked.filter((x) => x.startsWith('Bitnami/')), ['Bitnami/java@8.0.514', 'Bitnami/java@1.8.514']);
	assert.equal(now.reports[0].findings.length, 0);
});
