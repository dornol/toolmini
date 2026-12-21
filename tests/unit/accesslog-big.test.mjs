import { it } from 'vitest';
// accesslog.ts 의 집계를 큰 합성 로그(50만 줄)에서 Python 독립 계산·GoAccess 와 맞춘 결과 (tests/fixtures/accesslog/big/summary.json, make.sh·Docker 시험 accesslog-big 이 만듦),
// 그리고 큰 배열을 Math.max(...) 로 펼쳐 호출 스택을 넘던 곳들
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseLog, analyze } from '../../src/lib/accesslog.ts';
import { readCsv, inspect, toSql } from '../../src/lib/csv.ts';

const S = JSON.parse(fs.readFileSync(new URL('../fixtures/accesslog/big/summary.json', import.meta.url), 'utf8'));

it('50만 줄: 요청 수·상태 코드·경로별 p50/p95/p99·IP·시간 구간이 Python 계산과 같고, 합계·상태 코드는 GoAccess 와 같다', () => {
	assert.deepEqual(S.parsed, { format: 'combined', rtUnit: 's', skipped: 0 });
	for (const [k, v] of Object.entries(S.sameAsPython)) assert.equal(v, true, k);
	assert.deepEqual(S.goaccess, { total: 500000, failed: 0, statusesSame: true, maxSec: 60 });
	// 이틀 넘게 매초 온 모니터링 IP (예전에는 Math.max(...초별 수) 가 RangeError 로 분석 전체를 멈춤)
	assert.deepEqual(S.monitorIp, { count: 176400, peakPerSec: 1, seconds: 176400 });
	assert.equal(S.rt.max, 60);
});

it('한 IP 가 20만 초에 걸쳐 오면: 초당 최대를 구해도 멈추지 않는다', () => {
	const t0 = Date.UTC(2026, 2, 1) / 1000;
	const lines = [];
	for (let i = 0; i < 200000; i++) {
		const d = new Date((t0 + i) * 1000);
		const ts = `${String(d.getUTCDate()).padStart(2, '0')}/Mar/2026:${d.toISOString().slice(11, 19)} +0000`;
		lines.push(`10.0.0.9 - - [${ts}] "GET /health HTTP/1.1" 200 2 "-" "kube-probe/1.33"`);
	}
	const a = analyze(parseLog(lines.join('\n')));
	assert.deepEqual([a.count, a.ips[0].peakPerSec], [200000, 1]);
});

it('CSV 20만 행: 열 길이·소수 자릿수를 구해도 멈추지 않는다 (예전에는 Math.max(...행) 이 RangeError)', () => {
	const rows = ['id,price,name,code'];
	for (let i = 0; i < 200000; i++) rows.push(`${String(i).padStart(9, '0')},${i}.${i % 100},이름${i},${String(i % 1000).padStart(6, '0')}`);
	const book = readCsv(rows.join('\n'));
	const t = book.tables[0];
	assert.doesNotThrow(() => inspect(t, true));
	const sql = toSql(t, { header: true, table: 't', dialect: 'postgresql', batch: 1000, create: true });
	assert.match(sql, /price DECIMAL\(18,2\)/);
});

it('앱 로그 30만 건: 레벨·로거·메시지 묶음·예외 묶음·트레이스·시간 구간이 생성기의 정답과 같다', () => {
	const A = JSON.parse(fs.readFileSync(new URL('../fixtures/applog/big/summary.json', import.meta.url), 'utf8'));
	for (const [k, v] of Object.entries(A.same)) assert.equal(v, true, k);
	assert.equal(A.entries, 300000);
	assert.deepEqual([A.bucketSec, A.buckets, A.traceCount], [1800, 96, 49553]);
	assert.deepEqual(A.exceptionRoots, ['2952 java.net.SocketTimeoutException', '1768 java.lang.IllegalStateException', '1229 java.lang.IllegalStateException']);
});
