// 실행 계획 힌트 시나리오: 문제없는 쿼리(ok)는 경고·오류가 없어야 하고, 문제 쿼리는 그 문제를 짚어야 한다.
// make.sh 가 PostgreSQL 17·MySQL 8.4·MariaDB 11.8 에서 실제로 실행해 <db>-<id>.<형식> 으로 남긴다 (스키마는 ../pg-schema.sql·../my-schema.sql + 아래 SETUP)
export const SETUP = {
	pg: ['CREATE INDEX ON order_item(order_id);', 'CREATE INDEX ON orders(customer_id);', 'ANALYZE order_item, orders;'],
	my: [
		'SET SESSION cte_max_recursion_depth = 1000000;',
		'CREATE INDEX idx_oi_order ON order_item(order_id);',
		'CREATE INDEX idx_o_cust ON orders(customer_id);',
		// 통계를 틀리게: 자동 재계산을 끄고 1행일 때 ANALYZE 한 뒤 30만 행
		'CREATE TABLE event_log (id bigint AUTO_INCREMENT PRIMARY KEY, kind varchar(10), at datetime) STATS_AUTO_RECALC=0, STATS_PERSISTENT=1;',
		"INSERT INTO event_log (kind, at) VALUES ('x', NOW());",
		'ANALYZE TABLE event_log;',
		"INSERT INTO event_log (kind, at) WITH RECURSIVE g(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM g WHERE n < 300000) SELECT CONCAT('k', n%10), NOW() FROM g;",
		'ANALYZE TABLE order_item, orders;'
	]
};
// MariaDB 는 재귀 CTE 한도 변수 이름이 다르다
SETUP.ma = SETUP.my.map((x) => x.replace('cte_max_recursion_depth', 'max_recursive_iterations'));

const both = (sql, extra = {}) => ({ pg: sql, my: sql, ma: sql, ...extra });
export const SCENARIOS = [
	{ id: 'ok-pk', expect: 'ok', ...both('SELECT * FROM orders WHERE id = 4242') },
	{ id: 'ok-range-limit', expect: 'ok', pg: "SELECT * FROM orders WHERE created_at > now() - interval '10 minutes' ORDER BY created_at LIMIT 20", my: 'SELECT * FROM orders WHERE created_at > NOW() - INTERVAL 10 MINUTE ORDER BY created_at LIMIT 20' },
	{ id: 'ok-join-index', expect: 'ok', ...both('SELECT o.id, i.qty FROM orders o JOIN order_item i ON i.order_id = o.id WHERE o.id BETWEEN 100 AND 200') },
	{ id: 'ok-small-table', expect: 'ok', ...both("SELECT * FROM product WHERE category = 'cat7'") },
	{ id: 'ok-group-all', expect: 'ok', ...both('SELECT status, count(*) FROM orders GROUP BY status') },
	{ id: 'ok-sort-limit', expect: 'ok', ...both('SELECT * FROM product ORDER BY price LIMIT 100') },
	{ id: 'ok-correlated-index', expect: 'ok', ...both('SELECT c.id, (SELECT max(total) FROM orders o WHERE o.customer_id = c.id) AS m FROM customer c WHERE c.id <= 2000') },
	{ id: 'ok-wide-filter', expect: 'ok', ...both("SELECT count(*) FROM customer WHERE city = '서울'") },
	{ id: 'bad-no-index', expect: /전체를 읽고 [\d.]+% 를 버림/, ...both('SELECT * FROM orders WHERE total = 4242') },
	{
		id: 'bad-nested-scan',
		expect: /바깥 행마다 전체 스캔|조인에 인덱스를 못 씀/,
		pg: 'SET enable_hashjoin = off; SET enable_mergejoin = off; SET enable_material = off; SELECT count(*) FROM orders o JOIN product p ON p.price = o.total WHERE o.id < 200',
		my: 'SELECT count(*) FROM orders o JOIN order_item i ON i.product_id = o.total WHERE o.id < 200'
	},
	// MySQL·MariaDB 는 전체 스캔 행 수를 그때그때 인덱스 크기로 어림해 통계를 꺼도 추정이 맞다 (8.4·11.8 에서 확인): PostgreSQL 만
	{ id: 'bad-stale-stats', expect: /행 수 추정이 [\d,]+배 적음/, pg: "SELECT count(*) FROM event_log WHERE kind = 'k1'" },
	{ id: 'bad-disk-sort', expect: { pg: /디스크를 씀/, my: /filesort|Sort: /, ma: /filesort/ }, pg: "SET work_mem = '64kB'; SELECT * FROM orders ORDER BY total", my: 'SET sort_buffer_size = 32768; SELECT * FROM orders ORDER BY total' },
	{ id: 'bad-hash-batches', expect: /번에 나눠 처리/, pg: "SET work_mem = '64kB'; SELECT count(*) FROM orders o JOIN order_item i ON i.order_id = o.id" },
	{ id: 'bad-correlated-scan', expect: /상관 서브쿼리|바깥 행마다 전체 스캔/, ...both('SELECT c.id, (SELECT max(total) FROM orders o WHERE o.total = c.id) AS m FROM customer c WHERE c.id <= 30') }
];
for (const s of SCENARIOS) if (s.my && !s.ma) s.ma = s.my;

/** DB 별로 실행할 스크립트 (psql·mysql·mariadb 가 읽음) */
export function scripts() {
	const pg = [...SETUP.pg];
	const my = [];
	for (const s of SCENARIOS) {
		if (s.pg) {
			const parts = s.pg.split('; ');
			const q = parts.pop();
			pg.push(...parts.map((x) => x + ';'), `\\o /out/pg-${s.id}.txt`, `EXPLAIN (ANALYZE, BUFFERS) ${q};`, `\\o /out/pg-${s.id}.json`, `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${q};`, '\\o', 'RESET ALL;');
		}
		if (s.my) my.push(s);
	}
	const sh = (db) =>
		SCENARIOS.filter((s) => s[db])
			.map((s) => {
				const parts = s[db].split('; ');
				const q = parts.pop();
				const pre = parts.map((x) => x + '; ').join('');
				const cli = db === 'my' ? 'mysql' : 'mariadb';
				const run = (stmt, ext) => `${cli} -uroot -pt --raw -s -N t -e ${JSON.stringify(pre + stmt)} > /out/${db}-${s.id}.${ext} 2>/dev/null`;
				return db === 'my' ? [run(`EXPLAIN ANALYZE ${q}`, 'analyze'), run(`EXPLAIN FORMAT=JSON ${q}`, 'json')].join('\n') : [run(`ANALYZE FORMAT=JSON ${q}`, 'analyze-json'), run(`EXPLAIN FORMAT=JSON ${q}`, 'json')].join('\n');
			})
			.join('\n');
	return { pg: pg.join('\n') + '\n', my: SETUP.my.join('\n') + '\n', ma: SETUP.ma.join('\n') + '\n', myRun: sh('my') + '\n', maRun: sh('ma') + '\n' };
}
