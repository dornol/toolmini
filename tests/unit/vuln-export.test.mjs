// vuln-export.ts: 취약점 검사 결과 CSV·Markdown, 실제 공격 취약점 목록 CSV (가짜 API 결과로)
import { it } from 'vitest';
import assert from 'node:assert/strict';
import * as V from '../../src/lib/vuln.ts';
import * as X from '../../src/lib/vuln-export.ts';
import * as K from '../../src/lib/kev.ts';
import { fakeFetch, NOW, KEV } from '../fixtures/vuln/fake.mjs';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const eol = async () => ({ product: 'x', page: '', releases: [] });

/** 따옴표·쉼표·줄바꿈을 지키는 CSV 읽기 (RFC 4180) */
function parseCsv(s) {
	const rows = [[]];
	let cell = '';
	let q = false;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (q) {
			if (c === '"' && s[i + 1] === '"') ((cell += '"'), i++);
			else if (c === '"') q = false;
			else cell += c;
		} else if (c === '"') q = true;
		else if (c === ',') (rows.at(-1).push(cell), (cell = ''));
		else if (c === '\r' && s[i + 1] === '\n') (rows.at(-1).push(cell), (cell = ''), rows.push([]), i++);
		else cell += c;
	}
	rows.pop();
	return rows;
}

