// 운영체제 패키지 취약점 검사(vuln-os.ts)·올리기 전후 비교(vuln.ts)·실제 공격 취약점 목록(kev.ts).
// 버전 비교의 정답과 설치 목록은 실제 배포판에서 받은 것 (tests/fixtures/vuln/os/make.sh, Docker 시험 vuln-os 가 다시 받아 본다)
import { it } from 'vitest';
import assert from 'node:assert/strict';
import * as O from '../../src/lib/vuln-os.ts';
import * as V from '../../src/lib/vuln.ts';
import * as K from '../../src/lib/kev.ts';
import { detect } from '../../src/lib/detect.ts';
import { fakeFetch, NOW, KEV } from '../fixtures/vuln/fake.mjs';
import { checkOsDir } from '../fixtures/vuln/os/check.mjs';

const DIR = new URL('../fixtures/vuln/os/', import.meta.url).pathname;

it('실제 배포판의 버전 비교(dpkg·rpm·apk)와 같고, 실제 설치 목록 7가지를 남김없이 읽는다', () => {
	checkOsDir(DIR);
});

it('배포판 이름 → OSV 생태계: Ubuntu LTS 꼬리, Alpine v 접두사, RHEL·CentOS Stream 은 AlmaLinux 자료로, 모르는 배포판은 이름 그대로', () => {
	const e = (id, v, like) => {
		const o = O.osOf(id, v, like);
		return typeof o === 'string' ? o : `${o.eco}|${o.label}|${o.eol}|${o.release}|${o.kind}`;
	};
	assert.equal(e('debian', '12'), 'Debian:12|Debian 12|debian|12|dpkg');
	assert.equal(e('ubuntu', '22.04'), 'Ubuntu:22.04:LTS|Ubuntu 22.04 LTS|ubuntu|22.04|dpkg');
	assert.equal(e('ubuntu', '23.10'), 'Ubuntu:23.10|Ubuntu 23.10|ubuntu|23.10|dpkg');
	assert.equal(e('alpine', '3.19.1'), 'Alpine:v3.19|Alpine 3.19|alpine-linux|3.19|apk');
	assert.equal(e('rocky', '9.3'), 'Rocky Linux:9|Rocky Linux 9|rocky-linux|9|rpm');
	assert.equal(e('almalinux', '8.10'), 'AlmaLinux:8|AlmaLinux 8|almalinux|8|rpm');
	assert.equal(e('rhel', '9.4'), 'AlmaLinux:9|RHEL 9|rhel|9|rpm');
	assert.equal(e('centos', '9'), 'AlmaLinux:9|CentOS Stream 9|almalinux|9|rpm');
	assert.equal(e('centos', '7'), 'centos 7');
	assert.equal(e('linuxmint', '21.3', 'ubuntu debian'), 'linuxmint 21.3');
});

