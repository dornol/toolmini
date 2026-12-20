import { it } from 'vitest';
// springconf.ts 가 만든 DataSource 설정과 ddl.ts·entity.ts 가 만든 Java 엔티티를 실제 DB(PostgreSQL 17·MySQL 8.4·MariaDB 11.8·
// SQL Server 2022·Oracle Free 23)와 Spring Boot 3.5 로 띄워 본다: 연결되고, 엔티티는 ddl-auto=validate 를 통과해야 한다.
// 하는 일은 tests/fixtures/dbverify/run.sh (SQL Server 는 amd64 이미지라 Apple Silicon 에서는 에뮬레이션으로 돎)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeGen } from '../fixtures/dbverify/gen.mjs';

it('설정으로 연결되고 엔티티가 실제 스키마 검증(validate)을 통과한다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-db-'));
	const gen = path.join(tmp, 'gen');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(out);
	const cases = writeGen(gen);
	execFileSync('sh', [new URL('../fixtures/dbverify/run.sh', import.meta.url).pathname, gen, out], { stdio: 'ignore' });
	const res = Object.fromEntries(
		fs
			.readFileSync(path.join(out, 'results.txt'), 'utf8')
			.trim()
			.split('\n')
			.map((l) => l.split('\t'))
			.map(([n, st, msg]) => [n, { st, msg }])
	);
	const problems = [];
	for (const c of cases) {
		const r = res[c.name];
		const log = fs.readFileSync(path.join(out, c.name + '.log'), 'utf8');
		if (c.expect === 'OK') {
			if (r?.st !== 'OK') problems.push(`${c.name} (${c.url}): ${r?.msg}`);
			for (const e of c.entities ?? []) if (!new RegExp(`^ENTITY ${e} rows=\\d+$`, 'm').test(log)) problems.push(`${c.name}: 엔티티 ${e} 를 읽지 못함`);
		} else if (r?.st !== 'FAIL' || !log.includes(c.expect)) problems.push(`${c.name}: "${c.expect}" 로 실패해야 함 → ${r?.st} ${r?.msg}`);
	}
	assert.deepEqual(problems, []);
}, 3600000);
