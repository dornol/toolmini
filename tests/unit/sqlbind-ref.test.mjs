import { it } from 'vitest';
// sql.ts 의 "로그에 값 채우기"를 실제 DB 로 맞춘다 (tests/fixtures/sqlbind, run.sh·Docker 시험 sqlbind 가 만듦):
// Spring Boot 3.5 앱이 같은 값을 MyBatis·JdbcTemplate·Hibernate 로 5개 DB 에 넣으며 남긴 실제 로그(logs/)를 우리가 채운 SQL(lit/)로
// 다시 넣었을 때 열마다 같았다(results/). 값을 모르는 byte[](MyBatis·JdbcTemplate 은 [B@… 로 찍음) 문장만 실행하지 않는다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as Q from '../../src/lib/sql.ts';
import { DBS, literalSql } from '../fixtures/sqlbind/gen.mjs';

const read = (f) => fs.readFileSync(new URL(`../fixtures/sqlbind/${f}`, import.meta.url), 'utf8');

it('5개 DB: 로그를 채운 SQL 로 넣은 행이 드라이버로 넣은 행과 열마다 같다 (따옴표·백슬래시·한글·이모지·줄바꿈·큰 수·날짜·시각·바이트)', () => {
	for (const db of Object.keys(DBS)) {
		const r = JSON.parse(read(`results/${db}.json`));
		assert.deepEqual(r.errors, [], db);
		assert.deepEqual(r.diffs.filter((d) => !d.missing), [], db);
		// 빠진 행은 값을 모르는 byte[] 가 있는 문장 (MyBatis 1000+k·JdbcTemplate 2000+k), Hibernate 는 바이트도 찍어 모두 채운다
		const stmts = literalSql(read(`logs/${db}.log`), DBS[db]);
		const unknownIds = stmts.filter((s) => s.unknown).map((s) => Number(/VALUES \((\d+)/i.exec(s.sql)[1]));
		assert.deepEqual(r.diffs.map((d) => d.id).sort(), unknownIds.sort(), db);
		assert.ok(unknownIds.every((id) => id < 3000) && unknownIds.length === 8, db);
		assert.equal(r.rows, 30, db);
	}
});

it('지금 채운 SQL 이 DB 로 확인한 것(lit/)과 같다', () => {
	for (const [db, dialect] of Object.entries(DBS)) {
		const now = literalSql(read(`logs/${db}.log`), dialect).filter((s) => !s.unknown && !s.missing).map((s) => s.sql).join('\n;;\n') + '\n';
		assert.equal(now, read(`lit/${db}.sql`), db);
	}
});

it('고친 것: JdbcTemplate 의 byte[]([B@…)는 값 모름, SQL Server 의 ASCII 밖 문자열은 N 접두', () => {
	const log = read('logs/postgresql.log');
	const jdbc = Q.parseLog(log).filter((s) => s.source === 'jdbc');
	assert.ok(jdbc.some((s) => s.params[8]?.unknown && s.params[8].type === 'byte[]'));
	assert.ok(!Q.bind(jdbc[1].sql, jdbc[1].params, 'postgresql').sql.includes('[B@'));
	assert.equal(Q.quote('한글', 'transactsql'), "N'한글'");
	assert.equal(Q.quote("it's", 'transactsql'), "'it''s'");
	assert.equal(Q.quote('한글', 'postgresql'), "'한글'");
});

it('한 줄로 압축해도 채운 문자열 값은 그대로다', () => {
	for (const [db, dialect] of Object.entries(DBS)) {
		for (const sql of read(`lit/${db}.sql`).split('\n;;\n').filter((s) => s.trim())) {
			const strs = (s) => Q.lex(s, dialect).filter((t) => t.kind === 'str').map((t) => t.text);
			assert.deepEqual(strs(Q.compact(sql, dialect)), strs(sql), `${db}: ${sql.slice(0, 60)}`);
		}
	}
});
