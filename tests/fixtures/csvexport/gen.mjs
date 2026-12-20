// csv.ts 내보내기 확인용 표(합성)와, 그 표를 우리 코드로 내보낸 결과를 만든다.
// node gen.mjs <폴더> → <db>.sql·<db>.tables.txt (Run.java 가 실행), csv/*.csv (Python·LibreOffice 가 읽음), md/*.md (cmark-gfm 이 그림)
import fs from 'node:fs';
import path from 'node:path';
import * as C from '../../../src/lib/csv.ts';

const LONG_KO = '가나다라마바사아자차'.repeat(200); // 2000자, UTF-8 6000바이트
const LONG_EN = 'abcdefghij'.repeat(450); // 4500자

/** 머리글 + 행 (모두 글자. 엑셀에서 읽은 것처럼 types 는 없음) */
export const MAIN = [
	['no', 'order', 'user', 'date', '이름', '전화', '금액', '비율', '사용', '시각', '메모', '긴글', '빈열', '메모'],
	['1', 'A-1', 'kim', '2026-03-05', '김민준', '01012345678', '123456789012345', '0.125', 'TRUE', '2026-03-05 09:30:15', "it's", 'short', '', '같은 이름'],
	['2', 'A-2', 'lee', '2026-12-31', '이서연 😀', '0212345678', '0.12345678901234', '1', 'FALSE', '2026-03-05T23:59:59', 'C:\\temp\\new', LONG_KO, '', ''],
	['3', 'A-3', '', '', '박', '', '-1.5', '-0.5', '', '', 'a|b', LONG_EN, '', 'x'],
	['4', 'A-4', 'o\'brien', '2024-02-29', '최', '00100', '', '', 'TRUE', '2024-02-29 00:00:00', '줄\n바꿈', '', '', ''],
	['5', 'A-5', 'tab', '1999-01-01', '정', '1', '7', '2', 'FALSE', '1999-01-01 12:00', 'tab\there', 'ok', '', ''],
	['6', 'A-6', 'sp', '2000-01-01', '강', '2', '8', '3', 'TRUE', '2000-01-01 00:00:01', '  앞뒤 공백  ', '', '', ''],
	['7', 'A-7', 'eq', '2000-01-02', '조', '3', '9', '4', 'FALSE', '2000-01-02 00:00:02', '=1+1', '', '', ''],
	['8', 'A-8', 'dq', '2000-01-03', '윤', '4', '10', '5', 'TRUE', '2000-01-03 00:00:03', '"따옴표" 와 ""', '', '', ''],
	['9', 'A-9', 'md', '2000-01-04', '장', '5', '11', '6', 'FALSE', '2000-01-04 00:00:04', '<b>굵게</b> *별* _밑줄_ `코드` [링크](x) \\| ~~취소~~ &amp; #1', '', '', ''],
	['10', 'A-10', 'bs', '2000-01-05', '임', '6', '12', '7', 'TRUE', '2000-01-05 00:00:05', 'ends with \\', '', '', ''],
	['11', 'A-11', 'semi', '2000-01-06', '한', '7', '13', '8', 'FALSE', '2000-01-06 00:00:06', 'a;b', '', '', ''],
	['12', 'A-12', 'crlf', '2000-01-07', '오', '8', '14', '9', 'TRUE', '2000-01-07 00:00:07', '윈도\r\n줄바꿈', '', '', ''],
	['13', 'A-13', 'zero', '2000-01-08', '서', '9', '0', '0', 'FALSE', '2000-01-08 00:00:08', '0', '', '', '']
];
/** 표 이름도 예약어 */
export const SMALL = [
	['id', 'value'],
	['1', 'one'],
	['2', '둘']
];

export const table = (rows) => ({ name: 't', rows: rows.map((r) => [...r]) });
export const TABLES = [
	{ name: 'csv_export', rows: MAIN },
	{ name: 'group', rows: SMALL }
];
const DIALECT = { postgresql: 'postgresql', mysql: 'mysql', mariadb: 'mysql', sqlserver: 'sqlserver', oracle: 'oracle' };
export const DBS = Object.keys(DIALECT);

export const CSVS = {
	'comma-lf': { delimiter: ',', header: true, keepZeros: false, crlf: false },
	'tab-lf': { delimiter: '\t', header: true, keepZeros: false, crlf: false },
	'semicolon-crlf': { delimiter: ';', header: true, keepZeros: false, crlf: true },
	'comma-keepzeros-crlf': { delimiter: ',', header: true, keepZeros: true, crlf: true }
};

export function write(dir) {
	for (const db of DBS) {
		const stmts = [];
		const names = [];
		for (const t of TABLES) {
			const sql = C.toSql(table(t.rows), { header: true, table: t.name, dialect: DIALECT[db], batch: 5, create: true });
			// 문장 나누기: CREATE 는 ");\n" 로, INSERT 는 줄 머리로
			const parts = sql.split(/;\n(?=INSERT INTO |CREATE TABLE )/).map((s, i, a) => (i < a.length - 1 ? s + ';' : s));
			stmts.push(...parts);
			names.push(`${t.name}\t${/^CREATE TABLE (.+?) \(/.exec(sql)[1]}`);
		}
		fs.writeFileSync(path.join(dir, `${db}.sql`), stmts.join('\n;;\n') + '\n');
		fs.writeFileSync(path.join(dir, `${db}.tables.txt`), names.join('\n') + '\n');
	}
	fs.mkdirSync(path.join(dir, 'csv'), { recursive: true });
	for (const [n, o] of Object.entries(CSVS)) fs.writeFileSync(path.join(dir, 'csv', `${n}.csv`), C.toCsv(table(MAIN), o));
	fs.mkdirSync(path.join(dir, 'md'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'md', 'header.md'), C.toMarkdown(table(MAIN), true) + '\n');
	fs.writeFileSync(path.join(dir, 'md', 'noheader.md'), C.toMarkdown(table(MAIN.slice(1)), false) + '\n');
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) write(process.argv[2]);
