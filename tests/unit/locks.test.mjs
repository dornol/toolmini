import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze, innodbMode, dataLockMode, lockLabel, parseTables, parseVertical, looksLikeLocks } from '../../src/lib/locks.ts';

// tests/fixtures/locks/make.sh: Docker MySQL 8.4·MariaDB 11.8·PostgreSQL 16 에서 일부러 만든 데드락·락 대기
const F = (f) => readFileSync(new URL(`../fixtures/locks/${f}`, import.meta.url), 'utf8');
const summary = (d) => d.txs.map((t) => [t.id, t.holds.map(lockLabel), t.waits.map(lockLabel)]);

describe('InnoDB 데드락', () => {
	it('행 두 개를 반대 순서로 (MySQL)', () => {
		const r = analyze(F('mysql-deadlock-rows.txt'));
		expect(r.engine).toBe('MySQL');
		const d = r.deadlocks[0];
		expect(d.pattern.id).toBe('order');
		expect(d.victim).toBe('(2)');
		expect(summary(d)).toEqual([
			['(1)', ['shop.account PK (1)'], ['shop.account PK (2)']],
			['(2)', ['shop.account PK (2)'], ['shop.account PK (1)']]
		]);
		expect(d.txs[0]).toMatchObject({ trx: '1825', active: '2 sec', rows: 2, sql: 'update account set balance=balance+100 where id=2' });
		expect(d.txs[0].waits[0]).toMatchObject({ mode: 'X,REC_NOT_GAP', waiting: true });
	});
	it('갭 락 + INSERT', () => {
		const d = analyze(F('mysql-deadlock-gap.txt')).deadlocks[0];
		expect(d.pattern.id).toBe('gap-insert');
		expect(d.txs.map((t) => t.waits[0].mode)).toEqual(['X,INSERT_INTENTION', 'X,INSERT_INTENTION']);
		// idx_user 레코드 (user_id=5, id=40) 앞의 틈
		expect(d.txs[0].holds[0]).toMatchObject({ index: 'idx_user', key: '5, 40', mode: 'X,GAP' });
	});
	it('보조 인덱스 ↔ PK', () => {
		const d = analyze(F('mysql-deadlock-index.txt')).deadlocks[0];
		expect(d.pattern.id).toBe('index-path');
		expect(summary(d)).toEqual([
			['(1)', ['shop.orders 인덱스 idx_user (1, 10)'], ['shop.orders PK (20)']],
			['(2)', ['shop.orders PK (20)'], ['shop.orders 인덱스 idx_user (1, 10)']]
		]);
	});
	it('MariaDB 의 CONFLICTING WITH 를 상대가 잡은 락으로', () => {
		const r = analyze(F('mariadb-deadlock-rows.txt'));
		expect(r.engine).toBe('MariaDB');
		const d = r.deadlocks[0];
		expect(d.victim).toBe('(1)');
		expect(d.pattern.id).toBe('order');
		expect(summary(d)).toEqual([
			['(1)', ['shop.account PK (2)'], ['shop.account PK (1)']],
			['(2)', ['shop.account PK (1)'], ['shop.account PK (2)']]
		]);
	});
	it('락 모드 풀이', () => {
		expect(innodbMode('lock_mode X locks rec but not gap waiting').mode).toBe('X,REC_NOT_GAP');
		expect(innodbMode('lock_mode X locks gap before rec insert intention waiting').desc).toMatch(/삽입 의도/);
		expect(innodbMode('lock mode S').desc).toMatch(/next-key/);
		expect(dataLockMode('X,GAP')).toBe('배타(X) 갭 락');
		expect(dataLockMode('IX', 'TABLE')).toBe('테이블 의도 배타(IX) 락');
	});
	it('데드락이 없던 STATUS', () => {
		const t = F('mysql-lockwait.txt').slice(0, 0) + '------------\nTRANSACTIONS\n------------\nTrx id counter 1840\n';
		expect(analyze(t).findings[0].msg).toMatch(/데드락이 없었습니다/);
	});
});

