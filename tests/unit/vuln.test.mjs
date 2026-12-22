// vuln.ts: 입력 읽기, OSV 범위로 고쳐진 버전 계산, 같은 CVE 합치기, 권장 버전·지원 종료, 바깥 요청(가짜 API: tests/fixtures/vuln/fake.mjs)
import { it } from 'vitest';
import assert from 'node:assert/strict';
import * as V from '../../src/lib/vuln.ts';
import * as X from '../../src/lib/vuln-export.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeFetch, NOW, VULNS } from '../fixtures/vuln/fake.mjs';
import { checkBrowsers, checkExportReaders, BROWSERS } from '../fixtures/vuln/check.mjs';

const FX = new URL('../fixtures/vuln/', import.meta.url).pathname;

const one = (s) => {
	const r = V.parseLine(s);
	assert.ok(r && !('error' in r), `${s}: ${JSON.stringify(r)}`);
	return r;
};
const pk = (t) => t.pkgs.map((p) => `${p.ecosystem}:${p.name}`);

it('입력: 제품 이름(한글·띄어쓰기·「버전:」), 생태계 이름과 겹치는 제품(go), 버전 앞 v', () => {
	for (const s of ['tomcat 9.0.80', '톰캣 9.0.80', '톰캣버전: 9.0.80', 'Apache Tomcat v9.0.80', '- tomcat: 9.0.80  # 운영 서버']) {
		const t = one(s);
		assert.equal(t.label, 'Apache Tomcat', s);
		assert.equal(t.version, '9.0.80', s);
	}
	assert.deepEqual(pk(one('tomcat 9.0.80')), ['Maven:org.apache.tomcat.embed:tomcat-embed-core', 'Maven:org.apache.tomcat:tomcat-catalina', 'Maven:org.apache.tomcat:tomcat-coyote', 'Maven:org.apache.tomcat:tomcat-util', 'Maven:org.apache.tomcat:tomcat-websocket', 'Maven:org.apache.tomcat:tomcat-jasper', 'Bitnami:tomcat']);
	assert.equal(one('Spring Boot 2.7.18').product.id, 'spring-boot');
	assert.equal(one('스프링부트 3.5.0').product.id, 'spring-boot');
	assert.deepEqual(pk(one('go 1.21.0')), ['Bitnami:golang']);
	assert.deepEqual(pk(one('nginx 1.24.0')), ['Bitnami:nginx']);
	assert.equal(one('node v18.0.0').version, '18.0.0');
});

it('입력: Maven 좌표(packaging·scope 포함), npm(scope), PyPI(==·extras), 생태계 접두어', () => {
	const cases = [
		['org.apache.tomcat.embed:tomcat-embed-core:9.0.80', 'Maven:org.apache.tomcat.embed:tomcat-embed-core', '9.0.80'],
		['org.springframework:spring-web:jar:5.3.20', 'Maven:org.springframework:spring-web', '5.3.20'],
		['com.fasterxml.jackson.core:jackson-databind 2.13.0', 'Maven:com.fasterxml.jackson.core:jackson-databind', '2.13.0'],
		['maven:io.netty:netty-handler:4.1.94.Final', 'Maven:io.netty:netty-handler', '4.1.94.Final'],
		['lodash@4.17.20', 'npm:lodash', '4.17.20'],
		['@babel/core@7.0.0', 'npm:@babel/core', '7.0.0'],
		['npm:lodash@4.17.20', 'npm:lodash', '4.17.20'],
		['requests==2.25.0', 'PyPI:requests', '2.25.0'],
		['requests[socks]==2.25.0', 'PyPI:requests', '2.25.0'],
		['pypi requests 2.25.0', 'PyPI:requests', '2.25.0'],
		['go:golang.org/x/net v0.17.0', 'Go:golang.org/x/net', '0.17.0'],
		['cargo:tokio 1.0.0', 'crates.io:tokio', '1.0.0'],
		['bitnami:redis 7.0', 'Bitnami:redis', '7.0.0']
	];
	for (const [s, p, v] of cases) {
		const t = one(s);
		assert.deepEqual(pk(t), [p], s);
		assert.equal(t.version, v, s);
	}
	// 알려진 제품의 Maven 패키지는 지원 종료를 붙이되 그 패키지 하나만 묻는다
	const t = one('org.apache.tomcat.embed:tomcat-embed-core:9.0.80');
	assert.equal(t.product.eol, 'tomcat');
	assert.equal(t.pkgs.length, 1);
});

