import { it } from 'vitest';
// cron.ts 단위 테스트. 다음 실행 시각을 실제 구현의 결과(../fixtures/cron, make.sh·dst.sh 로 다시 만듦)와 맞춘다.
//  - Spring Framework 7 CronExpression · Quartz 2.5 CronExpression: 모든 경우 정확히 같아야 함
//  - crontab: robfig/cron v3(Kubernetes)·croniter 와 같아야 하고, 다른 곳은 실제 cron 데몬(Debian cron·cronie)으로 확인한 동작
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as C from '../../src/lib/cron.ts';

const D = new URL('../fixtures/cron/', import.meta.url).pathname;
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const refs = (f) =>
	fs.readFileSync(D + f, 'utf8').trim().split('\n').map((line) => {
		const [dialect, expr, tz, after, n, res] = line.split('|');
		return { dialect, expr, tz, after, n: Number(n), res, key: `${dialect}|${expr}|${tz}|${after}` };
	});
const ours = (r) => {
	try {
		return C.nextRuns(C.parseCron(r.expr, r.dialect), Date.parse(r.after), r.n, r.tz).times.map(iso).join(',');
	} catch (e) {
		return 'ERR ' + e.message;
	}
};

it('Spring 7·Quartz 2.5 와 다음 실행 시각이 같음 (L·W·#·29일·서머타임 뉴욕·로드하우 30분 포함)', () => {
	const rs = refs('ref-java.txt');
	assert.ok(rs.length >= 40);
	for (const r of rs) {
		assert.ok(!r.res.startsWith('ERR'), r.key);
		assert.equal(ours(r), r.res, r.key);
	}
});

// crontab 과 라이브러리가 다르게 계산하는 경우. 그 밖에는 모두 같아야 한다
const UNIX_DIFF = {
	// robfig 은 요일 7(일요일)을 받지 않는다: Kubernetes CronJob 에서는 0 을 써야 함
	'robfig|unix|0 12 * * 7': 'ERR',
	// 일·요일 중 하나가 * 로 시작하면 crontab 은 둘 다 맞는 날(그리고), 라이브러리는 또는
	'*|unix|0 0 */10 * 1': 'or',
	'*|unix|0 0 1 * */3': 'or',
	// 서머타임: 아래 실제 cron 데몬 시험 참고
	'*|unix|30 1 * * *|America/New_York': 'dst',
	'*|unix|30 2 * * *|America/New_York': 'dst',
	'croniter|unix|*/20 * * * *|America/New_York|2026-11-01': 'dst'
};
const diffKind = (lib, r) => {
	for (const [k, v] of Object.entries(UNIX_DIFF)) {
		const [l, ...rest] = k.split('|');
		if ((l === '*' || l === lib) && `${r.dialect}|${r.expr}|${r.tz}|${r.after}`.startsWith(rest.join('|'))) return v;
	}
};

it('crontab: robfig/cron v3·croniter 와 같음 (알려진 차이 빼고)', () => {
	for (const lib of ['robfig', 'croniter']) {
		const rs = refs(`ref-${lib}.txt`);
		assert.ok(rs.length >= 16);
		for (const r of rs) {
			const kind = diffKind(lib, r);
			if (!kind) assert.equal(ours(r), r.res, `${lib} ${r.key}`);
			else if (kind === 'ERR') assert.match(r.res, /^ERR /);
			else assert.notEqual(ours(r), r.res, `${lib} ${r.key}: 차이가 사라짐 (UNIX_DIFF 정리)`);
		}
	}
	// "또는" 으로 읽으면 나오는 날 중 crontab("그리고")은 그 부분집합
	const r = refs('ref-robfig.txt').find((x) => x.expr === '0 0 */10 * 1');
	const and = ours({ ...r, n: 3 }).split(',');
	assert.deepEqual(and, ['2026-12-21T00:00:00Z', '2027-01-11T00:00:00Z', '2027-02-01T00:00:00Z']);
	assert.ok(r.res.split(',').includes(and[0]));
});