it('목록 읽기: 배포판을 모르면·OSV 자료가 없는 배포판이면 알림, dpkg -l·apk info -v·rpm -qa 는 빠지는 것을 알림, 다른 형식은 가로채지 않음', () => {
	const noOs = V.parseInput('ii  openssl  3.0.11-1~deb12u1  amd64  tool\nii  libc6:amd64  2.36-9  amd64  lib\nii  zlib1g:amd64  1:1.2.13.dfsg-1  amd64  z');
	assert.equal(noOs.kind, 'os');
	assert.equal(noOs.targets.length, 0);
	assert.match(noOs.errors[0].error, /어느 배포판인지 모릅니다/);
	const mint = V.parseInput('ID=linuxmint\nVERSION_ID="21.3"\nopenssl 3.0.2-0ubuntu1.10');
	assert.match(mint.errors[0].error, /보안 공지가 없는 배포판/);
	assert.equal(mint.errors[0].input, 'linuxmint 21.3');
	const rhel = V.parseInput('ID="rhel"\nVERSION_ID="9.4"\nopenssl 1:3.0.7-24.el9\nopenssl-libs 1:3.0.7-24.el9');
	assert.equal(rhel.targets[0].label, 'RHEL');
	assert.equal(rhel.targets[1].pkgs[0].ecosystem, 'AlmaLinux:9');
	assert.match(rhel.notes[0], /AlmaLinux 의 보안 공지/);
	const odd = V.parseInput('ID=debian\nVERSION_ID="12"\nopenssl 3.0.11-1~deb12u1\n이건 패키지가 아님');
	assert.deepEqual(odd.errors, [{ line: 4, input: '이건 패키지가 아님', error: '패키지 줄로 읽지 못했습니다' }]);
	// 배포판 정보 없는 "이름 버전" 줄·requirements 는 OS 목록이 아니다
	assert.equal(V.parseInput('tomcat 9.0.80\nnginx 1.24.0').kind, 'lines');
	assert.equal(V.parseInput('requests==2.25.0').kind, 'requirements');
	// 같은 소스 패키지가 여러 번(바이너리마다) 나오면 한 번
	const dup = V.parseInput('ID=debian\nVERSION_ID=12\nopenssl 3.0.11-1~deb12u1\nopenssl 3.0.11-1~deb12u1');
	assert.equal(dup.targets.length, 2);
});

it('OS 패키지 검사 (가짜 API): 배포판 비교로 걸림 판정, CVE 는 upstream 에서, 겹치는 공지는 빼고, 등급은 CVSS·긴급도·Ubuntu 우선순위·공지 제목, 공지 하나의 CVE 중 하나라도 KEV 면 실제 공격 중', async () => {
	globalThis.localStorage = { getItem: () => null, setItem() {} };
	const log = [];
	const p = V.parseInput('ID=debian\nVERSION_ID="12"\nopenssl 3.0.11-1~deb12u1\nzlib 1:1.2.13.dfsg-1');
	const r = await V.check(fakeFetch(log), p.targets, { now: NOW });
	assert.deepEqual(r.notes, []);
	const [os, openssl, zlib] = r.reports;
	// 배포판 자체: 지원 종료만 (패키지는 묻지 않음)
	assert.equal(os.target.os, true);
	assert.deepEqual(os.findings, []);
	assert.deepEqual(
		os.advice.lines.map((l) => l.text),
		['이 판의 최신 포인트 릴리스: 12.15', '12 (Bookworm) 계열은 2026-06-10 에 지원이 끝났습니다. 새 취약점은 고쳐지지 않습니다. 지원 중인 13 · 13.3 계열로 옮기세요.']
	);
	assert.deepEqual(
		openssl.findings.map((f) => `${f.key}|${f.severity}|${f.fixed ?? '-'}|${f.sources}|${f.summary}`),
		['CVE-2099-3001|critical|3.0.11-1~deb12u2|Debian|Synthetic OpenSSL key length issue.', 'CVE-2099-3002|low|-|Debian|Synthetic OpenSSL issue nobody plans to fix.']
	);
	assert.deepEqual(openssl.advice.lines[0], { level: 'error', text: '3.0.11-1~deb12u2 이상으로 올리세요 (이 계열에서 고친 취약점 1건이 모두 고쳐지는 버전)' });
	assert.deepEqual(zlib.findings, []);
	assert.ok(!log.some((l) => l.includes('vulns/')), '패키지 검사는 번호마다 묻지 않는다');
	// dpkg 규칙: 3.0.11-1 은 3.0.11-1~deb12u2 보다 새 버전 (~ 는 끝보다 앞) → 고친 것은 빠지고 못 고친 것만
	const newer = V.findings(
		{ ...openssl.target, version: '3.0.11-1' },
		(await (await fakeFetch()('https://api.osv.dev/v1/query', { body: JSON.stringify({ package: { ecosystem: 'Debian:12', name: 'openssl' } }) })).json()).vulns
	);
	const page2 = (await (await fakeFetch()('https://api.osv.dev/v1/query', { body: JSON.stringify({ package: { ecosystem: 'Debian:12', name: 'openssl' }, page_token: '2' }) })).json()).vulns;
	const all = [...newer.map((f) => f.key), ...V.findings({ ...openssl.target, version: '3.0.11-1' }, page2).map((f) => f.key)];
	assert.ok(!all.includes('CVE-2099-3001') && all.includes('CVE-2099-3002'), all.join(','));

	const u = V.parseInput('ID=ubuntu\nVERSION_ID="22.04"\nopenssl 3.0.2-0ubuntu1.10');
	const ur = await V.check(fakeFetch(), u.targets, { now: NOW });
	assert.deepEqual(
		ur.reports[1].findings.map((f) => `${f.key}|${f.severity}|${f.fixed}`),
		['CVE-2099-3004|medium|3.0.2-0ubuntu1.12']
	);

	const rk = V.parseInput('ID="rocky"\nVERSION_ID="9.3"\nopenssl-libs 1:3.0.7-24.el9\nopenssl 1:3.0.7-28.el9_4');
	const rr = await V.check(fakeFetch(), rk.targets, { now: NOW });
	const [, libs, fixed] = rr.reports;
	assert.equal(libs.findings.length, 1);
	const f = libs.findings[0];
	assert.equal(f.key, 'RLSA-2099:0001');
	assert.equal(f.cve, undefined);
	assert.deepEqual(f.cves, ['CVE-2099-1001', 'CVE-2099-3003']);
	assert.equal(f.severity, 'high');
	assert.equal(f.sources[0], 'Rocky');
	assert.equal(f.fixed, '1:3.0.7-28.el9_4');
	assert.equal(f.kev.added, '2099-01-05');
	assert.equal(f.epss.score, 0.97);
	assert.deepEqual(fixed.findings, [], '고친 버전 그대로면 걸리지 않음');
});

