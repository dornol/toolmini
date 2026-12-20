import { it } from 'vitest';
// /csv 내보내기를 읽는 쪽 프로그램으로 확인한다 (tests/fixtures/csvexport, make.sh·Docker 시험 csvexport 가 만듦):
// SQL → PostgreSQL·MySQL·MariaDB·SQL Server·Oracle 에 CREATE·INSERT 후 다시 읽은 값, CSV → Python csv·LibreOffice, Markdown → cmark-gfm
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MAIN, SMALL, DBS, CSVS } from '../fixtures/csvexport/gen.mjs';
import { source } from '../fixtures/csvexport/reserved.mjs';
import * as C from '../../src/lib/csv.ts';

const read = (f) => fs.readFileSync(new URL(`../fixtures/csvexport/${f}`, import.meta.url), 'utf8');
const json = (f) => JSON.parse(read(f));
const KIND = ['num', 'str', 'str', 'date', 'str', 'str', 'num', 'num', 'bool', 'datetime', 'str', 'str', 'str', 'str'];
const normDT = (v) => {
	const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?/.exec(v);
	return m ? `${m[1]} ${m[2]}${m[3] ?? ':00'}` : v;
};
/** DB 가 돌려준 값을 원본과 견줄 꼴로 */
function same(got, want, kind) {
	if (want === '') return got === null;
	if (got === null) return false;
	if (kind === 'num') return Number(got) === Number(want);
	if (kind === 'bool') return ['t', '1', 'true'].includes(got.toLowerCase()) === (want === 'TRUE');
	if (kind === 'date') return got.slice(0, 10) === want;
	if (kind === 'datetime') return normDT(got) === normDT(want);
	return got === want;
}

it('src/lib/sql-reserved.ts 는 DB 가 거부한 단어 목록(reserved/*.txt)으로 만든 그대로', () => {
	assert.equal(fs.readFileSync(new URL('../../src/lib/sql-reserved.ts', import.meta.url), 'utf8'), source());
});

it('SQL: 5개 DB 모두 오류 없이 들어가고, 다시 읽은 값이 원본과 같다 (예약어 열·표 이름, 큰 소수, 날짜, 4000자 넘는 글, 따옴표·역슬래시·줄바꿈)', () => {
	for (const db of DBS) {
		const r = json(`db/${db}.json`);
		assert.deepEqual(r.errors, [], db);
		const t = r.tables.csv_export;
		assert.equal(typeof t, 'object', `${db}: ${t}`);
		assert.equal(t.rows.length, MAIN.length - 1, db);
		const diff = [];
		t.rows.forEach((row, i) =>
			row.forEach((v, j) => {
				if (!same(v, MAIN[i + 1][j], KIND[j])) diff.push(`${db} ${i + 1}행 ${MAIN[0][j]}: ${JSON.stringify(v)?.slice(0, 40)} ≠ ${JSON.stringify(MAIN[i + 1][j]).slice(0, 40)}`);
			})
		);
		assert.deepEqual(diff, []);
		assert.deepEqual(r.tables.group.rows, SMALL.slice(1), db);
	}
	// 예약어는 따옴표 + DB 가 접는 꼴로 (Oracle 대문자), 열 타입
	const ora = json('db/oracle.json').tables.csv_export.columns;
	assert.deepEqual(ora.slice(0, 4), ['NO NUMBER', 'ORDER VARCHAR2', 'USER VARCHAR2', 'DATE DATE']);
	assert.equal(ora[11], '긴글 CLOB');
	assert.equal(json('db/sqlserver.json').tables.csv_export.columns[11], '긴글 nvarchar');
	assert.equal(json('db/mysql.json').tables.csv_export.columns[11], '긴글 TEXT');
});

it('CSV: Python csv 는 네 가지 모두 원본 그대로 읽는다 (="…" 보존은 엑셀용이라 글자 그대로 보임)', () => {
	const py = json('csv/python.json');
	assert.deepEqual(Object.keys(py).sort(), Object.keys(CSVS).sort());
	for (const [n, rows] of Object.entries(py)) {
		if (!n.includes('keepzeros')) {
			assert.deepEqual(rows, MAIN, n);
			continue;
		}
		rows.forEach((r, i) =>
			r.forEach((v, j) => {
				const w = MAIN[i][j];
				if (v !== w) assert.ok(v === `="${w}"` || v === `="${w.replace(/"/g, '""')}"`, `${n} ${i}행 ${j}열 ${v}`);
			})
		);
	}
});

it('CSV: LibreOffice 로 열면 날짜·참거짓·숫자로 바뀌고, 엑셀용 보존을 켜면 앞자리 0 과 = 로 시작하는 글자가 지켜진다', () => {
	const lo = json('csv/libreoffice.json');
	for (const [n, rows] of Object.entries(lo)) {
		const keep = n.includes('keepzeros');
		rows.forEach((r, i) =>
			MAIN[i].forEach((w, j) => {
				const v = r[j] ?? null;
				const where = `${n} ${i}행 ${MAIN[0][j]}`;
				if (i === 0 || w === '') return assert.equal(v ?? '', w, where);
				if (v && typeof v === 'object') return assert.equal(w.length > 10 ? normDT(v.date) : v.date.slice(0, 10), w.length > 10 ? normDT(w) : w, where); // 날짜로 읽힘
				if (typeof v === 'boolean') return assert.equal(String(v).toUpperCase(), w, where);
				if (typeof v === 'number') {
					// 숫자로 읽힘: 앞자리 0 은 엑셀용 보존을 켰을 때만 남는다, =1+1 은 보존을 안 켜면 계산된다
					if (w === '=1+1') return assert.ok(!keep && v === 2, where);
					assert.ok(!keep || !/^0\d/.test(w), where);
					return assert.equal(v, Number(w), where);
				}
				assert.equal(v, w.replace(/\r\n/g, '\n'), where); // 칸 안의 CRLF 는 LF 로
			})
		);
	}
	assert.equal(lo['comma-keepzeros-crlf'][1][5], '01012345678');
	assert.equal(lo['comma-keepzeros-crlf'][7][10], '=1+1');
});

it('Markdown: cmark-gfm 이 그린 표의 칸 글자가 원본과 같다 (앞뒤 공백만 표 규칙대로 잘림), 머리글 없이도 표', () => {
	const cells = (html) =>
		[...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) =>
			[...m[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) =>
				c[1]
					.replace(/<br \/>|<br>/g, '\n')
					.replace(/&lt;/g, '<')
					.replace(/&gt;/g, '>')
					.replace(/&quot;/g, '"')
					.replace(/&amp;/g, '&')
			)
		);
	const want = (rows) => rows.map((r) => r.map((v) => v.replace(/\r\n|\r/g, '\n').trim()));
	const h = cells(read('md/header.html'));
	assert.deepEqual(h, want([C.headers({ rows: MAIN }), ...MAIN.slice(1)]));
	const n = cells(read('md/noheader.html'));
	assert.deepEqual(n, want([MAIN[0].map((_, i) => C.colName(i)), ...MAIN.slice(1)]));
});
