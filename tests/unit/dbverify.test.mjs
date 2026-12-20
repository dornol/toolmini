import { it } from 'vitest';
// 실제 DB 에 띄워 본 마지막 결과(../fixtures/dbverify/results.txt, Docker 테스트 dbverify 와 같은 run.sh)가 지금 사례 목록과 맞는지,
// 그리고 SQL Server 기본 설정(encrypt=true)이 springconf 의 안내대로 PKIX 로 실패했는지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as S from '../../src/lib/springconf.ts';
import { writeGen } from '../fixtures/dbverify/gen.mjs';

const FX = new URL('../fixtures/dbverify/', import.meta.url);

it('저장한 실제 실행 결과: 기대한 사례는 모두 연결·validate 통과, SQL Server 기본값만 PKIX 로 실패', () => {
	const cases = writeGen(fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-dbgen-')));
	const rows = fs
		.readFileSync(new URL('results.txt', FX), 'utf8')
		.trim()
		.split('\n')
		.map((l) => l.split('\t'));
	assert.deepEqual(
		rows.map(([n]) => n),
		cases.map((c) => c.name)
	);
	for (const c of cases) {
		const [, st, msg] = rows.find(([n]) => n === c.name);
		if (c.expect === 'OK') assert.equal(st, 'OK', `${c.name}: ${msg}`);
		else assert.ok(st === 'FAIL' && /trustServerCertificate|PKIX/.test(msg), `${c.name}: ${msg}`);
	}
	// 그 실패는 springconf 가 미리 알리는 것
	const f = S.defaultForm('sqlserver');
	assert.ok(S.buildEntries(f, '3').notes.some((n) => n.includes('PKIX path building failed')));
	const v = fs.readFileSync(new URL('versions.txt', FX), 'utf8');
	for (const x of ['PostgreSQL 17', 'MySQL 8.4', 'MariaDB 11.8', 'Microsoft SQL Server 2022', 'Oracle', 'spring-boot-3.5', 'hibernate-core-6.6']) assert.ok(v.includes(x), x);
});
