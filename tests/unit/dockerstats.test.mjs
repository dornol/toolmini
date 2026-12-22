import { it } from 'vitest';
// dockerstats.ts (docker stats 출력 읽기) 단위 테스트. 실제 Docker 로 받은 출력은 ../fixtures/docker-stats (make.sh, 판정은 check.mjs)
import assert from 'node:assert/strict';
import * as S from '../../src/lib/dockerstats.ts';
import { detect } from '../../src/lib/detect.ts';
import { checkStatsDir, checkK8sDir } from '../fixtures/docker-stats/check.mjs';

const top = (t) => detect(t)[0];

const Mi = 1024 ** 2;
const Gi = 1024 ** 3;
const HEAD = 'CONTAINER ID   NAME            CPU %     MEM USAGE / LIMIT     MEM %     NET I/O           BLOCK I/O         PIDS';
const row = (name, mem, pct = '1.00%', pids = 10) => `0123456789ab   ${name}   0.50%   ${mem}   ${pct}   1.2kB / 3.4MB   5MB / 0B   ${pids}`;

it('실제 Docker 29 로 받은 출력 (--no-stream·-a·json·--format table·compose·스트리밍 파일)', () => {
	const r = checkStatsDir(new URL('../fixtures/docker-stats/', import.meta.url).pathname);
	assert.ok(r.snapshots >= 3);
});

it('크기: docker 는 메모리를 이진(MiB), NET·BLOCK 을 십진(kB·MB)으로 찍는다', () => {
	assert.equal(S.parseSize('0B'), 0);
	assert.equal(S.parseSize('100MiB'), 100 * Mi);
	assert.equal(S.parseSize('7.748GiB'), 7.748 * Gi);
	assert.equal(S.parseSize('1.55kB'), 1550);
	assert.equal(S.parseSize('3.74MB'), 3.74e6);
	assert.equal(S.parseSize('126B'), 126);
	assert.equal(S.parseSize('12 MiB'), 12 * Mi);
	assert.equal(S.parseSize('1e+03MiB'), 1000 * Mi);
	assert.equal(S.parseSize('--'), null);
	assert.equal(S.parseSize('12XB'), null);
});

it('표: 열 값을 공백 수와 상관없이 읽고, 줄이 붙여 넣기로 한 칸 공백이 돼도 읽는다', () => {
	const t = [HEAD, row('app-api-1', '441.2MiB / 512MiB', '86.17%', 61), '0123456789ac app-db-1 0.95% 212.7MiB/15.53GiB 1.34% 9.8MB / 12.6MB 188MB / 402MB 12'].join('\n');
	const p = S.parseStats(t);
	assert.deepEqual(p.skipped, []);
	const [a, b] = p.snapshots[0].rows;
	assert.deepEqual([a.name, a.usage, a.limit, a.memPct, a.pids, a.cpu, a.netIn, a.netOut, a.blockIn, a.blockOut], ['app-api-1', 441.2 * Mi, 512 * Mi, 86.17, 61, 0.5, 1200, 3.4e6, 5e6, 0]);
	assert.equal(a.id, '0123456789ab');
	assert.deepEqual([b.name, b.limit, b.pids], ['app-db-1', 15.53 * Gi, 12]);
});

it('머리줄이 없으면 기본 열 순서로 읽고, 명령 줄·빈 줄은 건너뛰고, 못 읽는 줄은 줄 번호와 함께 남긴다', () => {
	const t = ['$ docker stats --no-stream', '', row('app-a-1', '1MiB / 10MiB'), 'Error response from daemon: No such container: x'].join('\n');
	const p = S.parseStats(t);
	assert.equal(p.snapshots[0].rows[0].name, 'app-a-1');
	assert.deepEqual(p.skipped, [{ line: 4, text: 'Error response from daemon: No such container: x' }]);
});

it('Windows 컨테이너: PRIV WORKING SET 은 한도 없이 사용량만', () => {
	const t = ['CONTAINER ID   NAME     CPU %   PRIV WORKING SET   NET I/O         BLOCK I/O   ', '0123456789ab   win-1    0.10%   52.4MiB            1.1kB / 2kB     4MB / 1MB'].join('\n');
	const r = S.parseStats(t).snapshots[0].rows[0];
	assert.deepEqual([r.name, r.usage, r.limit, r.pids], ['win-1', 52.4 * Mi, null, null]);
	const a = S.analyze(S.parseStats(t));
	assert.equal(a.items[0].pct, null);
	assert.equal(a.items[0].level, 'ok');
	// 한도를 아는 컨테이너가 없으면 "호스트 메모리를 넣으세요" 도 말하지 않는다
	assert.deepEqual(a.notes, []);
});

