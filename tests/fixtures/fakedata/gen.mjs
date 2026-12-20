// 각 DB 의 DDL 을 fakedata.ts parseDdl 로 읽고 1200행을 만들어 INSERT 문(<db>.insert.sql)·기대값(<db>.expect.json)·읽어 올 SELECT(<db>.select.sql)를 쓴다.
// raw_text 컬럼은 따옴표·역슬래시·한글·이모지·줄바꿈이 섞인 고정값으로 바꾼다 (vitest 안에서 부름)
import fs from 'node:fs';
import path from 'node:path';
import * as F from '../../../src/lib/fakedata.ts';

export const ROWS = 1200;
export const SEED = 'toolmini-fakedata';
export const TRICKY = "it's \\ & &name 백슬래시 \"큰따옴표\" 😀 % _ ; --\n둘째 줄\ttab";
export const DBS = { postgresql: 'postgresql', mysql: 'mysql', mariadb: 'mysql', sqlserver: 'sqlserver', oracle: 'oracle' };

export function build(db) {
	const dialect = DBS[db];
	const ddl = fs.readFileSync(new URL(`${db === 'mariadb' ? 'mysql' : db}.sql`, import.meta.url), 'utf8');
	const t = F.parseDdl(ddl);
	const cols = t.columns.map((c) => (c.name === 'raw_text' ? { ...c, gen: 'constant', params: { value: TRICKY } } : c));
	// 몇 컬럼은 NULL 도 섞는다
	for (const c of cols) if (['phone', 'memo', 'amount', 'start_time', 'UserNote'].includes(c.name)) c.nullPct = 20;
	const rows = F.generate(cols, ROWS, SEED);
	return { t, cols, rows, sql: F.toSql(cols, rows, { dialect, table: t.table, batch: 500 }), json: JSON.parse(F.toJson(cols, rows)), csv: F.toCsv(cols, rows) };
}

const SELECT = {
	postgresql: () => 'SELECT row_to_json(t) FROM fake_member t ORDER BY id;',
	mysql: (cols) => `SELECT JSON_OBJECT(${cols.map((c) => `'${c.name}', \`${c.name}\``).join(', ')}) FROM fake_member ORDER BY id;`,
	sqlserver: () => 'SET NOCOUNT ON; SELECT (SELECT t.* FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES) FROM fake_member t ORDER BY id;',
	oracle: () => 'SELECT JSON_OBJECT(* RETURNING CLOB) FROM fake_member ORDER BY id;'
};

export function writeGen(dir) {
	fs.mkdirSync(dir, { recursive: true });
	const out = {};
	for (const db of Object.keys(DBS)) {
		const b = build(db);
		fs.writeFileSync(path.join(dir, `${db}.insert.sql`), b.sql);
		fs.writeFileSync(path.join(dir, `${db}.select.sql`), SELECT[DBS[db]](b.cols) + '\n');
		fs.writeFileSync(path.join(dir, `${db}.expect.json`), JSON.stringify(b.json));
		if (db === 'postgresql') fs.writeFileSync(path.join(dir, 'data.csv'), b.csv);
		out[db] = b;
	}
	return out;
}
