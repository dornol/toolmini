import { it } from 'vitest';
// tests/fixtures/sqlbind/run.sh: 5개 DB 에 MyBatis·JdbcTemplate·Hibernate 로 넣으며 로그를 남기고, 지금의 sql.ts 로 채운 SQL 을 넣어 비교한다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

it('로그를 채운 SQL 로 넣은 행이 드라이버로 넣은 행과 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-sqlbind-'));
	execFileSync('sh', [new URL('../fixtures/sqlbind/run.sh', import.meta.url).pathname, out], { stdio: 'ignore' });
	for (const db of ['postgresql', 'mysql', 'mariadb', 'sqlserver', 'oracle']) {
		const r = JSON.parse(fs.readFileSync(path.join(out, `${db}.check.json`), 'utf8'));
		assert.deepEqual(r.errors, [], db);
		assert.deepEqual(r.diffs.filter((d) => !d.missing), [], db);
		assert.equal(r.diffs.length, 8, db);
	}
	fs.rmSync(out, { recursive: true, force: true });
}, 1500000);