it('입력: 못 읽는 줄은 줄 번호와 이유, 빈 줄·주석은 건너뜀, 같은 것은 한 번', () => {
	const p = V.parseInput('# 운영\n\ntomcat 9.0.80\nfoo 1.0\ntomcat\nTomcat 9.0.80\nnpm:lodash');
	assert.equal(p.kind, 'lines');
	assert.equal(p.targets.length, 1);
	assert.deepEqual(
		p.errors.map((e) => [e.line, e.input]),
		[
			[4, 'foo 1.0'],
			[5, 'tomcat'],
			[7, 'npm:lodash']
		]
	);
	assert.match(p.errors[0].error, /모르는 이름/);
	assert.match(p.errors[1].error, /버전을 찾지 못했습니다/);
	assert.deepEqual(V.parseInput('  \n'), { targets: [], errors: [], kind: 'lines', ids: [] });
});

it('입력: gradle dependencies 트리는 모든 구성을 합쳐 실제 쓰는 버전으로, 프로젝트는 빼고', () => {
	const tree = [
		"compileClasspath - Compile classpath for source set 'main'.",
		'+--- org.springframework.boot:spring-boot-starter-web -> 3.5.0',
		'|    \\--- org.apache.tomcat.embed:tomcat-embed-core:10.1.41 -> 10.1.30',
		'+--- project :common',
		'\\--- com.fasterxml.jackson.core:jackson-databind:2.13.0 (*)',
		'',
		"runtimeClasspath - Runtime classpath of source set 'main'.",
		'+--- org.apache.tomcat.embed:tomcat-embed-core:10.1.30',
		'\\--- org.yaml:snakeyaml:1.33'
	].join('\n');
	const p = V.parseInput(tree);
	assert.equal(p.kind, 'tree');
	assert.deepEqual(p.targets.map((t) => `${t.label}@${t.version}`).sort(), ['com.fasterxml.jackson.core:jackson-databind@2.13.0', 'org.apache.tomcat.embed:tomcat-embed-core@10.1.30', 'org.springframework.boot:spring-boot-starter-web@3.5.0', 'org.yaml:snakeyaml@1.33']);
});

it('입력: package-lock.json (v3 packages, 중첩 node_modules, 링크·작업공간 제외 / v1 dependencies)', () => {
	const v3 = { lockfileVersion: 3, packages: { '': { name: 'app' }, 'node_modules/lodash': { version: '4.17.20' }, 'node_modules/a/node_modules/@scope/b': { version: '1.2.3' }, 'node_modules/local': { link: true }, 'packages/x': { version: '0.0.1' } } };
	const p = V.parseInput(JSON.stringify(v3));
	assert.equal(p.kind, 'npm-lock');
	assert.deepEqual(
		p.targets.map((t) => `${pk(t)[0]}@${t.version}`),
		['npm:lodash@4.17.20', 'npm:@scope/b@1.2.3']
	);
	const v1 = { lockfileVersion: 1, dependencies: { lodash: { version: '4.17.20', dependencies: { minimist: { version: '1.2.0' } } } } };
	assert.deepEqual(
		V.parseInput(JSON.stringify(v1)).targets.map((t) => t.label),
		['lodash (npm)', 'minimist (npm)']
	);
	// lock 이 아닌 JSON 은 줄로 (못 읽음)
	assert.equal(V.parseInput('{"a":1}').kind, 'lines');
});

