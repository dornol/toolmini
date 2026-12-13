import { it } from 'vitest';
// 정답: tests/fixtures/csv/make.sh — openpyxl 이 읽은 셀 값, LibreOffice 가 내보낸 CSV·손상된 CSV
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as C from '../../src/lib/csv.ts';
const F = new URL('../fixtures/csv/', import.meta.url).pathname;
const bytes = (f) => new Uint8Array(fs.readFileSync(F + f));
const truth = (f) => JSON.parse(fs.readFileSync(F + f, 'utf8'));

/** openpyxl 값 ↔ 우리 문자열 비교용 */
function norm(v) {
	if (v === null) return '';
	if (v === true) return 'TRUE';
	if (v === false) return 'FALSE';
	return String(v);
}
function sameNumber(a, b) {
	// gen.py 는 0시 0분 0초 datetime 을 날짜만 적는다
	return a === b || a === `${b} 00:00:00` || (b !== '' && !isNaN(+a) && +a === +b);
}

for (const f of ['orders-lo', 'orders-openpyxl']) {
	it(`xlsx 셀 값이 openpyxl 과 같다 (${f})`, async () => {
		const book = await C.readXlsx(bytes(`${f}.xlsx`));
		const want = truth(`${f}.values.json`);
		assert.deepEqual(book.tables.map((t) => t.name), Object.keys(want));
		for (const t of book.tables) {
			const w = want[t.name];
			assert.equal(t.rows.length, w.length, t.name);
			w.forEach((row, i) =>
				row.forEach((v, j) => {
					const got = t.rows[i][j] ?? '';
					assert.ok(sameNumber(got, norm(v)), `${f} ${t.name} ${C.colName(j)}${i + 1}: ${JSON.stringify(got)} ≠ ${JSON.stringify(v)}`);
				})
			);
		}
		const o = book.tables[0];
		assert.equal(o.types[1][5], 'd'); // 주문일
		assert.equal(o.rows[1][6], '2026-03-05 09:30:15');
		assert.equal(o.rows[3][6], '2000-02-29 00:00:00');
		assert.equal(o.types[1][0], 's'); // 텍스트 서식 00123
		assert.equal(o.rows[3][8], '줄\n바꿈');
	});
}

it('수식: LibreOffice 는 계산값을 저장하고 openpyxl 은 안 한다', async () => {
	const lo = (await C.readXlsx(bytes('orders-lo.xlsx'))).tables[0];
	assert.equal(lo.rows[1][10], '24000');
	assert.equal(lo.formulas[1][10], 'D2*2');
	const op = (await C.readXlsx(bytes('orders-openpyxl.xlsx'))).tables[0];
	assert.equal(op.types[1][10], 'f');
	const notes = C.inspect(op, true);
	assert.ok(notes.some((n) => /계산값이 없는 수식 3개/.test(n.title)), notes.map((n) => n.title).join('\n'));
	// 19·16자리 카드번호를 숫자 셀로 저장 → 뒷자리 잘림 경고 (지수 표기 경고는 따로 내지 않음)
	for (const ns of [notes, C.inspect(lo, true)]) {
		const ts = ns.map((n) => n.title);
		assert.ok(ts.some((x) => /카드번호.*16자리 이상 숫자 3개/.test(x)), ts.join('\n'));
		assert.ok(!ts.some((x) => /지수 표기|전화/.test(x)), ts.join('\n'));
	}
});

it('CSV 인코딩·구분자 판별: UTF-8·BOM·CP949 가 같은 표', () => {
	const books = ['orders-utf8.csv', 'orders-utf8-bom.csv', 'orders-cp949.csv'].map((f) => C.readCsv(bytes(f)));
	assert.deepEqual(books.map((b) => b.encoding), ['UTF-8', 'UTF-8 (BOM)', 'CP949 (EUC-KR)']);
	for (const b of books) {
		assert.equal(b.delimiter, ',');
		assert.deepEqual(b.tables[0].rows, books[0].tables[0].rows);
	}
	const r = books[0].tables[0].rows;
	assert.equal(r.length, 4);
	assert.equal(r[1][8], '쉼표, 있음');
	assert.equal(r[2][8], '따옴표 "강조"');
	assert.equal(r[3][8], '줄\n바꿈');
	// LibreOffice 가 보이는 대로 저장한 지수 표기 → 경고
	assert.ok(C.inspect(books[0].tables[0], true).some((n) => /카드번호.*지수 표기 숫자 2개/.test(n.title)));
});

it('엑셀이 망가뜨린 CSV: 앞자리 0·지수 표기', () => {
	const src = C.readCsv(bytes('damaged-source.csv')).tables[0];
	const dmg = C.readCsv(bytes('damaged.csv')).tables[0];
	assert.equal(src.rows[1][1], '01012345678');
	assert.equal(dmg.rows[1][1], '1012345678'); // LibreOffice 가 실제로 지운 0
	assert.equal(dmg.rows[1][3], '6236');
	assert.deepEqual(C.inspect(src, true), []);
	const t = C.inspect(dmg, true).map((n) => n.title);
	assert.ok(t.some((x) => /전화.*앞 0 이 빠진 값 2개/.test(x)), t.join('\n'));
	assert.ok(t.some((x) => /우편번호.*4자리 우편번호 2개/.test(x)));
	assert.ok(t.some((x) => /카드번호.*지수 표기 숫자 2개/.test(x)));
});