it('공지가 아주 많은 패키지(커널): 개수만 세고 상세는 실제 공격 목록(KEV)에 오른 것만 받아, 그것으로 올릴 버전을 권한다', async () => {
	const log = [];
	const p = V.parseInput('ID=debian\nVERSION_ID="12"\nlinux 6.1.76-1\nopenssl 3.0.11-1~deb12u1');
	const said = [];
	const r = await V.check(fakeFetch(log), p.targets, { now: NOW, onProgress: (s) => said.push(s) });
	const linux = r.reports.find((x) => x.target.label === 'linux');
	assert.equal(linux.skipped, 261, 'CVE 기준으로 센 알려진 전체');
	assert.equal(V.total(linux), 261);
	assert.deepEqual(
		linux.findings.map((f) => `${f.key}|${f.fixed}|${!!f.kev}`),
		['CVE-2099-1001|6.1.99-1|true']
	);
	assert.match(linux.advice.lines[0].text, /^알려진 취약점이 261건이나 돼 .*실제 공격 목록\(KEV\)에 오른 것만 자세히 봤습니다: 1건$/);
	assert.equal(linux.advice.lines[0].level, 'error');
	assert.match(linux.advice.lines[1].text, /^커널은 배포판의 최신 커널 패키지로 올린 뒤 재부팅/);
	assert.ok(linux.advice.lines.some((l) => l.text.startsWith('6.1.99-1 이상으로 올리세요')));
	assert.ok(!linux.advice.lines.some((l) => l.level === 'ok'), '알려진 취약점 없음이라고 하지 않음');
	// 상세 질의(/v1/query)는 openssl 에만 (공지 3개라 두 쪽), linux 는 KEV 에 오른 하나만 따로
	const osv = log.filter((u) => u.startsWith('api.osv.dev'));
	assert.equal(osv.filter((u) => u === 'api.osv.dev/v1/query').length, 2);
	assert.deepEqual(
		osv.filter((u) => u.includes('/vulns/')),
		['api.osv.dev/v1/vulns/DEBIAN-CVE-2099-1001']
	);
	assert.equal(log.filter((u) => u.includes('known_exploited')).length, 1, 'KEV 는 한 번만 받는다');
	assert.ok(said.some((s) => /공지 \d+건 받음, 2쪽째$/.test(s)), said.join(' / '));
	// 글로 옮길 때도 전체 수와 생략을 알림
	assert.match(V.reportText(r.reports), /## linux 6\.1\.76-1: 취약점 261건 \(상세는 실제 공격 중인 1건만\)\n/);
	// 고친 버전으로 올린 커널: KEV 에 오른 것도 고쳐져 남는 것은 고친 버전 없는 10건뿐 → 상세를 받는다
	const up = await V.check(fakeFetch(), V.parseInput('ID=debian\nVERSION_ID="12"\nlinux 6.1.99-1').targets, { now: NOW });
	assert.equal(up.reports[1].skipped, 261, 'OSV 처럼 가짜는 버전과 상관없이 돌려주므로 여전히 많음');
	assert.deepEqual(up.reports[1].findings, []);
	assert.equal(up.reports[1].advice.lines[0].level, 'warning', 'KEV 에 오른 것이 없으면 경고');
	// KEV 를 못 받아도 멈추지 않고 알림
	const noKev = async (u, o) => (String(u).includes('known_exploited') ? new Response('x', { status: 503 }) : fakeFetch()(u, o));
	const nk = await V.check(noKev, p.targets, { now: NOW });
	assert.equal(nk.reports.find((x) => x.target.label === 'linux').skipped, 261);
	assert.ok(nk.notes.some((n) => n.startsWith('취약점이 아주 많은 패키지의 실제 공격 여부를 보지 못했습니다: CISA KEV 응답 503')), nk.notes.join('\n'));
});

it('올리기 전후 비교: 같은 대상·버전은 한 번만 묻고, 대상별로 해결·새로 생김·남음, 뺀 것·더한 것', async () => {
	const log = [];
	const before = V.parseInput('tomcat 9.0.80\nnpm:lodash@4.17.20\norg.example:gone:1.0').targets;
	const after = V.parseInput('tomcat 9.0.107\nnpm:lodash@4.17.20\nnpm:lodash@4.17.21').targets;
	const pair = await V.checkPair(fakeFetch(log), before, after, { now: NOW, eol: async () => ({ product: 'tomcat', page: '', releases: [] }) });
	assert.equal(pair.before.length, 3);
	assert.equal(pair.after.length, 3);
	assert.equal(pair.before[1], pair.after[1], '같은 대상·버전은 같은 결과');
	const c = V.compareReports(pair.before, pair.after);
	const rows = Object.fromEntries(
		c.rows.map((r) => [r.label, `${r.from ?? '-'} → ${r.to ?? '-'} | 해결 ${r.resolved.map((f) => f.key)} | 새로 ${r.added.map((f) => f.key)} | 남음 ${r.kept.map((f) => f.key)}`])
	);
	assert.deepEqual(rows, {
		// 1002 는 Bitnami 빌드(9.0.107-2-0)에서 고쳐짐: SEMVER 로 그 꼬리는 프리릴리스라 9.0.107 은 고쳐진 쪽 (OSV 도 그렇게 고른다). 1003 은 다른 계열(11.0.2)에서만 고쳐짐
		'Apache Tomcat': '9.0.80 → 9.0.107 | 해결 CVE-2099-1001,CVE-2099-1002,CVE-2099-1004 | 새로  | 남음 CVE-2099-1003',
		'lodash (npm)': '4.17.20 → 4.17.20, 4.17.21 | 해결  | 새로  | 남음 CVE-2099-2001',
		'org.example:gone': '1.0 → - | 해결  | 새로  | 남음 '
	});
	assert.deepEqual([c.resolved, c.added, c.kept], [3, 0, 2]);
	// 거꾸로(내리기) 하면 새로 생김
	const back = V.compareReports(pair.after, pair.before);
	assert.equal(back.added, 3);
	assert.match(V.compareText(back), /^## 올리기 전후: 해결 0 · 새로 생김 3 · 남음 2\n- Apache Tomcat: 9\.0\.107 → 9\.0\.80 — 해결 0 · 새로 3 · 남음 1\n {2}- 새로: CVE-2099-1001 \[심각 · KEV\]/);
	// 같은 목록이면 바뀐 것 없음
	assert.deepEqual(
		V.compareReports(pair.after, pair.after).rows.filter((r) => r.resolved.length + r.added.length),
		[]
	);
	assert.equal(V.COMPARE_SAMPLE.length, 2);
	assert.ok(V.COMPARE_SAMPLE.every((s) => V.parseInput(s).errors.length === 0));
});

it('KEV 목록: 최근 추가 순, 내 제품 이름 맞추기(제품 이름도 영문으로, 짧은 낱말·엉뚱한 맞춤 없음), 기간·검색·랜섬웨어·새 것', () => {
	const c = K.parseCatalog(KEV);
	assert.equal(c.version, '2026.12.20');
	assert.equal(c.released, '2026-12-20');
	assert.deepEqual(
		c.items.map((x) => `${x.added} ${x.cve}`),
		['2099-01-05 CVE-2099-1001', '2026-12-18 CVE-2099-4001', '2026-11-10 CVE-2099-4002', '2025-03-01 CVE-2099-4003']
	);
	assert.equal(c.items[0].ransomware, true);
	assert.deepEqual(c.items[0].cwes, ['CWE-502']);
	assert.throws(() => K.parseCatalog({ x: 1 }), /형식이 바뀌었습니다/);

	const w = K.parseWatch('톰캣 9.0.80\nfortinet\n# 주석\nab\nExample Networks Edge Gateway 5\nlog4j 2.14.1');
	assert.deepEqual(
		w.map((x) => `${x.raw}|${x.version ?? ''}|${x.terms.join(',')}`),
		['톰캣 9.0.80|9.0.80|apachetomcat,tomcat', 'fortinet||fortinet', 'Example Networks Edge Gateway 5||examplenetworksedgegateway5', 'log4j 2.14.1|2.14.1|log4j,apachelog4j,log4j2']
	);
	const m = (item) => K.matches(item, w).map((x) => x.raw);
	assert.deepEqual(m(c.items[0]), ['톰캣 9.0.80']);
	assert.deepEqual(m(c.items[1]), ['Example Networks Edge Gateway 5'], '업체·제품이 모두 내 줄 안에');
	assert.deepEqual(m(c.items[2]), ['fortinet']);
	assert.deepEqual(m(c.items[3]), []);
	// 제품 이름이 짧거나 업체와 같으면 거꾸로 맞추지 않는다
	assert.deepEqual(K.matches({ ...c.items[3], vendor: 'Drupal', product: 'Core' }, K.parseWatch('tomcat-embed-core')), []);
	assert.deepEqual(K.matches({ ...c.items[3], vendor: 'Apache', product: 'Apache' }, K.parseWatch('Apache Tomcat')), []);
	assert.deepEqual(K.versionLines(w), ['톰캣 9.0.80', 'log4j 2.14.1']);

	const f = (o, seen = null) => K.filterItems(c.items, { days: 0, query: '', mine: false, ransomware: false, fresh: false, ...o }, w, seen, NOW).map((x) => x.cve);
	assert.deepEqual(f({ days: 7 }), ['CVE-2099-1001', 'CVE-2099-4001']);
	assert.deepEqual(f({ days: 90 }), ['CVE-2099-1001', 'CVE-2099-4001', 'CVE-2099-4002']);
	assert.deepEqual(f({ query: 'fortios' }), ['CVE-2099-4002']);
	assert.deepEqual(f({ query: 'cve-2099-4003' }), ['CVE-2099-4003']);
	assert.deepEqual(f({ ransomware: true }), ['CVE-2099-1001', 'CVE-2099-4002']);
	assert.deepEqual(f({ mine: true }), ['CVE-2099-1001', 'CVE-2099-4001', 'CVE-2099-4002']);
	assert.deepEqual(f({ fresh: true }, new Set(['CVE-2099-1001', 'CVE-2099-4003'])), ['CVE-2099-4001', 'CVE-2099-4002']);
	assert.deepEqual(f({ fresh: true }, null), [], '처음 열면 새 것 없음');
	assert.equal(K.itemsText(c.items.slice(2, 3)), '- 2026-11-10 CVE-2099-4002 [Fortinet FortiOS] (랜섬웨어) Synthetic Fortinet FortiOS Heap Overflow — 조치 기한 2026-12-01\n');
});

it('KEV 저장: 내 제품·이미 본 항목은 이 브라우저(localStorage)에, 저장소가 없거나 깨져도 멈추지 않음', () => {
	const store = new Map();
	globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
	assert.equal(K.loadSeen(), null);
	K.saveSeen(K.parseCatalog(KEV).items);
	assert.deepEqual([...K.loadSeen()], ['CVE-2099-1001', 'CVE-2099-4001', 'CVE-2099-4002', 'CVE-2099-4003']);
	K.saveWatch('fortinet\n');
	assert.equal(K.loadWatch(), 'fortinet\n');
	K.saveWatch('  ');
	assert.equal(store.has('kev-watch'), false);
	store.set('kev-seen', '{깨짐');
	assert.equal(K.loadSeen(), null);
	globalThis.localStorage = {
		getItem() {
			throw new Error('막힘');
		},
		setItem() {
			throw new Error('막힘');
		},
		removeItem() {}
	};
	assert.equal(K.loadWatch(), '');
	assert.equal(K.loadSeen(), null);
	K.saveSeen([]);
	K.saveWatch('x');
});

it('KEV 받기: 실패는 이유와 함께', async () => {
	assert.equal((await K.fetchCatalog(fakeFetch())).items.length, 4);
	await assert.rejects(
		K.fetchCatalog(async () => new Response('x', { status: 503 })),
		/CISA KEV 응답 503/
	);
	await assert.rejects(
		K.fetchCatalog(async () => {
			throw new TypeError('Failed to fetch');
		}),
		/CISA KEV 목록\(raw\.githubusercontent\.com\)에 연결하지 못했습니다\. 인터넷 연결이나/
	);
});

it('KEV 내 제품 목록 파일: 저장한 파일을 다른 브라우저에서 불러오면 같은 목록, 이미 있는 줄은 한 번만', () => {
	const cur = 'Fortinet\r\ntomcat 9.0.80\n';
	const file = K.watchFile(cur, '2099-01-02');
	assert.equal(file, '# toolmini 실제 공격 취약점(KEV) 내 제품 목록 · 2099-01-02\nFortinet\ntomcat 9.0.80\n');
	// 빈 브라우저에서 불러오기: # 줄은 빠지고 그대로
	const a = K.mergeWatch('', file);
	assert.deepEqual(a, { text: 'Fortinet\ntomcat 9.0.80', added: 2, dup: 0 });
	assert.deepEqual(
		K.parseWatch(a.text).map((w) => w.raw),
		K.parseWatch(cur).map((w) => w.raw)
	);
	// 이미 있는 목록에: 대소문자·공백만 다른 줄은 같은 것, BOM·CRLF·빈 줄 무시, 파일 안의 중복도 한 번
	const b = K.mergeWatch('fortinet\nlog4j 2.14.1\n\n', '﻿# 주석\r\n  FORTINET  \r\n\r\nMicrosoft Exchange\r\nmicrosoft exchange\r\ntomcat 9.0.80');
	assert.deepEqual(b, { text: 'fortinet\nlog4j 2.14.1\nMicrosoft Exchange\ntomcat 9.0.80', added: 2, dup: 2 });
	// 붙일 것이 없으면 지금 글 그대로
	assert.deepEqual(K.mergeWatch('a b c\n', 'A B C'), { text: 'a b c\n', added: 0, dup: 1 });
});