it('crontab 서머타임: Debian cron·cronie 를 몇 분 뒤 시차가 바뀌는 TZ 로 돌려 본 동작과 같음', () => {
	// 실제 데몬 기록 (dst.sh): 앞으로 7분 건너뛸 때 시각을 정한 작업은 건너뛰는 순간 실행, "6 * * * *" 같은 작업은 안 돎.
	// 뒤로 3분 돌아갈 때 시각을 정한 작업은 한 번, 와일드카드 작업은 두 번
	for (const impl of ['debian', 'cronie']) {
		const runs = (m) => {
			const t = fs.readFileSync(`${D}dst-${impl}-${m}.txt`, 'utf8');
			const change = /change at (\d\d:\d\d):00 UTC/.exec(t)[1];
			const names = [...t.matchAll(/^ {2}(\d\d:\d\d):\d\d (\S+)$/gm)].filter(([, , n]) => n !== 'every').map(([, hm, n]) => `${hm} ${n}`);
			return { change, names };
		};
		const f = runs('fwd');
		const add = (hm, min) => {
			const [h, mi] = hm.split(':').map(Number);
			const x = h * 60 + mi + min;
			return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
		};
		assert.deepEqual(f.names, [`${f.change} fixed-in`, `${add(f.change, 2)} fixed-after`], `${impl} fwd`);
		const b = runs('bwd');
		assert.deepEqual(b.names, [`${add(b.change, -2)} fixed-in`, `${add(b.change, -2)} hourstar-in`, `${add(b.change, 1)} hourstar-in`], `${impl} bwd`);
	}
	// 같은 규칙을 뉴욕 시간대에 적용한 결과
	const ny = (e, after, n) => C.nextRuns(C.parseCron(e, 'unix'), Date.parse(after), n, 'America/New_York').times.map(iso);
	// 2026-11-01 01시대가 두 번: 시각을 정한 작업은 처음(EDT) 한 번
	assert.deepEqual(ny('30 1 * * *', '2026-10-31T12:00:00Z', 2), ['2026-11-01T05:30:00Z', '2026-11-02T06:30:00Z']);
	// 와일드카드 작업은 두 번 (robfig 과 같음)
	assert.deepEqual(ny('*/30 * * * *', '2026-11-01T04:50:00Z', 5), ['2026-11-01T05:00:00Z', '2026-11-01T05:30:00Z', '2026-11-01T06:00:00Z', '2026-11-01T06:30:00Z', '2026-11-01T07:00:00Z']);
	assert.deepEqual(ny('15 * * * *', '2026-11-01T04:50:00Z', 3), ['2026-11-01T05:15:00Z', '2026-11-01T06:15:00Z', '2026-11-01T07:15:00Z']);
	// 2027-03-14 02시대가 없음: 시각을 정한 작업은 03:00 EDT(건너뛰는 순간)에, 와일드카드 작업은 건너뜀
	assert.deepEqual(ny('30 2 * * *', '2027-03-13T12:00:00Z', 2), ['2027-03-14T07:00:00Z', '2027-03-15T06:30:00Z']);
	assert.deepEqual(ny('15 * * * *', '2027-03-14T05:00:00Z', 3), ['2027-03-14T05:15:00Z', '2027-03-14T06:15:00Z', '2027-03-14T07:15:00Z']);
	// 로드하우(30분 전환)도 건너뛰는 순간 02:00 → 02:30
	assert.deepEqual(C.nextRuns(C.parseCron('15 2 * * *', 'unix'), Date.parse('2026-10-03T12:00:00Z'), 1, 'Australia/Lord_Howe').times.map(iso), ['2026-10-03T15:30:00Z']);
	assert.equal(C.isWildcardJob(C.parseCron('@hourly', 'unix')), true);
	assert.equal(C.isWildcardJob(C.parseCron('@daily', 'unix')), false);
	assert.equal(C.isWildcardJob(C.parseCron('*/5 9 * * *', 'unix')), true);
});

it('결과는 항상 시간 순서 (서머타임이 끝나는 날 Spring 의 두 번 실행)', () => {
	for (const d of ['unix', 'spring', 'quartz']) {
		const e = { unix: '*/10 * * * *', spring: '0 */10 * * * *', quartz: '0 0/10 * * * ?' }[d];
		const ts = C.nextRuns(C.parseCron(e, d), Date.parse('2026-11-01T04:00:00Z'), 30, 'America/New_York').times;
		assert.deepEqual(ts, [...ts].sort((a, b) => a - b), d);
		assert.equal(new Set(ts).size, ts.length, d);
	}
});