it('사용률: 90% 이상 위험, 80% 이상 주의, 위험한 것부터 정렬', () => {
	const t = [HEAD, row('a-1', '10MiB / 100MiB'), row('b-1', '85MiB / 100MiB'), row('c-1', '95MiB / 100MiB'), row('d-1', '50MiB / 100MiB')].join('\n');
	const a = S.analyze(S.parseStats(t));
	assert.deepEqual(
		a.items.map((x) => [x.row.name, x.level]),
		[
			['c-1', 'error'],
			['b-1', 'warn'],
			['d-1', 'ok'],
			['a-1', 'ok']
		]
	);
	assert.equal(a.items[0].free, 5 * Mi);
	assert.match(a.items[0].notes[0].text, /OOMKilled, 종료 코드 137/);
	assert.equal(a.usage, 240 * Mi);
});

it('한도 없음: 호스트 메모리를 넣거나, 가장 큰 한도를 둘 이상이 같이 쓰면 짐작', () => {
	const two = [HEAD, row('a-1', '10MiB / 7.748GiB'), row('b-1', '20MiB / 7.748GiB'), row('c-1', '30MiB / 1GiB')].join('\n');
	const a = S.analyze(S.parseStats(two));
	assert.deepEqual(a.host, { bytes: 7.748 * Gi, from: 'guess' });
	assert.deepEqual([a.noLimit, a.limited, a.limitSum], [2, 1, Gi]);
	assert.match(a.items.find((x) => x.row.name === 'a-1').notes[0].text, /메모리 한도가 없습니다/);
	// 둘 다 1 GiB 처럼 MiB 로 떨어지는 한도는 사람이 건 것이다
	const same = S.analyze(S.parseStats([HEAD, row('a-1', '10MiB / 1GiB'), row('b-1', '20MiB / 1GiB')].join('\n')));
	assert.equal(same.host, null);
	assert.ok(same.items.every((x) => !x.noLimit && x.pct != null));
	// 하나뿐이면 1.5 GiB 같은 한도와 구분할 수 없어 짐작하지 않는다
	const one = [HEAD, row('a-1', '10MiB / 7.748GiB'), row('c-1', '30MiB / 1GiB')].join('\n');
	const b = S.analyze(S.parseStats(one));
	assert.equal(b.host, null);
	assert.equal(b.items.find((x) => x.row.name === 'a-1').pct.toFixed(2), ((10 / (7.748 * 1024)) * 100).toFixed(2));
	// 넣으면 그 값으로 (docker 가 4자리로 반올림해 찍어도 같다고 본다)
	const c = S.analyze(S.parseStats(one), { host: 8319172608 });
	assert.equal(c.host.from, 'input');
	assert.equal(c.items.find((x) => x.row.name === 'a-1').noLimit, true);
	assert.equal(c.items.find((x) => x.row.name === 'c-1').noLimit, false);
});

it('한도 합이 호스트보다 크면 짚고, 컨테이너들이 호스트의 85% 이상을 쓰면 짚는다', () => {
	const t = [HEAD, row('a-1', '1GiB / 6GiB', '16.67%'), row('b-1', '6.5GiB / 6GiB', '108%')].join('\n');
	const a = S.analyze(S.parseStats(t), { host: 8 * Gi });
	assert.ok(a.notes.some((n) => /한도 합 12 GiB 가 호스트 메모리 8 GiB 보다 큽니다/.test(n.text)));
	assert.ok(a.notes.some((n) => /호스트 메모리의 94% 를 씁니다/.test(n.text)));
});

it('멈춘 컨테이너(0B / 0B)는 합계·짐작에서 빼고, PIDS 가 많으면 스레드 스택을 알려 준다', () => {
	const t = [HEAD, row('a-1', '0B / 0B', '0.00%', 0), row('b-1', '300MiB / 1GiB', '29.30%', 812)].join('\n');
	const a = S.analyze(S.parseStats(t));
	assert.deepEqual([a.running, a.stopped, a.usage], [1, 1, 300 * Mi]);
	const x = Object.fromEntries(a.items.map((i) => [i.row.name, i]));
	assert.equal(x['a-1'].stopped, true);
	assert.equal(x['a-1'].level, 'info');
	assert.match(x['b-1'].notes[0].text, /스레드가 812개/);
});