it('OSV 범위 판정: 도입·고침·마지막 영향, 여러 계열이 한 범위에, 0 부터', () => {
	const ev = [{ introduced: '8.5.85' }, { fixed: '8.5.94' }, { introduced: '9.0.70' }, { fixed: '9.0.81' }];
	assert.deepEqual(V.rangeFix(ev, '9.0.80'), { affected: true, fixed: '9.0.81' });
	assert.deepEqual(V.rangeFix(ev, '9.0.81'), { affected: false });
	assert.deepEqual(V.rangeFix(ev, '8.5.90'), { affected: true, fixed: '8.5.94' });
	assert.deepEqual(V.rangeFix(ev, '9.0.60'), { affected: false });
	assert.deepEqual(V.rangeFix(ev, '8.5.84'), { affected: false });
	assert.deepEqual(V.rangeFix([{ introduced: '0' }, { fixed: '2.0' }], '1.33'), { affected: true, fixed: '2.0' });
	assert.deepEqual(V.rangeFix([{ introduced: '0' }], '99'), { affected: true });
	assert.deepEqual(V.rangeFix([{ introduced: '1.0' }, { last_affected: '1.5' }], '1.5'), { affected: true });
	assert.deepEqual(V.rangeFix([{ introduced: '1.0' }, { last_affected: '1.5' }], '1.6'), { affected: false });
	// 한정자: 9.0.0.M1 < 9.0.0 < 9.0.80
	assert.deepEqual(V.rangeFix([{ introduced: '9.0.0.M1' }, { fixed: '9.0.99' }], '9.0.0'), { affected: true, fixed: '9.0.99' });
	assert.deepEqual(V.rangeFix([{ introduced: '0' }, { fixed: 'v0.17.0' }], '0.16.0'), { affected: true, fixed: 'v0.17.0' });
});

