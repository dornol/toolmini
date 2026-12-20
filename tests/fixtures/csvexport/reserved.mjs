// reserved/<db>.txt (실제 DB 가 따옴표 없는 열·표 이름으로 거부한 단어) → src/lib/sql-reserved.ts
// node tests/fixtures/csvexport/reserved.mjs
import fs from 'node:fs';

const DBS = ['postgresql', 'mysql', 'mariadb', 'sqlserver', 'oracle'];
export const read = (db) => fs.readFileSync(new URL(`reserved/${db}.txt`, import.meta.url), 'utf8').split('\n').filter(Boolean);

export function source() {
	const lines = [
		'// 만든 파일: tests/fixtures/csvexport/reserved.mjs 가 reserved/*.txt 로 만든다. 손으로 고치지 않는다.',
		'// PostgreSQL 17·MySQL 8.4·MariaDB 11.8·SQL Server 2022·Oracle Free 23 이 따옴표 없는 열·표 이름으로 거부한 단어 (소문자)',
		'',
		'const set = (s: string) => new Set(s.split(\' \'));'
	];
	for (const db of DBS) lines.push(`export const RESERVED_${db.toUpperCase()} = set('${read(db).join(' ')}');`);
	lines.push(
		'',
		"export type ReservedDb = 'postgresql' | 'mysql' | 'mariadb' | 'sqlserver' | 'oracle';",
		'const BY: Record<ReservedDb, Set<string>> = { postgresql: RESERVED_POSTGRESQL, mysql: RESERVED_MYSQL, mariadb: RESERVED_MARIADB, sqlserver: RESERVED_SQLSERVER, oracle: RESERVED_ORACLE };',
		'',
		'/** 이 DB 들 중 하나라도 따옴표 없이 쓸 수 없는 이름인지 */',
		'export const isReserved = (name: string, dbs: ReservedDb[]) => dbs.some((d) => BY[d].has(name.toLowerCase()));',
		''
	);
	return lines.join('\n');
}

if (process.argv[1]?.endsWith('reserved.mjs')) fs.writeFileSync(new URL('../../../src/lib/sql-reserved.ts', import.meta.url), source());
