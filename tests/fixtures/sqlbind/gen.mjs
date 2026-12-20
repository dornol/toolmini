// logs/<db>.log(실제 MyBatis·JdbcTemplate·Hibernate 로그)를 sql.ts 로 읽어 값을 채운 SQL 을 만든다 (표 이름만 t → t_lit)
// 사용: node gen.mjs <폴더>  → <폴더>/<db>.lit.sql (문장 사이 "\n;;\n")
import fs from 'node:fs';
import path from 'node:path';
import * as Q from '../../../src/lib/sql.ts';

export const DBS = { postgresql: 'postgresql', mysql: 'mysql', mariadb: 'mariadb', oracle: 'plsql', sqlserver: 'transactsql' };

export function literalSql(log, dialect) {
	return Q.parseLog(log).map((s) => {
		const b = Q.bind(s.sql, s.params, dialect);
		return { source: s.source, line: s.line, sql: b.sql.replace(/^(insert\s+into\s+)t(\s*\()/i, '$1t_lit$2'), missing: b.missing, unknown: b.unknown };
	});
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const dir = process.argv[2];
	for (const [db, dialect] of Object.entries(DBS)) {
		const f = path.join(dir, 'logs', `${db}.log`);
		if (!fs.existsSync(f)) continue;
		const out = literalSql(fs.readFileSync(f, 'utf8'), dialect);
		// 로그에 값이 없는 자리(MyBatis 의 byte[] 처럼)가 있는 문장은 채울 수 없어 실행하지 않는다
		fs.writeFileSync(path.join(dir, `${db}.lit.sql`), out.filter((s) => !s.unknown && !s.missing).map((s) => s.sql).join('\n;;\n') + '\n');
	}
}