it('CVSS 3.1 기본 점수 (FIRST 계산기와 같은 값), 등급 이름 맞추기', () => {
	assert.equal(V.cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'), 9.8);
	assert.equal(V.cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H'), 10);
	assert.equal(V.cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:N/A:N'), 6.5);
	assert.equal(V.cvss3('CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:C/C:L/I:L/A:N'), 6.4);
	assert.equal(V.cvss3('CVSS:3.0/AV:L/AC:H/PR:H/UI:R/S:U/C:N/I:N/A:L'), 1.8);
	assert.equal(V.cvss3('CVSS:3.1/AV:N/AC:H/PR:L/UI:R/S:U/C:L/I:N/A:N'), 2.6);
	assert.equal(V.cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N'), 0);
	assert.equal(V.cvss3('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N'), undefined);
	assert.deepEqual(V.severityOf({ id: 'x', database_specific: { severity: 'MODERATE' } }), { level: 'medium', score: undefined });
	assert.equal(V.severityOf({ id: 'x', database_specific: { severity: 'Medium' } }).level, 'medium');
	assert.deepEqual(V.severityOf({ id: 'x', severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }] }), { level: 'critical', score: 9.8 });
	assert.deepEqual(V.severityOf({ id: 'x' }), { level: 'unknown' });
});

it('전체 검사 (가짜 API): GitHub·Bitnami 같은 CVE 합치기, 고쳐진 버전, 다른 계열, 고친 버전 없음, 철회 제외, KEV·EPSS, 지원 종료 100일', async () => {
	const log = [];
	const t = V.parseInput('tomcat 9.0.80').targets;
	const r = await V.check(fakeFetch(log), t, { now: NOW });
	assert.deepEqual(r.notes, []);
	const [rep] = r.reports;
	assert.deepEqual(
		rep.findings.map((f) => [f.key, f.severity, f.score, f.fixed, !!f.otherLine, f.sources.join('+'), f.ids.length, f.kev ? f.kev.added : null, f.epss?.score ?? null]),
		[
			['CVE-2099-1001', 'critical', 9.8, '9.0.99', false, 'GitHub+Bitnami', 2, '2099-01-05', 0.97],
			// 같은 등급이면 EPSS 높은 것부터
			['CVE-2099-1002', 'medium', undefined, '9.0.107', false, 'Bitnami', 1, null, 0.0123],
			['CVE-2099-1003', 'medium', undefined, '11.0.2', true, 'GitHub', 1, null, null],
			['CVE-2099-1004', 'low', 2.6, undefined, false, 'GitHub', 1, null, null]
		]
	);
	// GitHub 의 요약을 쓴다, 가장 이른 공개일
	assert.equal(rep.findings[0].summary, 'Synthetic: remote code execution through partial PUT');
	assert.equal(rep.findings[0].published, '2098-12-30');
	assert.equal(rep.findings[0].kev.ransomware, true);
	assert.equal(rep.advice.minFix, '9.0.107');
	assert.equal(rep.advice.latest, '9.0.125');
	assert.deepEqual(rep.advice.lines, [
		{ level: 'error', text: '9.0.125 로 올리세요 (9.0 계열 최신. 이 계열에서 고친 취약점 2건은 9.0.107 부터 모두 고쳐짐)' },
		{ level: 'warning', text: '1건은 다른 계열에서만 고쳐졌습니다: 모두 고치려면 11.0.2 이상(새 계열)으로 옮겨야 합니다' },
		{ level: 'warning', text: '1건은 자료에 고친 버전이 없습니다: 아직 고쳐지지 않았거나 설정으로 막는 취약점일 수 있으니 원문을 보세요' },
		{ level: 'warning', text: '9.0 계열은 2027-03-31 에 지원이 끝납니다 (100일 남음). 지원 중인 11.0 · 11.0.30 계열로 옮기세요.' }
	]);
	// 요청: 한 번에 묻고(7패키지, 쪽 넘김), 취약점이 나온 패키지만 상세(쪽 넘김), KEV·EPSS·지원 종료 한 번씩
	const n = (s) => log.filter((x) => x === s).length;
	assert.equal(n('api.osv.dev/v1/querybatch'), 2); // 두 Maven 패키지에 4개씩: 2쪽
	assert.equal(n('api.osv.dev/v1/query'), 2 + 2 + 1); // 취약점이 나온 3패키지만
	assert.equal(n('api.first.org/data/v1/epss'), 1);
	assert.equal(n('endoflife.date/api/v1/products/tomcat'), 1);
	assert.ok(!log.some((x) => x.includes('/v1/vulns/')));
});

it('권장: 계열 지원이 끝났으면 옮길 계열, 취약점 없으면 최신 패치 안내, 지원 종료 정보 없는 패키지는 메이저 기준', async () => {
	const t = V.parseInput('tomcat 8.5.100\nlodash@4.17.21\nlodash@4.17.20\ntomcat 9.0.125').targets;
	const r = await V.check(fakeFetch(), t, { now: NOW });
	const by = (l, v) => r.reports.find((x) => x.target.label.startsWith(l) && x.target.version === v);
	const old = by('Apache Tomcat', '8.5.100');
	assert.deepEqual(
		old.findings.map((f) => f.key),
		['CVE-2099-1003']
	);
	assert.deepEqual(
		old.advice.lines.map((l) => l.level + ' ' + l.text),
		['warning 1건은 다른 계열에서만 고쳐졌습니다: 모두 고치려면 11.0.2 이상(새 계열)으로 옮겨야 합니다', 'error 8.5 계열은 2024-03-31 에 지원이 끝났습니다. 새 취약점은 고쳐지지 않습니다. 지원 중인 11.0 · 11.0.30 계열로 옮기세요.']
	);
	assert.equal(V.upgradeTo(old.advice), '11.0.2 (새 계열)');
	assert.equal(V.upgradeTo(by('Apache Tomcat', '9.0.125').advice), '11.0.2 (새 계열)');
	assert.equal(V.upgradeTo(by('lodash', '4.17.20').advice), '4.17.21');
	assert.equal(V.upgradeTo(by('lodash', '4.17.21').advice), '—');
	assert.deepEqual(by('lodash', '4.17.21').findings, []);
	assert.deepEqual(by('lodash', '4.17.21').advice.lines, [{ level: 'ok', text: '알려진 취약점은 없습니다' }]);
	assert.deepEqual(by('lodash', '4.17.20').advice.lines, [{ level: 'error', text: '4.17.21 이상으로 올리세요 (이 계열에서 고친 취약점 1건이 모두 고쳐지는 버전)' }]);
	assert.equal(by('lodash', '4.17.20').findings[0].epss.percentile, 0.9);
	// 9.0.125: 이 계열의 것은 다 고쳐졌고 다른 계열에서만 고친 것이 남음
	assert.deepEqual(
		by('Apache Tomcat', '9.0.125').findings.map((f) => f.key),
		['CVE-2099-1003']
	);
	const none = V.advise({ label: 'x', version: '9.0.80', pkgs: [], line: 1, product: { id: 'tomcat', label: 'Tomcat', names: [], eol: 'tomcat' } }, [], { product: 'tomcat', page: '', fetched: 0, releases: [{ name: '9.0', label: '9.0', lts: false, eol: false, eolFrom: '2030-01-01', maintained: true, latest: '9.0.125', latestDate: null, latestLink: null, releaseDate: null }] }, NOW);
	assert.deepEqual(
		none.lines.map((l) => l.text),
		['알려진 취약점은 없습니다. 같은 계열 최신은 9.0.125 입니다', '9.0 계열 지원 종료: 2030-01-01']
	);
});

it('KEV·EPSS·지원 종료를 못 받아도 취약점은 보이고 알림만, OSV 가 실패하면 throw', async () => {
	const base = fakeFetch();
	const failing = (re) => async (url, init) => (re.test(String(url)) ? new Response('x', { status: 503 }) : base(url, init));
	// KEV 는 이 브라우저에 12시간 저장하므로 Node 에서는 저장소 없이 매번 받는다
	const r = await V.check(failing(/raw\.githubusercontent|first\.org|endoflife/), V.parseInput('tomcat 9.0.80').targets, { now: NOW });
	assert.equal(r.reports[0].findings.length, 4);
	assert.deepEqual(r.notes, ['실제 공격 목록(CISA KEV)을 받지 못했습니다: CISA KEV 응답 503', '악용 가능성(EPSS)을 받지 못했습니다: FIRST EPSS 응답 503', 'tomcat 지원 종료 정보를 받지 못했습니다: endoflife.date 응답 503']);
	assert.equal(r.reports[0].advice.lines[0].text, '9.0.107 이상으로 올리세요 (이 계열에서 고친 취약점 2건이 모두 고쳐지는 버전)');
	await assert.rejects(V.check(failing(/osv/), V.parseInput('tomcat 9.0.80').targets), /OSV 응답 503/);
	await assert.rejects(
		V.check(async () => new Response('{}', { status: 429 }), V.parseInput('tomcat 9.0.80').targets),
		/요청이 너무 많다/
	);
	await assert.rejects(
		V.check(
			async () => {
				throw new TypeError('Failed to fetch');
			},
			V.parseInput('tomcat 9.0.80').targets
		),
		/네트워크 오류로 OSV 에 연결하지 못했습니다/
	);
});

it('Bitnami 빌드 번호는 떼고(9.0.107-2-0 → 9.0.107), 15.1 처럼 짧은 버전은 세 자리로 묻는다', () => {
	assert.equal(V.cleanVersion('15.1', 'Bitnami'), '15.1.0');
	assert.equal(V.cleanVersion('7', 'Bitnami'), '7.0.0');
	assert.equal(V.cleanVersion('v1.2', 'Go'), '1.2');
	assert.equal(V.cleanVersion('15.1', 'Maven'), '15.1');
	const bit = VULNS.find((v) => v.id === 'BIT-tomcat-2099-1002');
	assert.deepEqual(V.fixFor(bit, [{ ecosystem: 'Bitnami', name: 'tomcat' }], '9.0.80'), { affected: true, fixed: '9.0.107' });
	assert.deepEqual(V.fixFor(bit, [{ ecosystem: 'Maven', name: 'org.apache.tomcat:tomcat-catalina' }], '9.0.80'), { affected: false, fixed: undefined });
	// PyPI 이름은 -·_·. 를 같은 것으로
	const py = { id: 'PYSEC-x', affected: [{ package: { ecosystem: 'PyPI', name: 'Foo_Bar' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '2.0' }] }] }] };
	assert.equal(V.fixFor(py, [{ ecosystem: 'PyPI', name: 'foo.bar' }], '1.0').fixed, '2.0');
});

