/**
 * 취약점 검사 결과 내보내기: 엑셀(xlsx: 요약·취약점·전후 비교 시트, 칸 형식을 지켜서) · CSV(스크립트·시트) · Markdown(이슈·위키·보고서).
 * 실제 공격 취약점(KEV) 목록의 CSV 도. 화면의 거르기(높음 이상·고친 버전 있는 것만)와 상관없이 받은 결과를 모두 담는다.
 * CSV 는 칸 형식을 적을 수 없어 엑셀·LibreOffice 가 2.10 같은 두 마디 버전을 숫자 2.1 로 바꿔 연다: 엑셀로 볼 때는 xlsx 를 쓴다
 */
import { SEVERITY_LABEL, counts, total, upgradeTo, cvesOf, osvLink, compareText, idText, type Report, type Comparison, type IdReport } from './vuln';
import type { KevItem } from './kev';
import { xlsx, type XCell, type XSheet } from './xlsx-write';

/**
 * CSV 칸 하나: 쉼표·따옴표·줄바꿈은 따옴표로 감싸고, 엑셀이 수식으로 읽는 첫 글자(= + @ - 탭)는 ' 를 앞에 붙인다.
 * 음수처럼 보이는 숫자(-1.5)는 그대로 둔다
 */
export function csvCell(v: unknown): string {
	let s = v == null ? '' : String(v);
	if (/^[=+@\t\r]/.test(s) || /^-(?!\d+(\.\d+)?$)/.test(s)) s = `'${s}`;
	return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 엑셀이 한글을 깨지 않도록 UTF-8 BOM 과 CRLF */
export function csv(rows: unknown[][]): string {
	return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export const REPORT_COLUMNS = [
	'대상',
	'버전',
	'생태계',
	'취약점',
	'CVE',
	'등급',
	'점수',
	'고쳐진 버전',
	'다른 계열',
	'실제 공격(KEV 추가일)',
	'랜섬웨어',
	'EPSS',
	'공개일',
	'출처',
	'내용',
	'올릴 버전',
	'링크'
];

/** 취약점 한 건에 한 줄. 취약점이 없는 대상·상세를 생략한 대상도 한 줄씩 (목록 전체가 남도록). 배포판 자체(지원 종료)는 뺀다. 점수·EPSS 만 숫자 */
export function reportRows(reports: Report[]): XCell[][] {
	const rows: XCell[][] = [REPORT_COLUMNS];
	for (const r of reports) {
		if (r.target.os || r.target.series) continue;
		const t = r.target;
		const eco = t.pkgs[0]?.ecosystem ?? '';
		const up = upgradeTo(r.advice);
		const head = [t.label, t.version, eco];
		for (const f of r.findings)
			rows.push([
				...head,
				f.key,
				cvesOf(f).join(' '),
				SEVERITY_LABEL[f.severity],
				f.score ?? '',
				f.fixed ?? '',
				f.otherLine ? '예' : '',
				f.kev?.added ?? '',
				f.kev?.ransomware ? '예' : '',
				f.epss ? f.epss.score : '',
				f.published ?? '',
				f.sources.join(' · '),
				f.summary,
				up === '—' ? '' : up,
				osvLink(f.ids[0])
			]);
		if (r.skipped)
			rows.push([...head, '', '', '', '', '', '', '', '', '', '', '', `알려진 취약점 ${r.skipped}건: 너무 많아 상세는 실제 공격 중인 ${r.findings.length}건만 받음`, up === '—' ? '' : up, '']);
		else if (!r.findings.length) rows.push([...head, '', '', '없음', '', '', '', '', '', '', '', '', '알려진 취약점 없음', '', '']);
	}
	return rows;
}

export function reportCsv(reports: Report[]): string {
	return csv(reportRows(reports));
}

export const SUMMARY_COLUMNS = ['대상', '버전', '생태계', '취약점', '실제 공격', '심각', '높음', '보통', '낮음', '고친 버전 없음', '올릴 버전', '권고'];
export const COMPARE_COLUMNS = ['대상', '지금', '올린 뒤', '구분', '취약점', '등급', '실제 공격', '내용'];

/** 엑셀: 요약(대상마다 한 줄) · 취약점(CSV 와 같은 줄) · 전후 비교(켰을 때). 글 칸은 모두 글로 저장한다 */
export async function reportXlsx(reports: Report[], opt: { comparison?: Comparison | null } = {}, date = new Date()): Promise<Uint8Array> {
	const summary: XCell[][] = [SUMMARY_COLUMNS];
	for (const r of reports) {
		if (r.target.os || r.target.series) {
			summary.push([r.target.label, r.target.version, r.target.os ? '배포판' : '계열', null, null, null, null, null, null, null, '', r.advice.lines.map((l) => l.text).join('\n')]);
			continue;
		}
		const c = counts(r.findings);
		const up = upgradeTo(r.advice);
		summary.push([
			r.target.label,
			r.target.version,
			r.target.pkgs[0]?.ecosystem ?? '',
			total(r),
			c.kev,
			c.critical,
			c.high,
			c.medium,
			c.low,
			r.advice.noFix,
			up === '—' ? '' : up,
			r.advice.lines.map((l) => l.text).join('\n')
		]);
	}
	const sheets: XSheet[] = [
		{ name: '요약', rows: summary, widths: [28, 14, 10, 8, 9, 6, 6, 6, 6, 12, 16, 80] },
		{ name: '취약점', rows: reportRows(reports), widths: [28, 14, 10, 18, 18, 6, 6, 16, 8, 14, 8, 8, 11, 16, 60, 16, 44] }
	];
	const cmp = opt.comparison;
	if (cmp) {
		const rows: XCell[][] = [COMPARE_COLUMNS];
		for (const r of cmp.rows)
			for (const [kind, list] of [
				['해결', r.resolved],
				['새로 생김', r.added],
				['남음', r.kept]
			] as const)
				for (const f of list) rows.push([r.label, r.from ?? '(없음)', r.to ?? '(뺌)', kind, f.key, SEVERITY_LABEL[f.severity], f.kev?.added ?? '', f.summary]);
		sheets.push({ name: '전후 비교', rows, widths: [28, 14, 14, 10, 18, 6, 12, 60] });
	}
	return xlsx(sheets, date);
}

/** Markdown 표 칸: | 와 줄바꿈이 표를 깨지 않게 */
const md = (v: unknown) =>
	String(v ?? '')
		.replace(/\|/g, '\\|')
		.replace(/\r?\n/g, ' ');

/** 보고서 한 장: 요약 표 → (전후 비교) → 대상별 권고와 취약점 표 → 취약점 없는 것 */
export function reportMarkdown(reports: Report[], opt: { date: string; notes?: string[]; comparison?: Comparison | null; ids?: IdReport[] }): string {
	const pkgs = reports.filter((r) => !r.target.os && !r.target.series);
	const oses = reports.filter((r) => r.target.os || r.target.series);
	const withVulns = pkgs.filter((r) => total(r));
	const clean = pkgs.filter((r) => !total(r));
	const out = [`# 취약점 검사 결과`, '', `- 검사한 날: ${opt.date}`];
	if (pkgs.length) out.push(`- 대상 ${pkgs.length}개 중 ${withVulns.length}개에 취약점`);
	out.push('- 자료: OSV · CISA KEV · FIRST EPSS · endoflife.date', '');
	for (const n of opt.notes ?? []) out.push(`> ${n}`, '');
	for (const os of oses) {
		out.push(`## ${os.target.label} ${os.target.version}`, '');
		for (const l of os.advice.lines) out.push(`- ${l.text}`);
		out.push('');
	}
	if (withVulns.length) {
		out.push('## 요약', '', '| 대상 | 버전 | 취약점 | 실제 공격 | 심각 | 높음 | 올릴 버전 |', '| --- | --- | ---: | ---: | ---: | ---: | --- |');
		for (const r of withVulns) {
			const c = counts(r.findings);
			out.push(`| ${md(r.target.label)} | ${md(r.target.version)} | ${total(r)}${r.skipped ? ' (상세 생략)' : ''} | ${c.kev} | ${c.critical} | ${c.high} | ${md(upgradeTo(r.advice))} |`);
		}
		out.push('');
	}
	if (opt.comparison) out.push(compareText(opt.comparison), '');
	if (opt.ids?.length) out.push(idText(opt.ids), '');
	for (const r of withVulns) {
		const c = counts(r.findings);
		out.push(`## ${r.target.label} ${r.target.version}`, '');
		out.push(
			r.skipped
				? `알려진 취약점 ${r.skipped}건 (상세는 실제 공격 중인 ${r.findings.length}건만)`
				: `취약점 ${r.findings.length}건: 심각 ${c.critical} · 높음 ${c.high} · 보통 ${c.medium} · 낮음 ${c.low}${c.unknown ? ` · 등급 없음 ${c.unknown}` : ''}`,
			''
		);
		for (const l of r.advice.lines) out.push(`- ${l.text}`);
		if (r.findings.length) {
			out.push('', '| 취약점 | 등급 | 고쳐진 버전 | 실제 공격 | EPSS | 내용 |', '| --- | --- | --- | --- | ---: | --- |');
			for (const f of r.findings)
				out.push(
					`| [${md(f.key)}](${osvLink(f.ids[0])}) | ${SEVERITY_LABEL[f.severity]}${f.score != null ? ` ${f.score}` : ''} | ${md(f.fixed ?? '없음')}${f.otherLine ? ' (다른 계열)' : ''} | ${f.kev ? `${f.kev.added}${f.kev.ransomware ? ' · 랜섬웨어' : ''}` : ''} | ${f.epss ? `${(f.epss.score * 100).toFixed(1)}%` : ''} | ${md(f.summary)} |`
				);
		}
		out.push('');
	}
	if (clean.length) out.push(`## 알려진 취약점 없음 (${clean.length}개)`, '', clean.map((r) => `${r.target.label} ${r.target.version}`).join(', '), '');
	return (
		out
			.join('\n')
			.replace(/\n{3,}/g, '\n\n')
			.trim() + '\n'
	);
}

export const KEV_COLUMNS = ['CVE', '추가일', '업체', '제품', '이름', '랜섬웨어', '조치 기한', '조치', '설명', 'CWE', '내 제품'];

/** 실제 공격 취약점 목록 (화면에 거른 그대로) */
export function kevCsv(items: KevItem[], mine: (x: KevItem) => boolean = () => false): string {
	return csv([KEV_COLUMNS, ...items.map((x) => [x.cve, x.added, x.vendor, x.product, x.name, x.ransomware ? '예' : '', x.due ?? '', x.action, x.description, x.cwes.join(' '), mine(x) ? '예' : ''])]);
}

/** 이 컴퓨터 시각의 오늘 (YYYY-MM-DD) */
export function today(now = new Date()): string {
	return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** 내려받을 파일 이름: vuln-2026-12-22.csv */
export const exportName = (base: string, date: string, ext: string) => `${base}-${date}.${ext}`;