it('여러 번 잰 표: 머리줄마다 스냅숏, 세 번 이상 줄지 않고 5% 넘게 늘면 누수 의심, 두 번이면 늘어난 양만', () => {
	const frame = (a, b) => [HEAD, row('api-1', `${a} / 1GiB`), row('db-1', `${b} / 1GiB`)].join('\n');
	const three = S.analyze(S.parseStats([frame('600MiB', '300MiB'), frame('650MiB', '290MiB'), frame('700MiB', '310MiB')].join('\n')));
	assert.equal(three.snapshots, 3);
	const x = Object.fromEntries(three.items.map((i) => [i.row.name, i]));
	assert.deepEqual(x['api-1'].trend, { first: 600 * Mi, last: 700 * Mi, samples: [600 * Mi, 650 * Mi, 700 * Mi], rising: true });
	assert.equal(x['api-1'].level, 'warn');
	assert.equal(x['db-1'].trend.rising, false);
	assert.equal(x['db-1'].level, 'ok');
	// 두 번: 늘어난 양은 참고로만
	const two = S.analyze(S.parseStats([frame('600MiB', '300MiB'), frame('700MiB', '300MiB')].join('\n')));
	const y = two.items.find((i) => i.row.name === 'api-1');
	assert.equal(y.trend.rising, false);
	assert.deepEqual(
		y.notes.map((n) => n.level),
		['info']
	);
	// 같은 값이 되풀이된 스트리밍 표는 서로 다른 값이 셋 이상이어야 한다
	const rep = S.analyze(S.parseStats([frame('600MiB', '1MiB'), frame('600MiB', '1MiB'), frame('700MiB', '1MiB'), frame('700MiB', '1MiB')].join('\n')));
	assert.equal(rep.items.find((i) => i.row.name === 'api-1').trend.rising, false);
});

it('스트리밍 파일: ESC 화면 지우기 코드를 지우고 표마다 나눈다. JSON 은 같은 컨테이너가 다시 나오면 다음 스냅숏', () => {
	const t = `\x1b[H${HEAD}\x1b[K\n${row('a-1', '1MiB / 10MiB')}\x1b[K\n\x1b[K\n\x1b[J\x1b[H${HEAD}\x1b[K\n${row('a-1', '2MiB / 10MiB')}\x1b[K\n`;
	const p = S.parseStats(t);
	assert.deepEqual(p.skipped, []);
	assert.deepEqual(
		p.snapshots.map((s) => s.rows[0].usage),
		[Mi, 2 * Mi]
	);
	// Firefox·Safari 의 textarea 는 ESC 를 버린다, cat -v 는 ^[ 로 보인다
	for (const u of [t.replace(/\x1b/g, ''), t.replace(/\x1b/g, '^[')]) {
		const q = S.parseStats(u);
		assert.deepEqual(q.skipped, []);
		assert.deepEqual(
			q.snapshots.map((s) => [s.rows[0].usage, s.rows[0].pids]),
			[
				[Mi, 10],
				[2 * Mi, 10]
			]
		);
	}
	const j = (n, m) => JSON.stringify({ BlockIO: '0B / 0B', CPUPerc: '0.00%', Container: n, ID: '0123456789ab', MemPerc: '1.00%', MemUsage: m, Name: n, NetIO: '0B / 0B', PIDs: '1' });
	const pj = S.parseStats([j('a-1', '1MiB / 10MiB'), j('b-1', '1MiB / 10MiB'), j('a-1', '3MiB / 10MiB'), '{"broken":', j('b-1', '1MiB / 10MiB')].join('\n'));
	assert.equal(pj.snapshots.length, 2);
	assert.deepEqual(pj.skipped, [{ line: 4, text: '{"broken":' }]);
	assert.equal(pj.snapshots[1].rows[0].usage, 3 * Mi);
});

it('요약 글: 컨테이너마다 사용·한도·첫 판정', () => {
	const t = [HEAD, row('a-1', '95MiB / 100MiB'), row('b-1', '10MiB / 7.748GiB'), row('c-1', '10MiB / 7.748GiB')].join('\n');
	const s = S.summaryText(S.analyze(S.parseStats(t)));
	assert.equal(s.split('\n')[0], '컨테이너 3개 사용 합계 115 MiB (호스트 7.75 GiB의 1%)');
	assert.match(s, /^- a-1: 95 MiB \/ 100 MiB \(95\.0%\) — 한도의 95\.0% 를 씁니다$/m);
	assert.match(s, /^- b-1: 10 MiB 한도 없음 — 메모리 한도가 없습니다 \(LIMIT 가 호스트 메모리 7\.75 GiB\)$/m);
});