it('결과 글·의존성 화면에서 넘길 줄·OSV 링크', async () => {
	const r = await V.check(fakeFetch(), V.parseInput('tomcat 9.0.80').targets, { now: NOW });
	const txt = V.reportText(r.reports);
	assert.match(txt, /^## Apache Tomcat 9\.0\.80: 취약점 4건 \(심각 1 · 높음 0 · 보통 2 · 낮음 1 · 실제 공격 중 1\)\n- 9\.0\.125 로 올리세요/);
	assert.match(txt, /\n {2}- CVE-2099-1001 \[심각 · KEV\] Synthetic: remote code execution through partial PUT → 9\.0\.99\n/);
	assert.match(txt, /\n {2}- CVE-2099-1004 \[낮음\] Synthetic: no fixed version yet\n/);
	assert.equal(
		V.libLines([
			{ key: 'a.b:c', version: '1.0' },
			{ key: 'a.b:d', version: '${x}' }
		]),
		'a.b:c:1.0'
	);
	assert.equal(V.osvLink('GHSA-0001-aaaa-0001'), 'https://osv.dev/vulnerability/GHSA-0001-aaaa-0001');
	// 예시는 모두 읽힌다
	const s = V.parseInput(V.SAMPLE);
	assert.equal(s.errors.length, 0);
	assert.equal(s.targets.length + s.ids.length, V.SAMPLE.split('\n').length);
	assert.deepEqual(s.ids, ['CVE-2021-44228']);
});

it('제품 이름이 겹치지 않는다 (한 이름은 한 제품)', () => {
	const seen = new Map();
	for (const p of V.PRODUCTS)
		for (const n of p.names) {
			const k = n.toLowerCase().replace(/[\s\-_./]/g, '');
			assert.ok(!seen.has(k) || seen.get(k) === p.id, `${n}: ${seen.get(k)} / ${p.id}`);
			seen.set(k, p.id);
		}
});

it('저장한 판정: 세 브라우저의 /vuln (합성 자료 결과가 같고, 실제 API 가 CORS 로 통함)', () => {
	checkBrowsers(FX);
});

it('저장한 판정: 내려받은 CSV·엑셀·Markdown 을 실제 프로그램(LibreOffice·openpyxl·Python csv·cmark-gfm)이 연 결과', () => {
	const r = JSON.parse(fs.readFileSync(path.join(FX, 'export-readers.json'), 'utf8'));
	const f = JSON.parse(fs.readFileSync(path.join(FX, 'browser-chromium.json'), 'utf8')).fake;
	checkExportReaders(r, f);
	// 판정이 잡는다: xlsx 의 버전이 숫자로 바뀌면 · CSV 수식 막기가 빠지면
	const bad1 = structuredClone(r);
	bad1.csv['xlsx-ours'].openpyxl['취약점'].cells[1][1] = [9, 'n'];
	assert.throws(() => checkExportReaders(bad1, f), assert.AssertionError);
	const bad2 = structuredClone(r);
	bad2.csv.kev.calc.find((row) => row[0][0] === 'CVE-2099-4003')[7] = ['=HYPERLINK(1)', 'f'];
	assert.throws(() => checkExportReaders(bad2, f), assert.AssertionError);
});

it.each([
	['WebKit 화면이 다름', (b, r) => b === 'webkit' && (r.fake.direct.table[0][4] = '9.0.107')],
	['실제 API 하나를 못 받음', (b, r) => b === 'firefox' && r.live.notes.push('실제 공격 목록(CISA KEV)을 받지 못했습니다: 네트워크 오류')],
	['취약점마다 상세를 따로 물음', (b, r) => r.fake.requests.push('api.osv.dev/v1/vulns/GHSA-0001-aaaa-0001')],
	['페이지 오류', (b, r) => r.fake.errors.push('TypeError')]
])('브라우저 판정이 잡는다: %s', (_, mutate) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-vuln-'));
	try {
		for (const b of BROWSERS) {
			const r = JSON.parse(fs.readFileSync(path.join(FX, `browser-${b}.json`), 'utf8'));
			mutate(b, r);
			fs.writeFileSync(path.join(dir, `browser-${b}.json`), JSON.stringify(r));
		}
		assert.throws(() => checkBrowsers(dir), assert.AssertionError);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it('배포판 한 줄(debian 12·ubuntu 22.04·alpine 3.20…)은 지원 종료만, 계열만 적은 버전(node 16·tomcat 9)은 OSV 에 묻지 않고 지원 종료만', async () => {
	const p = V.parseInput('tomcat 9\ntomcat 8.5\ndebian 12\nubuntu 22.04\nalpine 3.20.3\nrocky linux 9\namazon linux 2023\nnode 16\npostgres 16.1\npostgres 16\ntomcat 9.0.80');
	assert.deepEqual(p.errors, []);
	assert.deepEqual(
		p.targets.map((t) => [t.label, t.version, !!t.series, !!t.os, t.product?.eol]),
		[
			['Apache Tomcat', '9', true, false, 'tomcat'],
			['Apache Tomcat', '8.5', true, false, 'tomcat'],
			['Debian', '12', false, true, 'debian'],
			['Ubuntu', '22.04', false, true, 'ubuntu'],
			['Alpine', '3.20', false, true, 'alpine-linux'],
			['Rocky Linux', '9', false, true, 'rocky-linux'],
			['Amazon Linux', '2023', false, true, 'amazon-linux'],
			['Node.js', '16', true, false, 'nodejs'],
			// PostgreSQL 은 16.1 이 정확한 버전
			['PostgreSQL', '16.1', false, false, 'postgresql'],
			['PostgreSQL', '16', true, false, 'postgresql'],
			['Apache Tomcat', '9.0.80', false, false, 'tomcat']
		]
	);
	// 판 모양이 아니면 배포판으로 보지 않는다
	assert.match(V.parseLine('ubuntu 22').error, /모르는 이름/);
	const log = [];
	const t = V.parseInput('tomcat 9\ntomcat 8.5\ndebian 12\nnode 16').targets;
	const r = await V.check(fakeFetch(log), t, { now: NOW });
	// 계열만 적은 것·배포판은 OSV 에 묻지 않는다 (질의할 패키지가 없으면 querybatch 도 보내지 않거나 빈 목록)
	const osv = log.filter((u) => u.includes('osv.dev'));
	assert.ok(osv.length <= 1);
	const by = Object.fromEntries(r.reports.map((x) => [`${x.target.label} ${x.target.version}`, x]));
	assert.deepEqual(by['Apache Tomcat 9'].findings, []);
	// tomcat 9 → endoflife.date 의 9.0 계열 (하나뿐이라)
	assert.equal(by['Apache Tomcat 9'].advice.release.name, '9.0');
	assert.match(by['Apache Tomcat 9'].advice.lines[0].text, /^버전이 계열\(9\)까지만 있어 취약점은 보지 않았습니다. 정확한 버전\(이 계열 최신 9\.0\.125\)을 넣으면/);
	assert.ok(by['Apache Tomcat 8.5'].advice.lines.some((l) => l.level === 'error' && /2024-03-31 에 지원이 끝났습니다/.test(l.text)));
	assert.ok(by['Debian 12'].advice.lines.some((l) => l.level === 'error'));
	assert.ok(!by['Node.js 16'].advice.lines.some((l) => /알려진 취약점은 없습니다/.test(l.text)));
	// 보고서: 배포판·계열 여러 개가 각각 절로
	const md = X.reportMarkdown(r.reports, { date: '2099-01-01' });
	for (const h of ['## Apache Tomcat 9', '## Apache Tomcat 8.5', '## Debian 12', '## Node.js 16']) assert.ok(md.includes(h + '\n'), h);
	assert.equal(X.reportRows(r.reports).length, 1);
});
