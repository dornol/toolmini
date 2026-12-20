import { it } from 'vitest';
// fakedata.ts 가 만든 INSERT 문을 실제 PostgreSQL 17·MySQL 8.4·MariaDB 11.8·SQL Server 2022·Oracle Free 23 에 넣고 다시 읽은 결과
// (tests/fixtures/fakedata/results.json: DB 마다 행 수와 정규화한 값의 SHA-256, run.sh·Docker 시험 fakedata 가 만듦)가 지금 만드는 값과 같은지 본다.
// 값에는 따옴표·역슬래시·&·한글·이모지·줄바꿈이 섞인 글, NULL, 한글이 든 길이 제한(Oracle 은 바이트), 날짜·시각·불리언·소수가 들어 있다
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as F from '../../src/lib/fakedata.ts';
import { build, DBS, ROWS, TRICKY } from '../fixtures/fakedata/gen.mjs';
import { rowValues } from '../fixtures/fakedata/compare.mjs';

const FX = new URL('../fixtures/fakedata/', import.meta.url);
const RESULTS = JSON.parse(fs.readFileSync(new URL('results.json', FX), 'utf8'));
const digest = (cols, rows) => crypto.createHash('sha256').update(JSON.stringify(rows.map((r) => rowValues(cols, r)))).digest('hex');

it('다섯 DB 에서 다시 읽은 값 = 지금 만드는 값 (행 수·값 해시)', () => {
	for (const db of Object.keys(DBS)) {
		const b = build(db);
		assert.equal(RESULTS[db].rows, ROWS, db);
		assert.equal(digest(b.cols, b.json), RESULTS[db].sha256, `${db}: 생성 결과가 DB 에 넣어 본 때와 다릅니다 — Docker 시험 fakedata 로 다시 확인하세요`);
	}
});

it('Python csv 로 읽은 CSV = toJson 값, 사업자등록번호는 python-stdnum 이 모두 유효', () => {
	const b = build('postgresql');
	assert.equal(RESULTS.csv.sha256, crypto.createHash('sha256').update(b.csv).digest('hex'));
	assert.equal(RESULTS.csv.rows, ROWS + 1);
	assert.equal(RESULTS.bizno.valid, RESULTS.bizno.total);
	assert.ok(RESULTS.bizno.total > 1000);
});

it('Oracle: & 와 줄바꿈은 CHR() 로 (SQL*Plus·SQL Developer 의 치환 변수·빈 줄), 생년월일 DATE 는 날짜만', () => {
	const t = F.parseDdl('CREATE TABLE t (id NUMBER(10) PRIMARY KEY, birth_date DATE, memo VARCHAR2(200))');
	assert.equal(t.columns.find((c) => c.name === 'birth_date').gen, 'birth');
	const cols = [F.column('memo', 'constant', { value: 'a&b\n\nc' })];
	assert.equal(F.toSql(cols, [['a&b\n\nc']], { dialect: 'oracle', table: 't', batch: 1 }), "INSERT INTO t (memo) VALUES ('a' || CHR(38) || 'b' || CHR(10) || CHR(10) || 'c');\n");
	assert.match(F.toSql(cols, [['a&b\nc']], { dialect: 'postgresql', table: 't', batch: 1 }), /VALUES \('a&b\nc'\)/);
	assert.ok(build('oracle').sql.includes(" || CHR(38) || "));
	assert.ok(TRICKY.includes('&'));
});