it('CSV 칸: 쉼표·따옴표·줄바꿈은 감싸고, 엑셀 수식이 되는 첫 글자는 막고, 음수는 그대로', () => {
	assert.equal(X.csvCell('a,b'), '"a,b"');
	assert.equal(X.csvCell('say "hi"'), '"say ""hi"""');
	assert.equal(X.csvCell('a\nb'), '"a\nb"');
	assert.equal(X.csvCell('=1+2'), "'=1+2");
	assert.equal(X.csvCell('+SUM(A1)'), "'+SUM(A1)");
	assert.equal(X.csvCell('@cmd'), "'@cmd");
	assert.equal(X.csvCell('-x'), "'-x");
	assert.equal(X.csvCell('-1.5'), '-1.5');
	assert.equal(X.csvCell('=a,b'), `"'=a,b"`);
	assert.equal(X.csvCell(undefined), '');
	assert.equal(X.csvCell(0.97), '0.97');
	const s = X.csv([
		['가', 'b'],
		['1', '2']
	]);
	assert.ok(s.startsWith('﻿가,b\r\n'), '엑셀이 한글을 알아보는 BOM, CRLF');
	assert.deepEqual(parseCsv(s.slice(1)), [
		['가', 'b'],
		['1', '2']
	]);
	assert.equal(X.today(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
	assert.equal(X.exportName('vuln', '2026-12-22', 'csv'), 'vuln-2026-12-22.csv');
});

it('결과 CSV: 취약점 한 건에 한 줄, 취약점 없는 것·상세를 생략한 것도 한 줄, 배포판 자체는 빼고, 거르기와 상관없이 전부', async () => {
	const p = V.parseInput('tomcat 9.0.80\nnpm:lodash@4.17.20\nnpm:left-pad@1.3.0');
	const r = await V.check(fakeFetch(), p.targets, { now: NOW, eol });
	const rows = parseCsv(X.reportCsv(r.reports).slice(1));
	assert.deepEqual(rows[0], X.REPORT_COLUMNS);
	assert.ok(
		rows.every((x) => x.length === X.REPORT_COLUMNS.length),
		'칸 수가 모두 같음'
	);
	const col = (name) => X.REPORT_COLUMNS.indexOf(name);
	const tomcat = rows.filter((x) => x[0] === 'Apache Tomcat');
	assert.equal(tomcat.length, r.reports.find((x) => x.target.label === 'Apache Tomcat').findings.length);
	const t1 = tomcat.find((x) => x[col('취약점')] === 'CVE-2099-1001');
	assert.equal(t1[col('등급')], '심각');
	assert.equal(t1[col('고쳐진 버전')], '9.0.99');
	assert.equal(t1[col('실제 공격(KEV 추가일)')], '2099-01-05');
	assert.equal(t1[col('EPSS')], '0.97');
	assert.equal(t1[col('내용')], 'Synthetic: remote code execution through partial PUT');
	assert.equal(t1[col('링크')], 'https://osv.dev/vulnerability/GHSA-0001-aaaa-0001', '화면처럼 첫 공지로');
	assert.equal(t1[col('생태계')], 'Maven');
	const clean = rows.find((x) => x[0] === 'left-pad (npm)');
	assert.deepEqual([clean[col('등급')], clean[col('내용')]], ['없음', '알려진 취약점 없음']);
	// 배포판·커널: 배포판 줄은 없고, 커널은 KEV 에 오른 1건 + 생략 안내 1줄
	const k = await V.check(fakeFetch(), V.parseInput('ID=debian\nVERSION_ID="12"\nlinux 6.1.76-1').targets, { now: NOW });
	const kr = parseCsv(X.reportCsv(k.reports).slice(1));
	assert.ok(!kr.some((x) => x[0].startsWith('Debian')));
	assert.deepEqual(
		kr.slice(1).map((x) => [x[0], x[col('취약점')], x[col('올릴 버전')], x[col('내용')].slice(0, 14)]),
		[
			['linux', 'CVE-2099-1001', '6.1.99-1', 'Synthetic kern'],
			['linux', '', '6.1.99-1', '알려진 취약점 261건: ']
		]
	);
	// 수식으로 읽힐 요약은 글로 남는다
	const evil = [{ ...r.reports[0], findings: [{ ...r.reports[0].findings[0], summary: '=HYPERLINK("http://x","y")' }] }];
	assert.match(X.reportCsv(evil), /,"'=HYPERLINK\(""http:\/\/x"",""y""\)",/);
});

it('결과 Markdown: 날짜·알림, 요약 표, 배포판, 전후 비교, 대상별 권고와 취약점 표(링크), 없는 것 목록. | 는 표를 깨지 않는다', async () => {
	const p = V.parseInput('tomcat 9.0.80\nnpm:lodash@4.17.20\nnpm:left-pad@1.3.0');
	const r = await V.check(fakeFetch(), p.targets, { now: NOW, eol });
	const m = X.reportMarkdown(r.reports, { date: '2026-12-21', notes: ['알림 하나'] });
	assert.match(
		m,
		/^# 취약점 검사 결과\n\n- 검사한 날: 2026-12-21\n- 대상 3개 중 2개에 취약점\n- 자료: OSV · CISA KEV · FIRST EPSS · endoflife\.date\n\n> 알림 하나\n\n## 요약\n\n\| 대상 \| 버전 \| 취약점 \| 실제 공격 \| 심각 \| 높음 \| 올릴 버전 \|\n\| --- \|/
	);
	assert.match(m, /\n\| Apache Tomcat \| 9\.0\.80 \| \d+ \| 1 \| /);
	assert.match(m, /\n## Apache Tomcat 9\.0\.80\n\n취약점 \d+건: 심각 \d+ · 높음 \d+/);
	assert.match(
		m,
		/\n\| \[CVE-2099-1001\]\(https:\/\/osv\.dev\/vulnerability\/GHSA-0001-aaaa-0001\) \| 심각 9\.8 \| 9\.0\.99 \| 2099-01-05 · 랜섬웨어 \| 97\.0% \| Synthetic: remote code execution through partial PUT \|\n/
	);
	assert.match(m, /\n## 알려진 취약점 없음 \(1개\)\n\nleft-pad \(npm\) 1\.3\.0\n$/);
	assert.ok(!/\n{3}/.test(m), '빈 줄은 하나씩');
	// 표의 칸 수가 머리줄과 같아야 표가 된다 (| 를 \| 로)
	const evil = [{ ...r.reports[0], findings: [{ ...r.reports[0].findings[0], summary: 'a | b\nc' }] }];
	const em = X.reportMarkdown(evil, { date: 'd' });
	const line = em.split('\n').find((l) => l.includes('a \\| b c'));
	assert.ok(line, em);
	assert.equal(line.split(/(?<!\\)\|/).length, '| 취약점 | 등급 | 고쳐진 버전 | 실제 공격 | EPSS | 내용 |'.split('|').length);
	// 배포판·전후 비교·번호 찾아보기
	const os = await V.check(fakeFetch(), V.parseInput('ID=debian\nVERSION_ID="12"\nopenssl 3.0.11-1~deb12u1').targets, { now: NOW });
	assert.match(X.reportMarkdown(os.reports, { date: 'd' }), /\n## Debian 12\n\n- 이 판의 최신 포인트 릴리스: 12\.15\n- 12 \(Bookworm\) 계열은 2026-06-10 에 지원이 끝났습니다/);
	const pair = await V.checkPair(fakeFetch(), V.parseInput('tomcat 9.0.80').targets, V.parseInput('tomcat 9.0.107').targets, { now: NOW, eol });
	const cm = X.reportMarkdown(pair.after, { date: 'd', comparison: V.compareReports(pair.before, pair.after) });
	assert.match(cm, /\n## 올리기 전후: 해결 2 · 새로 생김 0 · 남음 \d+\n- Apache Tomcat: 9\.0\.80 → 9\.0\.107/);
	const ids = await V.lookup(fakeFetch(), ['CVE-2099-1001'], { now: NOW });
	assert.match(X.reportMarkdown([], { date: 'd', ids: ids.reports }), /^# 취약점 검사 결과\n\n- 검사한 날: d\n- 자료: [^\n]+\n\n## CVE-2099-1001 /);
});

it('실제 공격 취약점 CSV: 거른 목록 그대로, 내 제품 표시', () => {
	const items = K.parseCatalog(KEV).items;
	const watch = K.parseWatch('tomcat 9.0.80');
	const rows = parseCsv(X.kevCsv(items, (x) => K.matches(x, watch).length > 0).slice(1));
	assert.deepEqual(rows[0], X.KEV_COLUMNS);
	assert.equal(rows.length, items.length + 1);
	assert.deepEqual(
		rows.slice(1).map((x) => [x[0], x[1], x[5], x[10]]),
		items.map((x) => [x.cve, x.added, x.ransomware ? '예' : '', x.cve === 'CVE-2099-1001' ? '예' : ''])
	);
});

it('엑셀(xlsx) 쓰기: 글은 글 그대로(2.10·00123·=1+1), 숫자만 숫자, 시트 이름·칸 이름·XML 에 못 넣는 글자 (이 사이트의 xlsx 읽기로 다시 읽기)', async () => {
	const { xlsx, colName, sheetName } = await import('../../src/lib/xlsx-write.ts');
	const { readXlsx } = await import('../../src/lib/csv.ts');
	assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(colName), ['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
	assert.equal(sheetName('a/b:c[d]*?\\e'.repeat(4)).length, 31);
	assert.equal(sheetName('a/b:c'), 'a b c');
	const rows = [
		['값', '숫자'],
		['2.10', 9.8],
		['00123', 0],
		['=1+1', null],
		['<a&b> "q"', -1.5],
		['탭\t줄\n바꿈\u0001', 3]
	];
	const b = await xlsx([
		{ name: '시험/1', rows, widths: [10, 8] },
		{ name: '빈 시트', rows: [['머리']] }
	]);
	const book = await readXlsx(b);
	assert.deepEqual(
		book.tables.map((t) => t.name),
		['시험 1', '빈 시트']
	);
	const t = book.tables[0];
	assert.deepEqual(t.rows, [
		['값', '숫자'],
		['2.10', '9.8'],
		['00123', '0'],
		['=1+1', ''],
		['<a&b> "q"', '-1.5'],
		['탭\t줄\n바꿈', '3']
	]);
	assert.deepEqual(
		t.types.slice(1).map((r) => r[0]),
		['s', 's', 's', 's', 's'],
		'글 칸'
	);
	assert.deepEqual(
		t.types
			.slice(1)
			.map((r) => r[1])
			.filter(Boolean),
		['n', 'n', 'n', 'n'],
		'숫자 칸'
	);
	// 수식 칸이 없다 (=1+1 도 글)
	assert.ok(!t.formulas?.some((r) => r?.some(Boolean)));
	// 결과 보고서: 요약·취약점 시트, 전후 비교 시트는 켰을 때만
	const p = V.parseInput('tomcat 9.0.80\nnpm:lodash@4.17.20');
	const r = await V.check(fakeFetch(), p.targets, { now: NOW, eol });
	const rb = await readXlsx(await X.reportXlsx(r.reports));
	assert.deepEqual(
		rb.tables.map((x) => x.name),
		['요약', '취약점']
	);
	assert.deepEqual(
		rb.tables[1].rows,
		X.reportRows(r.reports).map((row) => row.map((v) => (v == null ? '' : String(v)))),
		'취약점 시트 = CSV 줄'
	);
	assert.deepEqual(rb.tables[0].rows[0], X.SUMMARY_COLUMNS);
	assert.deepEqual(rb.tables[0].rows[1].slice(0, 5), ['Apache Tomcat', '9.0.80', 'Maven', '4', '1']);
	const pair = await V.checkPair(fakeFetch(), V.parseInput('tomcat 9.0.80').targets, V.parseInput('tomcat 9.0.107').targets, { now: NOW, eol });
	const cb = await readXlsx(await X.reportXlsx(pair.after, { comparison: V.compareReports(pair.before, pair.after) }));
	assert.deepEqual(
		cb.tables.map((x) => x.name),
		['요약', '취약점', '전후 비교']
	);
	assert.deepEqual(cb.tables[2].rows[0], X.COMPARE_COLUMNS);
	assert.deepEqual(
		cb.tables[2].rows.slice(1).map((x) => x[3]),
		['해결', '해결', '남음', '남음', '남음'].slice(0, cb.tables[2].rows.length - 1)
	);
});
