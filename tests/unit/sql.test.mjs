import { it } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { format } from 'sql-formatter';
import * as Q from '../../src/lib/sql.ts';

const read = (f) => fs.readFileSync(new URL(`../fixtures/sql/${f}`, import.meta.url), 'utf8');

it('p6spy elapsed=… sql= 한 줄 로그: 문장을 꺼내고 -- 주석이 뒤 SQL을 삼키지 않게 줄바꿈을 되살린다', () => {
	const [s, ...rest] = Q.parseLog(read('p6spy-line-comments.log'));
	assert.equal(rest.length, 0);
	assert.equal(s.source, 'p6spy');
	assert.ok(s.sql.startsWith('/* orderMapper.xml'));
	// 고치기 전: 첫 -- 주석이 끝까지 삼켜 자리표시자가 하나도 안 보인다
	assert.equal(Q.placeholders(s.sql, 'mysql').toks.length, 0);
	const { sql, restored } = Q.restoreLineComments(s.sql, 'mysql');
	assert.equal(restored, 3);
	const comments = Q.lex(sql, 'mysql').filter((t) => t.kind === 'comment' && t.text.startsWith('--')).map((t) => t.text);
	assert.deepEqual(comments, ['-- STATE = 1 주문, STATE = 2 반품', "-- AND O.SHOP != 'outlet'", "-- AND O.MONTH = '202401' 임시 조건 ?"]);
	// 주석 안의 ? 는 빼고 두 개
	assert.equal(Q.placeholders(sql, 'mysql').toks.length, 2);
	const out = format(sql, { language: 'mysql' });
	assert.match(out, /\n\s*SUM\(/);
	assert.match(out, /LEFT OUTER JOIN/);
	assert.match(out, /'\$\."NAME"'/);
});

it('restoreLineComments: 줄바꿈이 있거나 주석 뒤에 SQL이 없으면 그대로', () => {
	const multi = 'SELECT 1 -- a  b\nFROM t';
	assert.deepEqual(Q.restoreLineComments(multi, 'mysql'), { sql: multi, restored: 0 });
	assert.deepEqual(Q.restoreLineComments('SELECT 1 -- 끝 주석   ', 'mysql').restored, 0);
	assert.deepEqual(Q.restoreLineComments("SELECT '--  x' AS a,   /* -- y   z */ 1", 'mysql').restored, 0);
	assert.equal(Q.restoreLineComments('SELECT 1 # mysql 주석    FROM t', 'mysql').sql, 'SELECT 1 # mysql 주석\nFROM t');
});