it('변환: JSON·SQL·Markdown·CSV', async () => {
	const t = (await C.readXlsx(bytes('orders-lo.xlsx'))).tables[0];
	const j = JSON.parse(C.toJson(t, { header: true, infer: true }));
	assert.equal(j.length, 3);
	assert.equal(j[0]['주문번호'], '00123'); // 텍스트는 글자 그대로
	assert.equal(j[0]['금액'], 12000);
	assert.equal(j[0]['결제'], true);
	assert.equal(j[0]['주문일'], '2026-03-05');
	assert.equal(typeof j[0]['카드번호'], 'string'); // 1.23456789012346E+18 은 숫자로 바꾸지 않음

	const pg = C.toSql(t, { header: true, table: 'orders', dialect: 'postgresql', batch: 100, create: true });
	assert.match(pg, /CREATE TABLE orders \(\n  "주문번호" VARCHAR\(10\),/);
	assert.match(pg, /"금액" DECIMAL\(18,1\)/);
	assert.match(pg, /"주문일" DATE/);
	assert.match(pg, /"결제" BOOLEAN/);
	assert.match(pg, /VALUES\n  \('00123', '김민준', '01012345678', 12000, 0\.125, '2026-03-05', '2026-03-05 09:30:15', '[^']+', '쉼표, 있음', TRUE, 24000\),/);
	assert.match(pg, /'따옴표 "강조"'/);
	const my = C.toSql(t, { header: true, table: 'orders', dialect: 'mysql', batch: 2, create: false });
	assert.equal((my.match(/^INSERT/gm) ?? []).length, 2);
	assert.match(my, /INSERT INTO `orders` \(`주문번호`/);
	const ora = C.toSql(t, { header: true, table: 'orders', dialect: 'oracle', batch: 100, create: false });
	assert.equal((ora.match(/^INSERT/gm) ?? []).length, 3);
	assert.match(ora, /DATE '2026-03-05', TIMESTAMP '2026-03-05 09:30:15'/);
	assert.match(C.toSql(t, { header: true, table: 'dbo.orders', dialect: 'sqlserver', batch: 100, create: false }), /INSERT INTO dbo\.orders .*\n  \('00123', N'김민준'/);

	const md = C.toMarkdown(t, true).split('\n');
	assert.equal(md[0], '| 주문번호 | 고객명 | 전화 | 금액 | 할인율 | 주문일 | 주문시각 | 카드번호 | 메모 | 결제 | 합계 |');
	assert.match(md[1], /^\| --- \| --- \| --- \| ---: \| ---: \|/);
	assert.match(md[4], /줄<br>바꿈/);

	const csv = C.toCsv(t, { delimiter: ',', header: true, keepZeros: true, crlf: true });
	assert.match(csv, /\r\n="00123",김민준,="01012345678",12000/);
	// 다시 읽으면 같은 표 (keepZeros 없이)
	const back = C.readCsv(C.toCsv(t, { delimiter: ',', header: true, keepZeros: false, crlf: false })).tables[0];
	assert.deepEqual(back.rows, t.rows);
});

it('작은 경우들', () => {
	assert.equal(C.sniffDelimiter('a;b;c\n1;2;3\n'), ';');
	assert.equal(C.sniffDelimiter('a\tb\n1\t2\n'), '\t');
	assert.equal(C.sniffDelimiter('이름,메모\n김,"a;b;c"\n'), ',');
	assert.deepEqual(C.parseCsv('a,"b\r\nc",d\r\n'), [['a', 'b\r\nc', 'd']]);
	assert.equal(C.colName(0), 'A');
	assert.equal(C.colName(27), 'AB');
	assert.equal(C.colIndex('AB12'), 27);
	assert.equal(C.serialToIso(45000, 'date'), '2023-03-15');
	assert.equal(C.serialToIso(0.5, 'time'), '12:00:00');
	assert.equal(C.serialToIso(0, 'date', true), '1904-01-01');
	assert.equal(C.isDateFormat('0.0%'), null);
	assert.equal(C.isDateFormat('[$-412]yyyy"년" m"월" d"일"'), 'date');
	assert.equal(C.isDateFormat('mm:ss'), 'time');
	assert.equal(C.isDateFormat('#,##0;[Red]-#,##0'), null);
	assert.equal(C.typed('007'), '007');
	// 한 열에 00123 과 124 가 섞이면 열 전체를 글자로
	const mix = C.readCsv('번호,금액\n00123,10\n124,20\n').tables[0];
	assert.deepEqual(JSON.parse(C.toJson(mix, { header: true, infer: true })), [{ 번호: '00123', 금액: 10 }, { 번호: '124', 금액: 20 }]);
	assert.match(C.toSql(mix, { header: true, table: 't', dialect: 'postgresql', batch: 10, create: true }), /번호" VARCHAR\(10\)[\s\S]*\('00123', 10\),\n  \('124', 20\)/);
	assert.equal(C.typed('12.50'), 12.5);
	assert.equal(C.typed('1234567890123456'), '1234567890123456');
	const ragged = C.inspect(C.readCsv('a,b,c\n1,2,3\n4,5\n6,7,8\n').tables[0], true);
	assert.ok(ragged.some((n) => /칸 수가 다른 줄 1개/.test(n.title) && n.rows[0] === 3));
	assert.ok(C.inspect(C.readCsv('이름\nì•ˆë…•\n').tables[0], true).some((n) => /깨진 한글/.test(n.title)));
	assert.ok(C.inspect(C.readCsv('코드\n2-Jan\n').tables[0], true).some((n) => /날짜로 바뀐 값/.test(n.title)));
});