describe('락 대기 조회', () => {
	it('MySQL data_locks·sys.innodb_lock_waits (\\G)', () => {
		const r = analyze(F('mysql-lockwait.txt'));
		expect(r.kinds).toEqual(['performance_schema.data_locks', 'sys.innodb_lock_waits']);
		expect(r.waits[0]).toMatchObject({ waiting: { sql: 'update account set balance=1 where id=3' }, blocking: { sql: 'do sleep(4)', idle: false, kill: 'KILL 19' } });
		expect(r.heldLocks.filter((h) => h.lock.waiting).map((h) => h.lock.key)).toEqual(['3']);
	});
	it('블로커가 아무것도 안 하는 트랜잭션이면 경고', () => {
		const t = '*************************** 1. row ***************************\nwaiting_pid: 20\nwaiting_trx_id: 9\nwaiting_query: update t set a=1 where id=3\nblocking_pid: 19\nblocking_trx_id: 8\nblocking_query: NULL\nsql_kill_blocking_connection: KILL 19\n';
		const r = analyze(t);
		expect(r.waits[0].blocking.idle).toBe(true);
		expect(r.findings[0]).toMatchObject({ level: 'warning' });
		expect(r.findings[0].msg).toMatch(/커밋·롤백 안 한 트랜잭션.*KILL 19/);
	});
	it('PostgreSQL pg_stat_activity·pg_locks (psql 표, 끝 칸이 빈 줄 포함)', () => {
		const r = analyze(F('pg-locks.txt'));
		expect(r.engine).toBe('PostgreSQL');
		expect(r.waits).toHaveLength(1);
		expect(r.waits[0]).toMatchObject({ waiting: { id: 'pid 108' }, blocking: { id: 'pid 101', kill: 'SELECT pg_terminate_backend(101);' } });
		expect(r.heldLocks).toHaveLength(10);
		expect(r.heldLocks.find((h) => h.lock.waiting).lock).toMatchObject({ mode: 'ShareLock', key: 'transaction 736' });
	});
	it('표 읽기: mysql 테두리 표와 psql', () => {
		expect(parseTables('+----+------+\n| id | name |\n+----+------+\n|  1 | a    |\n+----+------+\n1 row in set')).toEqual([[{ id: '1', name: 'a' }]]);
		expect(parseTables(' a | b \n---+---\n 1 | \n(1 row)')).toEqual([[{ a: '1', b: '' }]]);
		expect(parseVertical('*** 1. row ***\nA: 1\n*** 1. row ***\nB: 2\n')).toEqual([[{ a: '1' }], [{ b: '2' }]]);
	});
});

describe('PostgreSQL 데드락', () => {
	it('서버 로그: 두 프로세스와 기다린 행', () => {
		const r = analyze(F('pg-deadlock.log'));
		const d = r.deadlocks[0];
		expect(d.victim).toBe('process 94');
		expect(d.pattern.id).toBe('order');
		expect(summary(d)).toEqual([
			['process 94', ['transaction 735'], ['transaction 734']],
			['process 87', ['transaction 734'], ['transaction 735']]
		]);
		expect(d.txs[1].context).toBe('while updating tuple (0,2) in relation "account"');
		expect(d.txs[1].waits[0].desc).toMatch(/account 의 행 ctid \(0,2\)/);
	});
	it('앱의 PSQLException 메시지만 있어도', () => {
		const t = `org.postgresql.util.PSQLException: ERROR: deadlock detected
  Detail: Process 94 waits for ShareLock on transaction 734; blocked by process 87.
Process 87 waits for ShareLock on transaction 735; blocked by process 94.
  Hint: See server log for query details.
  Where: while updating tuple (0,1) in relation "account"
	at org.postgresql.core.v3.QueryExecutorImpl.receiveErrorResponse(QueryExecutorImpl.java:2733)`;
		const d = analyze(t).deadlocks[0];
		expect(d.victim).toBe('process 94');
		expect(d.txs).toHaveLength(2);
		expect(d.txs[0].context).toMatch(/tuple \(0,1\)/);
	});
});

describe('앱 예외 메시지', () => {
	it('MySQL 1213·1205, Spring', () => {
		expect(analyze('java.sql.SQLTransactionRollbackException: Deadlock found when trying to get lock; try restarting transaction').findings[0].msg).toMatch(/SHOW ENGINE INNODB STATUS/);
		expect(analyze('Lock wait timeout exceeded; try restarting transaction').findings[0].msg).toMatch(/innodb_lock_wait_timeout/);
		expect(analyze('org.springframework.dao.CannotAcquireLockException: could not execute statement').findings[0].msg).toMatch(/Spring/);
	});
	it('판별', () => {
		for (const f of ['mysql-deadlock-rows.txt', 'mysql-lockwait.txt', 'pg-deadlock.log', 'mariadb-deadlock-rows.txt']) expect(looksLikeLocks(F(f))).toBe(true);
		expect(looksLikeLocks('SELECT 1')).toBe(false);
	});
});

describe('덜 붙인 \\G 출력', () => {
	it('1. row 를 빼고 중간 행부터 붙여도 묶음 하나로 읽는다', () => {
		const t = F('mysql-lockwait.txt');
		const sets = parseVertical(t);
		const cut = t.slice(t.indexOf('*************************** 2. row'));
		expect(cut.length).toBeGreaterThan(0);
		const got = parseVertical(cut);
		// 첫 묶음만 한 행 줄고 뒤 묶음은 그대로
		expect(got.length).toBe(sets.length);
		expect(got[0]).toEqual(sets[0].slice(1));
		expect(got.slice(1)).toEqual(sets.slice(1));
	});

	it('data_locks 의 뒤쪽 행에 LOCK_MODE 가 잘려 없어도 분석이 끝난다', () => {
		const t = F('mysql-lockwait.txt');
		const cut = t.replace(/^(\*+ 2\. row \*+\n(?:(?!\*+ \d+\. row).*\n)*?)\s*LOCK_MODE: .*\n/m, '$1');
		expect(cut).not.toBe(t);
		expect(() => analyze(cut)).not.toThrow();
	});
});