it('홈 화면에 붙여 넣으면 Docker 도구의 docker stats 탭으로', () => {
	for (const t of [
		[HEAD, row('a-1', '1MiB / 10MiB')].join('\n'),
		'NAME      MEM USAGE / LIMIT     MEM %\na-1     1MiB / 10MiB     10.00%',
		`\x1b[H${HEAD}\x1b[K`,
		'{"BlockIO":"0B / 0B","CPUPerc":"0.00%","Container":"a","ID":"0123","MemPerc":"1%","MemUsage":"1MiB / 10MiB","Name":"a","NetIO":"0B / 0B","PIDs":"1"}'
	]) {
		const c = top(t);
		assert.deepEqual([c.slug, c.target], ['docker', 'stats'], t);
	}
});

it('kubectl top pods (k3s 1.34 + metrics-server 로 받은 것): 한도 목록을 붙이면 파드·컨테이너마다 한도 대비, 한도 없는 컨테이너', () => {
	const r = checkK8sDir(new URL('../fixtures/docker-stats/', import.meta.url).pathname);
	assert.equal(r.pods, 4);
});

it('Kubernetes 수량: Mi·Gi·Ki 는 이진, M·G·k 는 십진, 숫자만은 바이트, m 은 1/1000', () => {
	assert.equal(S.parseQuantity('64Mi'), 64 * Mi);
	assert.equal(S.parseQuantity('1Gi'), Gi);
	assert.equal(S.parseQuantity('100M'), 100e6);
	assert.equal(S.parseQuantity('1G'), 1e9);
	assert.equal(S.parseQuantity('128974848'), 128974848);
	assert.equal(S.parseQuantity('129e6'), 129e6);
	assert.equal(S.parseQuantity('250m'), 0.25);
	assert.equal(S.parseQuantity('12x'), null);
	// CPU(cores) 250m → 코어 하나의 25%
	const p = S.parseStats('NAME   CPU(cores)   MEMORY(bytes)\napp-1   250m   300Mi\napp-2   2   1Gi');
	assert.deepEqual(
		p.snapshots[0].rows.map((r) => [r.name, r.cpu, r.usage]),
		[
			['app-1', 25, 300 * Mi],
			['app-2', 200, Gi]
		]
	);
});

it('한도 목록 줄: 컨테이너 하나라도 한도가 없으면 파드 전체는 한도 없음, 모르는 컨테이너면 한도를 붙이지 않는다', () => {
	const t = [
		'NAMESPACE   POD   NAME   CPU(cores)   MEMORY(bytes)',
		'shop   api-1   app   1m   90Mi',
		'shop   api-1   extra   1m   1Mi',
		'NAMESPACE   NAME   CPU(cores)   MEMORY(bytes)',
		'shop   api-1   2m   91Mi',
		'shop/api-1 app=100Mi sidecar=',
		'$ kubectl get pods -A -o jsonpath=...'
	].join('\n');
	const p = S.parseStats(t);
	assert.deepEqual(p.skipped, []);
	assert.equal(p.snapshots.length, 2);
	const [c, d] = p.snapshots.map((s) => s.rows);
	assert.deepEqual(
		c.map((r) => [r.name, r.limit, !!r.unlimited]),
		[
			['shop/api-1/app', 100 * Mi, false],
			// 한도 목록에 없는 컨테이너 (다른 때 받은 목록)
			['shop/api-1/extra', null, false]
		]
	);
	assert.deepEqual([d[0].name, d[0].limit, d[0].unlimited], ['shop/api-1', null, true]);
	const a = S.analyze(p);
	assert.equal(a.items.find((x) => x.row.name === 'shop/api-1').noLimit, true);
	// 90% 넘으면 위험 (docker 와 같은 기준)
	const x = S.analyze(S.parseStats('NAME   CPU(cores)   MEMORY(bytes)\nhot-1   1m   95Mi\nhot-1 app=100Mi'));
	assert.equal(x.items[0].level, 'error');
	assert.equal(x.limitSum, 100 * Mi);
	assert.equal(top('NAME                     CPU(cores)   MEMORY(bytes)\napi-1   1m   48Mi').target, 'stats');
});
